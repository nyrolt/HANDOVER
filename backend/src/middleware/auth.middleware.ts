import type { User, UserRole } from "@handover/shared";
import { authService } from "../modules/auth/auth.service";
import { can, PermissionAction, PermissionResource } from "@handover/shared";
import { PersistentRateLimiter } from "../modules/security/persistentRateLimiter";
import { setRequestActor } from "../config/requestContext";
import {
  ControllerRequest,
  ControllerResponse,
  extractCookie,
} from "../modules/auth/auth.controller";

export type NextFunction = () => void | Promise<void>;

const globalLimiter = new PersistentRateLimiter(100, 60);

/**
 * Middleware to verify an opaque server-side DB session cookie.
 * Spoofed identity headers, request body identity fields, raw ID tokens, and demo fallbacks
 * are strictly ignored/rejected.
 */
export async function authenticate(
  req: ControllerRequest,
  res: ControllerResponse,
  next: NextFunction,
) {
  const token = extractCookie(req, "handover_session");
  if (!token) {
    return res.status(401).json({ success: false, error: "Authentication required" });
  }

  let verified;
  try {
    verified = await authService.verifySession(token);
  } catch {
    return res.status(401).json({ success: false, error: "Authentication required" });
  }

  if (!verified) {
    return res.status(401).json({ success: false, error: "Invalid or expired session" });
  }

  const limit = await globalLimiter.check(`global:${verified.user.id}`);
  if (!limit.allowed) {
    res.setHeader?.("Retry-After", String(limit.resetSeconds));
    return res
      .status(429)
      .json({ success: false, error: "Too many requests. Please wait a moment." });
  }

  req.user = verified.user;
  req.studentProfile = verified.studentProfile;
  req.sessionId = verified.sessionId;
  setRequestActor({
    userId: verified.user.id,
    role: verified.user.role,
    institutionId: verified.user.institutionId,
  });
  await next();
}

/**
 * Middleware to require specific role
 */
export function requireRole(...roles: UserRole[]) {
  return (req: ControllerRequest, res: ControllerResponse, next: NextFunction) => {
    const user = req.user as User | undefined;
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }

    if (!roles.includes(user.role)) {
      return res
        .status(403)
        .json({ success: false, error: `Forbidden: Requires ${roles.join(" or ")} role` });
    }

    return next();
  };
}

/**
 * Middleware to enforce fine-grained action permission
 */
export function requirePermission(action: PermissionAction, resource: PermissionResource) {
  return (req: ControllerRequest, res: ControllerResponse, next: NextFunction) => {
    const user = req.user as User | undefined;
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }

    const student = user.role === "student" ? req.studentProfile : undefined;
    const context = {
      institutionId: user.institutionId,
      sectionId: req.params?.["sectionId"] || student?.sectionId,
      studentId: student?.id,
      targetStudentId: req.params?.["studentId"],
    };

    if (!can(user, action, resource, context)) {
      return res
        .status(403)
        .json({ success: false, error: `Forbidden: Cannot perform ${action} on ${resource}` });
    }

    return next();
  };
}
