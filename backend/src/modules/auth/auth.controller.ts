import crypto from "node:crypto";
import { serverConfig } from "../../config/env";
import type { Student, User } from "@handover/shared";
import { authService } from "./auth.service";
import { AuditLogService } from "../security/auditLog.service";
import { logger } from "../../config/logger";
import { PersistentRateLimiter } from "../security/persistentRateLimiter";

const LOGIN_LOCKOUT_WINDOW_SECONDS = parseInt(
  process.env["LOGIN_LOCKOUT_WINDOW_SECONDS"] || String(15 * 60),
  10,
);
const failedAccountIpLoginLimiter = new PersistentRateLimiter(
  parseInt(
    process.env["LOGIN_MAX_FAILED_ACCOUNT_ATTEMPTS"] ||
      (process.env["NODE_ENV"] === "test" ? "5" : "8"),
    10,
  ),
  LOGIN_LOCKOUT_WINDOW_SECONDS,
);
// Higher distributed brute-force ceiling per account across distinct IPs (prevents targeted single-IP DoS lockout)
const failedGlobalAccountLoginLimiter = new PersistentRateLimiter(
  parseInt(process.env["LOGIN_MAX_GLOBAL_ACCOUNT_ATTEMPTS"] || "25", 10),
  LOGIN_LOCKOUT_WINDOW_SECONDS,
);
const failedIpLoginLimiter = new PersistentRateLimiter(
  parseInt(process.env["LOGIN_MAX_FAILED_IP_ATTEMPTS"] || "100", 10),
  LOGIN_LOCKOUT_WINDOW_SECONDS,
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

export interface PaginationMeta {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

export interface ControllerResponse<T = unknown> {
  status: (code: number) => ControllerResponse<T>;
  json: (data: { success: boolean; data?: T; error?: string; pagination?: PaginationMeta }) => void;
  cookie?: (name: string, val: string, options: Record<string, unknown>) => unknown;
  clearCookie?: (name: string, options?: Record<string, unknown>) => unknown;
  setHeader?: (name: string, value: string) => unknown;
}

const registerIpLimiter = new PersistentRateLimiter(30, 15 * 60);
const registerAccountLimiter = new PersistentRateLimiter(5, 15 * 60);
const passwordResetIpLimiter = new PersistentRateLimiter(15, 15 * 60);
const passwordResetAccountLimiter = new PersistentRateLimiter(3, 15 * 60);
const resendVerificationIpLimiter = new PersistentRateLimiter(15, 15 * 60);
const resendVerificationAccountLimiter = new PersistentRateLimiter(3, 15 * 60);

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
      const accountIpKey = `failed-login:acct-ip:${clientIp}:${rawEmail || "anonymous"}`;
      const globalAccountKey = `failed-login:acct:${rawEmail || "anonymous"}`;
      const ipKey = `failed-login:ip:${clientIp}`;

      // 1. Check existing lockouts in a single SQL query without penalizing successful logins
      const [acctIpStatus, globalAcctStatus, ipStatus] = await PersistentRateLimiter.peekMany([
        { key: accountIpKey, limiter: failedAccountIpLoginLimiter },
        { key: globalAccountKey, limiter: failedGlobalAccountLoginLimiter },
        { key: ipKey, limiter: failedIpLoginLimiter },
      ]);
      if (!acctIpStatus || !globalAcctStatus || !ipStatus) {
        return res.status(500).json({ success: false, error: "Authentication service error" });
      }

      if (!acctIpStatus.allowed || !globalAcctStatus.allowed || !ipStatus.allowed) {
        const retryAfter = Math.max(
          acctIpStatus.resetSeconds,
          globalAcctStatus.resetSeconds,
          ipStatus.resetSeconds,
        );
        res.setHeader?.("Retry-After", String(retryAfter));
        void AuditLogService.record({
          action: "auth.login.lockout",
          resourceType: "session",
          outcome: "DENIED",
          ipAddress: clientIp,
          metadata: { email: rawEmail || "unknown", retryAfterSeconds: retryAfter },
        });
        return res.status(429).json({
          success: false,
          error: `Too many failed login attempts. Please try again in ${Math.ceil(retryAfter / 60)} minute(s).`,
        });
      }

      const result = await authService.loginWithPassword(req.body);
      if (!result.success || !result.data) {
        // 2. Increment brute-force counters ONLY on failed authentication
        await Promise.all([
          failedAccountIpLoginLimiter.check(accountIpKey),
          failedGlobalAccountLoginLimiter.check(globalAccountKey),
          failedIpLoginLimiter.check(ipKey),
        ]);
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

      // 3. Reset failed-attempt counter asynchronously so login response is not blocked by cleanup
      void failedAccountIpLoginLimiter.reset(accountIpKey);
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

      const [ipCheck, accountCheck] = await Promise.all([
        registerIpLimiter.check(ipKey),
        registerAccountLimiter.check(accountKey),
      ]);
      if (!ipCheck.allowed || !accountCheck.allowed) {
        const retryAfter = Math.max(ipCheck.resetSeconds, accountCheck.resetSeconds);
        res.setHeader?.("Retry-After", String(retryAfter));
        logger.warn("Auth registration rate limit exceeded", { clientIp });
        void AuditLogService.record({
          action: "auth.register.rate_limited",
          resourceType: "user",
          outcome: "DENIED",
          ipAddress: clientIp,
          metadata: { retryAfterSeconds: retryAfter },
        });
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
      const currentToken = extractCookie(req, "handover_session");
      if (currentToken) {
        await authService.revokeSession(currentToken);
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

  async listSessions(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Not authenticated" });
      }
      const sessions = await authService.listActiveSessionsForUser(user.id, req.sessionId);
      return res.status(200).json({ success: true, data: sessions });
    } catch (err) {
      logger.error("List sessions error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Failed to load active sessions" });
    }
  }

  async revokeSessionById(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Not authenticated" });
      }
      const targetId = req.params?.["sessionId"];
      if (!targetId) {
        return res.status(400).json({ success: false, error: "Session ID is required" });
      }
      const isRevokingCurrent = Boolean(req.sessionId && req.sessionId === targetId);
      if (isRevokingCurrent) {
        const currentToken = extractCookie(req, "handover_session");
        if (currentToken) {
          await authService.revokeSession(currentToken);
        }
      }
      const revoked = await authService.revokeSessionByIdForUser(user.id, targetId);
      if (!revoked && !isRevokingCurrent) {
        return res.status(404).json({ success: false, error: "Active session not found" });
      }
      if (isRevokingCurrent && typeof res.clearCookie === "function") {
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
        action: "auth.session.revoked",
        resourceType: "session",
        resourceId: targetId,
        outcome: "SUCCESS",
        ipAddress: getClientIp(req),
        metadata: { revokedCurrent: isRevokingCurrent },
      });
      return res.status(200).json({
        success: true,
        data: { sessionId: targetId, revokedCurrent: isRevokingCurrent },
      });
    } catch (err) {
      logger.error("Revoke session error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Failed to revoke session" });
    }
  }

  async forgotPassword(req: ControllerRequest<{ email?: string }>, res: ControllerResponse) {
    try {
      const clientIp = getClientIp(req);
      const rawEmail =
        typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      const [ipCheck, accountCheck] = await Promise.all([
        passwordResetIpLimiter.check(`pwd-reset:ip:${clientIp}`),
        passwordResetAccountLimiter.check(`pwd-reset:acct:${clientIp}:${rawEmail || "anonymous"}`),
      ]);
      if (!ipCheck.allowed || !accountCheck.allowed) {
        const retryAfter = Math.max(ipCheck.resetSeconds, accountCheck.resetSeconds);
        res.setHeader?.("Retry-After", String(retryAfter));
        void AuditLogService.record({
          action: "auth.password_reset.rate_limited",
          resourceType: "user",
          outcome: "DENIED",
          ipAddress: clientIp,
          metadata: { retryAfterSeconds: retryAfter },
        });
        return res.status(429).json({
          success: false,
          error: "Too many password reset requests. Please wait before trying again.",
        });
      }

      const result = await authService.requestPasswordReset(req.body);
      void AuditLogService.record({
        action: "auth.password_reset.requested",
        resourceType: "user",
        outcome: result.success ? "SUCCESS" : "FAILURE",
        ipAddress: clientIp,
      });
      if (!result.success) {
        return res.status(result.statusCode).json({
          success: false,
          error: result.error || "Unable to process password reset request",
        });
      }
      return res.status(200).json({ success: true, data: result.data });
    } catch (err) {
      logger.error("Forgot password error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Password reset service error" });
    }
  }

  async resetPassword(
    req: ControllerRequest<{ accessToken?: string; newPassword?: string }>,
    res: ControllerResponse,
  ) {
    try {
      const clientIp = getClientIp(req);
      const ipCheck = await passwordResetIpLimiter.check(`pwd-confirm:ip:${clientIp}`);
      if (!ipCheck.allowed) {
        res.setHeader?.("Retry-After", String(ipCheck.resetSeconds));
        return res.status(429).json({
          success: false,
          error: "Too many password reset attempts. Please wait and try again.",
        });
      }

      const result = await authService.confirmPasswordReset(req.body);
      void AuditLogService.record({
        action: "auth.password_reset.completed",
        resourceType: "user",
        outcome: result.success ? "SUCCESS" : "FAILURE",
        ipAddress: clientIp,
      });
      if (!result.success) {
        return res.status(result.statusCode).json({
          success: false,
          error: result.error || "Password reset failed",
        });
      }
      return res.status(200).json({ success: true, data: result.data });
    } catch (err) {
      logger.error("Reset password error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Password reset service error" });
    }
  }

  async resendVerification(req: ControllerRequest<{ email?: string }>, res: ControllerResponse) {
    try {
      const clientIp = getClientIp(req);
      const rawEmail =
        typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      const [ipCheck, accountCheck] = await Promise.all([
        resendVerificationIpLimiter.check(`resend-verify:ip:${clientIp}`),
        resendVerificationAccountLimiter.check(
          `resend-verify:acct:${clientIp}:${rawEmail || "anonymous"}`,
        ),
      ]);
      if (!ipCheck.allowed || !accountCheck.allowed) {
        const retryAfter = Math.max(ipCheck.resetSeconds, accountCheck.resetSeconds);
        res.setHeader?.("Retry-After", String(retryAfter));
        return res.status(429).json({
          success: false,
          error: "Too many verification email requests. Please wait before trying again.",
        });
      }

      const result = await authService.resendVerificationEmail(req.body);
      void AuditLogService.record({
        action: "auth.verification.resent",
        resourceType: "user",
        outcome: result.success ? "SUCCESS" : "FAILURE",
        ipAddress: clientIp,
      });
      if (!result.success) {
        return res.status(result.statusCode).json({
          success: false,
          error: result.error || "Unable to resend verification email",
        });
      }
      return res.status(200).json({ success: true, data: result.data });
    } catch (err) {
      logger.error(
        "Resend verification error",
        err instanceof Error ? err : new Error(String(err)),
      );
      return res.status(500).json({ success: false, error: "Verification email service error" });
    }
  }

  private ensureCsrfCookie(req: ControllerRequest, res: ControllerResponse): string {
    const existing = extractCookie(req, "handover_csrf");
    if (existing && existing.length >= 16) {
      return existing;
    }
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
    return csrfToken;
  }

  async getMe(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (req.user) {
        const csrfToken = this.ensureCsrfCookie(req, res);
        return res.status(200).json({
          success: true,
          data: {
            user: req.user,
            studentProfile: req.studentProfile,
            csrfToken,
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

      const csrfToken = this.ensureCsrfCookie(req, res);
      return res.status(200).json({
        success: true,
        data: {
          user: verified.user,
          studentProfile: verified.studentProfile,
          csrfToken,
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
