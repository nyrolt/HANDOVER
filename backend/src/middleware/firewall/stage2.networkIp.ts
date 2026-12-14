import type { Request, Response } from "express";
import { AuditLogService } from "../../modules/security/auditLog.service";

/**
 * STAGE 2 — NETWORK, CIDR IP FILTERING, HTTP METHOD ALLOWLIST & REQUEST-SMUGGLING GUARD
 *
 * Enforces:
 * 1. Explicit HTTP method allowlist (blocks TRACE, TRACK, CONNECT, PROPFIND, etc. with 405).
 * 2. Request-smuggling guard (rejects ambiguous simultaneous Transfer-Encoding + Content-Length).
 * 3. IPv4 exact/CIDR + IPv6 exact denylist (`FIREWALL_DENY_IPS`).
 * 4. Optional IPv4/CIDR + IPv6 allowlist (`FIREWALL_ALLOW_IPS`).
 */

const ALLOWED_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
const BLOCKED_HTTP_METHODS = new Set(["TRACE", "TRACK", "CONNECT"]);

export function getClientIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || "unknown";
  return raw.replace(/^::ffff:/, "");
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let acc = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number.parseInt(part, 10);
    if (n < 0 || n > 255) return null;
    acc = (acc << 8) | n;
  }
  return acc >>> 0;
}

/**
 * Matches an exact IPv4/IPv6 address or an IPv4 CIDR subnet (e.g. "203.0.113.0/24").
 */
export function matchesIpOrCidr(clientIp: string, rule: string): boolean {
  const trimmed = rule.trim().toLowerCase();
  const normalizedClient = clientIp.trim().toLowerCase();
  if (!trimmed) return false;
  if (!trimmed.includes("/")) {
    return normalizedClient === trimmed;
  }
  const [networkStr, prefixStr] = trimmed.split("/");
  const prefix = Number.parseInt(prefixStr || "", 10);
  if (!networkStr || !Number.isFinite(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }
  const clientInt = ipv4ToInt(normalizedClient);
  const netInt = ipv4ToInt(networkStr);
  if (clientInt === null || netInt === null) return false;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (clientInt & mask) === (netInt & mask);
}

/**
 * Executes Stage 2 checks. Returns `true` if the request may proceed, `false` if blocked.
 */
export function runStage2NetworkIp(req: Request, res: Response, clientIp: string): boolean {
  // 2A. Strict HTTP method allowlist (blocks TRACE/TRACK/CONNECT and arbitrary WebDAV/smuggled verbs)
  const method = (req.method || "GET").toUpperCase();
  if (BLOCKED_HTTP_METHODS.has(method) || !ALLOWED_HTTP_METHODS.has(method)) {
    void AuditLogService.record({
      action: "firewall.stage2.method_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { method, path: req.path },
    });
    res.status(405).json({ success: false, error: "HTTP method not allowed" });
    return false;
  }

  // 2B. HTTP Request Smuggling guard (RFC 9112 §6.3: reject TE + CL conflict)
  const headers = req.headers || {};
  if (headers["transfer-encoding"] !== undefined && headers["content-length"] !== undefined) {
    void AuditLogService.record({
      action: "firewall.stage2.request_smuggling_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path },
    });
    res.status(400).json({
      success: false,
      error: "Ambiguous request framing rejected",
    });
    return false;
  }

  // 2C. IP / CIDR Denylist
  const denyRules = (process.env["FIREWALL_DENY_IPS"] || "")
    .split(",")
    .map((ip) => ip.trim())
    .filter(Boolean);
  if (denyRules.some((rule) => matchesIpOrCidr(clientIp, rule))) {
    void AuditLogService.record({
      action: "firewall.phase2.ip_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path },
    });
    res.status(403).json({ success: false, error: "Access denied by network policy" });
    return false;
  }

  // 2D. Optional IP / CIDR Allowlist
  const allowRules = (process.env["FIREWALL_ALLOW_IPS"] || "")
    .split(",")
    .map((ip) => ip.trim())
    .filter(Boolean);
  if (allowRules.length > 0 && !allowRules.some((rule) => matchesIpOrCidr(clientIp, rule))) {
    void AuditLogService.record({
      action: "firewall.stage2.ip_not_allowlisted",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path },
    });
    res.status(403).json({ success: false, error: "Access denied by IP allowlist policy" });
    return false;
  }

  return true;
}
