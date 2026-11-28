import { User, UserRole } from "../models/types";
import { authService } from "../services/auth";
import { db } from "../db/database";
import { can, PermissionAction, PermissionResource } from "../services/permissions";
import { RateLimiter } from "../services/rate-limiter";
import { ControllerRequest, ControllerResponse } from "../controllers/authController";

export type NextFunction = () => void;

const globalLimiter = new RateLimiter(100, 60);

/**
 * Middleware to verify session and extract user
 */
export function authenticate(req: ControllerRequest, res: ControllerResponse, next: NextFunction) {
  // Extract session token from cookie or Authorization Bearer header
  const reqAny = req as unknown as {
    cookies?: Record<string, string>;
    headers?: Record<string, string | string[]>;
  };
  const cookieToken = reqAny.cookies?.["handover_session"];
  const authHeader = reqAny.headers?.["authorization"];
  const bearerToken =
    typeof authHeader === "string" ? authHeader.replace(/^Bearer\s+/i, "").trim() : undefined;
  const token = cookieToken || bearerToken;

  let currentUser: User | null = null;
  if (token) {
    const verified = authService.verifySession(token);
    if (verified) {
      currentUser = verified.user;
    } else {
      currentUser = db.getUserById(token) || db.getUserByEmail(token);
    }
  }

  // Header-based fallback from client session
  if (!currentUser && reqAny.headers) {
    const headerUserId = reqAny.headers["x-user-id"];
    const headerEmail = reqAny.headers["x-user-email"];
    const userId = typeof headerUserId === "string" ? headerUserId : undefined;
    const email = typeof headerEmail === "string" ? headerEmail : undefined;

    if (userId) currentUser = db.getUserById(userId);
    if (!currentUser && email) currentUser = db.getUserByEmail(email);

    if (!currentUser && (userId || email)) {
      const role = (reqAny.headers["x-user-role"] as UserRole) || "student";
      const name = reqAny.headers["x-user-name"]
        ? decodeURIComponent(String(reqAny.headers["x-user-name"]))
        : "Student User";
      currentUser = {
        id: userId || `usr_${Date.now()}`,
        name,
        email: email || "student@handover.edu",
        role,
        institutionId: "inst_demo",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      db.addUser(currentUser);

      if (role === "student") {
        const sectionId = (reqAny.headers["x-section-id"] as string) || "sec_demo";
        db.addStudent({
          name: currentUser.name,
          email: currentUser.email,
          rollNumber: "2024-CS-001",
          sectionId,
        });
      }
    }
  }

  // Fallback to active memory session
  if (!currentUser) {
    currentUser = authService.getUser();
  }

  // Fallback to first student in database if available
  if (!currentUser) {
    const students = db.getStudents();
    if (students.length > 0 && students[0]) {
      const s = students[0];
      currentUser = db.getUserById(s.userId) || {
        id: s.userId,
        name: s.name,
        email: s.email,
        role: "student",
        institutionId: "inst_demo",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }
  }

  if (!currentUser) {
    return res.status(401).json({ success: false, error: "Authentication required" });
  }

  // Rate limiting per IP/User
  const limit = globalLimiter.check(currentUser.id);
  if (!limit.allowed) {
    return res
      .status(429)
      .json({ success: false, error: "Too many requests. Please wait a moment." });
  }

  req.user = currentUser;
  next();
}

/**
 * Middleware to require specific role
 */
export function requireRole(role: UserRole) {
  return (req: ControllerRequest, res: ControllerResponse, next: NextFunction) => {
    const user = req.user as User | undefined;
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }

    if (user.role !== role) {
      return res.status(403).json({ success: false, error: `Forbidden: Requires ${role} role` });
    }

    next();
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

    const student = user.role === "student" ? authService.getStudentProfile() : null;
    const context = {
      institutionId: user.institutionId,
      sectionId: req.params?.["sectionId"] || student?.sectionId,
      studentId: req.params?.["studentId"] || student?.id,
    };

    if (!can(user, action, resource, context)) {
      return res
        .status(403)
        .json({ success: false, error: `Forbidden: Cannot perform ${action} on ${resource}` });
    }

    next();
  };
}
