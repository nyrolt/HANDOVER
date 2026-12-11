import crypto from "node:crypto";
import { serverConfig } from "../../server/config";
import type { Student, User } from "../models/types";
import { authService } from "../services/auth";
import { AuditLogService } from "../services/auditLogService";
import { logger } from "../services/logger";
import { authRateLimiter, RateLimiter } from "../services/rate-limiter";
import { PersistentRateLimiter } from "../services/persistentRateLimiter";

const DAILY_LOGIN_WINDOW_SECONDS = 24 * 60 * 60;
const dailyAccountLoginLimiter = new PersistentRateLimiter(
  parseInt(process.env["LOGIN_MAX_ATTEMPTS_PER_DAY"] || "3", 10),
  DAILY_LOGIN_WINDOW_SECONDS,
);
const dailyIpLoginLimiter = new PersistentRateLimiter(
  parseInt(process.env["LOGIN_MAX_ATTEMPTS_PER_DAY"] || "3", 10),
  DAILY_LOGIN_WINDOW_SECONDS,
);

export interface ControllerRequest<T = unknown> {
  user?: User;
  studentProfile?: Student;
  sessionId?: string;
  method?: string;
  body: T;
  params?: Record<string, string>;
  query?: Record<string, string | undefined>;
  cookies?: Record<string, string>;
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
}

export interface ControllerResponse<T = unknown> {
  status: (code: number) => ControllerResponse<T>;
  json: (data: { success: boolean; data?: T; error?: string }) => void;
  cookie?: (name: string, val: string, options: Record<string, unknown>) => unknown;
  clearCookie?: (name: string, options?: Record<string, unknown>) => unknown;
  setHeader?: (name: string, value: string) => unknown;
}

const ipAuthLimiter = new RateLimiter(30, 15 * 60);

function getClientIp(req: ControllerRequest): string {
  const raw = req.ip || req.socket?.remoteAddress || "unknown";
  return raw.replace(/^::ffff:/, "");
}

export function extractCookie(req: ControllerRequest, name: string): string | undefined {
  const fromParser = req.cookies?.[name];
  if (typeof fromParser === "string" && fromParser.length > 0) {
    return fromParser;
  }

  const rawCookieHeader = req.headers?.["cookie"];
  if (typeof rawCookieHeader !== "string" || !rawCookieHeader) {
    return undefined;
  }

  for (const part of rawCookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      const val = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }

  return undefined;
}

export class AuthController {
  getCsrfToken(_req: ControllerRequest, res: ControllerResponse) {
    const csrfToken = crypto.randomBytes(24).toString("base64url");
    if (typeof res.cookie === "function") {
      res.cookie("handover_csrf", csrfToken, {
        httpOnly: false,
        sameSite: serverConfig.cookie.sameSite,
        secure: serverConfig.cookie.secure,
        ...(serverConfig.cookie.domain ? { domain: serverConfig.cookie.domain } : {}),
        path: "/",
        maxAge: serverConfig.sessionTtlMs,
      });
    }
    return res.status(200).json({ success: true, data: { csrfToken } });
  }

  async login(
    req: ControllerRequest<{ email: string; role?: string; password?: string }>,
    res: ControllerResponse,
  ) {
    try {
      const clientIp = getClientIp(req);
      const rawEmail =
        typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      const accountKey = `login:${clientIp}:${rawEmail || "anonymous"}`;
      const ipKey = `login-ip:${clientIp}`;

      const ipCheck = ipAuthLimiter.check(ipKey);
      const accountCheck = authRateLimiter.check(accountKey);
      if (!ipCheck.allowed || !accountCheck.allowed) {
        const retryAfter = Math.max(ipCheck.resetSeconds || 60, accountCheck.resetSeconds || 60);
        res.setHeader?.("Retry-After", String(retryAfter));
        logger.warn("Auth login rate limit exceeded", { clientIp });
        return res.status(429).json({
          success: false,
          error: "Too many login attempts. Please wait and try again.",
        });
      }

      const enforceDaily =
        serverConfig.isProduction || process.env["ENFORCE_DAILY_LOGIN_LIMIT"] === "true";
      if (enforceDaily) {
        const dailyAccKey = `daily-login:acct:${rawEmail || "anonymous"}`;
        const dailyIpKey = `daily-login:ip:${clientIp}`;
        const [dailyAcc, dailyIp] = await Promise.all([
          dailyAccountLoginLimiter.check(dailyAccKey),
          dailyIpLoginLimiter.check(dailyIpKey),
        ]);
        if (!dailyAcc.allowed || !dailyIp.allowed) {
          const retryAfter = Math.max(dailyAcc.resetSeconds, dailyIp.resetSeconds);
          res.setHeader?.("Retry-After", String(retryAfter));
          void AuditLogService.record({
            action: "auth.login.daily_lockout",
            resourceType: "session",
            outcome: "DENIED",
            ipAddress: clientIp,
            metadata: { email: rawEmail || "unknown", retryAfterSeconds: retryAfter },
          });
          return res.status(429).json({
            success: false,
            error: `Daily login attempt limit (3/day) exceeded. Please try again in ${Math.ceil(retryAfter / 3600)} hour(s).`,
          });
        }
      }

      const result = await authService.loginWithPassword(req.body);
      if (!result.success || !result.data) {
        void AuditLogService.record({
          action: "auth.login.failed",
          resourceType: "session",
          outcome: "FAILURE",
          ipAddress: clientIp,
          metadata: { email: rawEmail || "unknown", statusCode: result.statusCode },
        });
        return res.status(result.statusCode).json({
          success: false,
          error: result.error || "Authentication failed",
        });
      }

      authRateLimiter.reset(accountKey);
      void AuditLogService.record({
        institutionId: result.data.user.institutionId,
        actorUserId: result.data.user.id,
        actorRole: result.data.user.role,
        action: "auth.login.success",
        resourceType: "session",
        outcome: "SUCCESS",
        ipAddress: clientIp,
      });

      const csrfToken = crypto.randomBytes(24).toString("base64url");
      if (typeof res.cookie === "function") {
        res.cookie("handover_session", result.data.sessionToken, {
          httpOnly: true,
          sameSite: serverConfig.cookie.sameSite,
          secure: serverConfig.cookie.secure,
          ...(serverConfig.cookie.domain ? { domain: serverConfig.cookie.domain } : {}),
          path: "/",
          maxAge: serverConfig.sessionTtlMs,
        });
        res.cookie("handover_csrf", csrfToken, {
          httpOnly: false,
          sameSite: serverConfig.cookie.sameSite,
          secure: serverConfig.cookie.secure,
          ...(serverConfig.cookie.domain ? { domain: serverConfig.cookie.domain } : {}),
          path: "/",
          maxAge: serverConfig.sessionTtlMs,
        });
      }

      return res.status(200).json({
        success: true,
        data: {
          user: result.data.user,
          studentProfile: result.data.studentProfile,
          role: result.data.user.role,
          csrfToken,
        },
      });
    } catch (err) {
      logger.error("Auth login error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Authentication service error" });
    }
  }

  async register(req: ControllerRequest<Record<string, unknown>>, res: ControllerResponse) {
    try {
      const clientIp = getClientIp(req);
      const rawEmail =
        typeof req.body?.["email"] === "string"
          ? String(req.body["email"]).trim().toLowerCase()
          : "";
      const accountKey = `register:${clientIp}:${rawEmail || "anonymous"}`;
      const ipKey = `register-ip:${clientIp}`;

      const ipCheck = ipAuthLimiter.check(ipKey);
      const accountCheck = authRateLimiter.check(accountKey);
      if (!ipCheck.allowed || !accountCheck.allowed) {
        logger.warn("Auth registration rate limit exceeded", { clientIp });
        return res.status(429).json({
          success: false,
          error: "Too many registration attempts. Please wait and try again.",
        });
      }

      const result = await authService.registerPublicStudent(req.body);
      if (!result.success || !result.data) {
        return res.status(result.statusCode).json({
          success: false,
          error: result.error || "Registration failed",
        });
      }

      return res.status(201).json({
        success: true,
        data: result.data,
      });
    } catch (err) {
      logger.error("Auth registration error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Registration service error" });
    }
  }

  async logout(req: ControllerRequest, res: ControllerResponse) {
    try {
      const token = extractCookie(req, "handover_session");
      if (token) {
        await authService.revokeSession(token);
      }

      if (typeof res.clearCookie === "function") {
        res.clearCookie("handover_session", {
          path: "/",
          httpOnly: true,
          sameSite: serverConfig.cookie.sameSite,
          secure: serverConfig.cookie.secure,
          ...(serverConfig.cookie.domain ? { domain: serverConfig.cookie.domain } : {}),
        });
        res.clearCookie("handover_csrf", {
          path: "/",
          httpOnly: false,
          sameSite: serverConfig.cookie.sameSite,
          secure: serverConfig.cookie.secure,
          ...(serverConfig.cookie.domain ? { domain: serverConfig.cookie.domain } : {}),
        });
      }

      return res.status(200).json({ success: true });
    } catch (err) {
      logger.error("Auth logout error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Logout failed" });
    }
  }

  async logoutAll(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Not authenticated" });
      }
      const revokedCount = await authService.revokeAllSessionsForUser(user.id);
      if (typeof res.clearCookie === "function") {
        res.clearCookie("handover_session", {
          path: "/",
          httpOnly: true,
          sameSite: serverConfig.cookie.sameSite,
          secure: serverConfig.cookie.secure,
          ...(serverConfig.cookie.domain ? { domain: serverConfig.cookie.domain } : {}),
        });
        res.clearCookie("handover_csrf", {
          path: "/",
          httpOnly: false,
          sameSite: serverConfig.cookie.sameSite,
          secure: serverConfig.cookie.secure,
          ...(serverConfig.cookie.domain ? { domain: serverConfig.cookie.domain } : {}),
        });
      }
      void AuditLogService.record({
        institutionId: user.institutionId,
        actorUserId: user.id,
        actorRole: user.role,
        action: "auth.logout_all",
        resourceType: "session",
        outcome: "SUCCESS",
        ipAddress: getClientIp(req),
        metadata: { revokedCount },
      });
      return res.status(200).json({ success: true, data: { revokedCount } });
    } catch (err) {
      logger.error("Auth logout-all error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Failed to revoke all sessions" });
    }
  }

  async getMe(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (req.user) {
        return res.status(200).json({
          success: true,
          data: {
            user: req.user,
            studentProfile: req.studentProfile,
          },
        });
      }

      const token = extractCookie(req, "handover_session");
      if (!token) {
        return res.status(401).json({ success: false, error: "Not authenticated" });
      }

      const verified = await authService.verifySession(token);
      if (!verified) {
        return res.status(401).json({ success: false, error: "Not authenticated" });
      }

      return res.status(200).json({
        success: true,
        data: {
          user: verified.user,
          studentProfile: verified.studentProfile,
        },
      });
    } catch (err) {
      logger.error(
        "Auth session lookup error",
        err instanceof Error ? err : new Error(String(err)),
      );
      return res.status(500).json({ success: false, error: "Authentication service error" });
    }
  }
}

export const authController = new AuthController();
