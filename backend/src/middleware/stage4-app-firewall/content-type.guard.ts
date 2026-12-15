import type { Request, Response, NextFunction } from "express";
import { extractFirewallIp, logFirewallBlock } from "./firewall-audit";

/**
 * Stage 4 Guard — Allowed Write Content-Type Enforcement (`415 Unsupported Media Type`)
 *
 * Permits only `application/json`, `multipart/form-data`, and `application/x-www-form-urlencoded`
 * (plus JSON-structured `+json` media types) on state-changing requests that carry a body or
 * declare a Content-Type header. Empty-body requests (e.g. `POST /api/auth/logout` with no
 * body and no Content-Type) are cleanly allowed.
 */

export const ALLOWED_WRITE_CONTENT_TYPES = new Set([
  "application/json",
  "multipart/form-data",
  "application/x-www-form-urlencoded",
]);

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH"]);

function normalizeMediaType(rawHeader: string): string {
  return rawHeader.split(";")[0]?.trim().toLowerCase() || "";
}

function isAllowedWriteMediaType(mediaType: string): boolean {
  if (!mediaType) return false;
  if (ALLOWED_WRITE_CONTENT_TYPES.has(mediaType)) return true;
  return mediaType.startsWith("application/") && mediaType.endsWith("+json");
}

function hasRequestBody(req: Request): boolean {
  const headers = req.headers || {};
  const rawLength = headers["content-length"];
  if (typeof rawLength === "string") {
    const parsed = Number.parseInt(rawLength, 10);
    if (Number.isFinite(parsed) && parsed > 0) return true;
  }
  if (headers["transfer-encoding"] !== undefined) {
    return true;
  }
  if (req.body && typeof req.body === "object" && Object.keys(req.body as object).length > 0) {
    return true;
  }
  if (typeof req.body === "string" && req.body.length > 0) {
    return true;
  }
  return false;
}

export function contentTypeGuard(req: Request, res: Response, next: NextFunction): void {
  const method = (req.method || "GET").toUpperCase();
  if (!WRITE_METHODS.has(method)) {
    return next();
  }

  const rawContentType = req.headers?.["content-type"];
  const headerStr = Array.isArray(rawContentType)
    ? rawContentType[0] || ""
    : typeof rawContentType === "string"
      ? rawContentType
      : "";

  if (!headerStr.trim()) {
    if (!hasRequestBody(req)) {
      return next();
    }
    logFirewallBlock({
      stage: "stage4-app-firewall",
      rule: "missing_write_content_type",
      method,
      path: req.path || req.originalUrl || "/",
      ip: extractFirewallIp(req),
      statusCode: 415,
    });
    res.status(415).json({
      success: false,
      error:
        "Unsupported Media Type. Write requests must use application/json, multipart/form-data, or application/x-www-form-urlencoded.",
    });
    return;
  }

  const mediaType = normalizeMediaType(headerStr);
  if (!isAllowedWriteMediaType(mediaType)) {
    logFirewallBlock({
      stage: "stage4-app-firewall",
      rule: "unsupported_content_type",
      method,
      path: req.path || req.originalUrl || "/",
      ip: extractFirewallIp(req),
      statusCode: 415,
    });
    res.status(415).json({
      success: false,
      error:
        "Unsupported Media Type. Write requests must use application/json, multipart/form-data, or application/x-www-form-urlencoded.",
    });
    return;
  }

  return next();
}
