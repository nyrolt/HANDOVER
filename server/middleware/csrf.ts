import crypto from "node:crypto";
import { serverConfig } from "../config";
import {
  ControllerRequest,
  ControllerResponse,
  extractCookie,
} from "../../backend/controllers/authController";
import { NextFunction } from "../../backend/middleware/authMiddleware";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function normalizeOrigin(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Protect against Cross-Site Request Forgery (CSRF) for mutating HTTP operations.
 * 1. If Origin or Referer is present, it must match the exact configured CORS allowlist.
 * 2. Any cookie-authenticated mutation (carrying handover_session) must include a matching
 *    double-submit X-CSRF-Token header matching the handover_csrf cookie.
 * 3. Pre-session requests with handover_csrf cookie also require a matching X-CSRF-Token;
 *    otherwise form-encoded non-JSON cross-site POSTs are rejected.
 */
export function csrfProtection(
  req: ControllerRequest,
  res: ControllerResponse,
  next: NextFunction,
) {
  const method = (req.method || "GET").toUpperCase();
  if (SAFE_METHODS.has(method)) {
    return next();
  }

  const originHeader = req.headers?.["origin"];
  const refererHeader = req.headers?.["referer"];
  const rawOrigin =
    (typeof originHeader === "string" ? originHeader : undefined) ||
    (typeof refererHeader === "string" ? refererHeader : undefined);

  if (rawOrigin) {
    const parsedOrigin = normalizeOrigin(rawOrigin);
    if (!parsedOrigin || !serverConfig.corsOrigins.includes(parsedOrigin)) {
      return res.status(403).json({
        success: false,
        error: "CSRF verification failed: Untrusted request origin",
      });
    }
  }

  const sessionCookie = extractCookie(req, "handover_session");
  const csrfCookie = extractCookie(req, "handover_csrf");
  const rawHeaderToken = req.headers?.["x-csrf-token"];
  const csrfHeader = typeof rawHeaderToken === "string" ? rawHeaderToken.trim() : "";

  if (sessionCookie) {
    if (!csrfCookie || !csrfHeader || !timingSafeMatch(csrfCookie, csrfHeader)) {
      return res.status(403).json({
        success: false,
        error: "CSRF verification failed: Missing or invalid CSRF token",
      });
    }
    return next();
  }

  if (csrfCookie) {
    if (!csrfHeader || !timingSafeMatch(csrfCookie, csrfHeader)) {
      return res.status(403).json({
        success: false,
        error: "CSRF verification failed: Missing or invalid CSRF token",
      });
    }
    return next();
  }

  // Block cross-site simple HTML form submissions when no session/CSRF cookie exists yet
  const rawContentType = req.headers?.["content-type"];
  const contentType = typeof rawContentType === "string" ? rawContentType.toLowerCase() : "";
  const isJsonRequest = contentType.includes("application/json");
  if (!isJsonRequest && !csrfHeader) {
    return res.status(403).json({
      success: false,
      error: "CSRF verification failed: Unsupported request content type",
    });
  }

  return next();
}
