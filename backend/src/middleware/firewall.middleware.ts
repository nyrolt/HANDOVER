import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import { AuditLogService } from "../modules/security/auditLog.service";
import { serverConfig } from "../config/env";

const BAD_BOT_PATTERN = /(sqlmap|nikto|acunetix|nessus|masscan|nmap|dirbuster|gobuster)/i;
const WAF_URI_PATTERN =
  /(\.\.[/\\]|%2e%2e%2f|%2e%2e%5c|<script\b|%3cscript|\0|%00|union\s+select\b|;\s*drop\s+table\b)/i;
const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function getClientIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || "unknown";
  return raw.replace(/^::ffff:/, "");
}

function hasPrototypePollution(value: unknown, depth = 0): boolean {
  if (depth > 8 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasPrototypePollution(item, depth + 1));
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) return true;
    if (hasPrototypePollution((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

/**
 * Phase 5 (Egress Filtering & DLP): Strict outbound URL allowlist preventing SSRF
 * against cloud metadata services (169.254.169.254) and unapproved external hosts.
 */
export function assertAllowedEgressUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Blocked egress protocol");
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "169.254.169.254" || host === "metadata.google.internal") {
    throw new Error("Blocked SSRF target: cloud metadata endpoint");
  }
  const configuredAllowed = (process.env["EGRESS_ALLOWED_HOSTS"] || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const supabaseHost = process.env["SUPABASE_URL"]
    ? new URL(process.env["SUPABASE_URL"]).hostname.toLowerCase()
    : "";
  const allowedHosts = new Set(["127.0.0.1", "localhost", supabaseHost, ...configuredAllowed]);
  if (!allowedHosts.has(host)) {
    throw new Error(`Blocked outbound egress host: ${host}`);
  }
  return parsed;
}

function applyResponseSecurityHeaders(res: Response): void {
  const nonce = crypto.randomBytes(16).toString("base64");
  res.locals["cspNonce"] = nonce;
  const connectSources = Array.from(
    new Set(["'self'", "https://*.supabase.co", ...serverConfig.corsOrigins]),
  ).join(" ");

  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}'`,
      `style-src 'self' 'nonce-${nonce}'`,
      "img-src 'self' data: blob:",
      `connect-src ${connectSources}`,
      "font-src 'self' data:",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      ...(process.env["NODE_ENV"] !== "development" ? ["upgrade-insecure-requests"] : []),
    ].join("; "),
  );

  // Emit HSTS in production (and test assertions), never poison local HTTP development
  if (process.env["NODE_ENV"] !== "development") {
    res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
}

/**
 * Runs BEFORE body parsers so blocked IPs, WAF patterns, and scanners never consume JSON RAM.
 */
export function preParseFirewall(req: Request, res: Response, next: NextFunction): void {
  const clientIp = getClientIp(req);
  applyResponseSecurityHeaders(res);

  // Phase 2: IP Filtering
  const denyIps = (process.env["FIREWALL_DENY_IPS"] || "")
    .split(",")
    .map((ip) => ip.trim())
    .filter(Boolean);
  if (denyIps.includes(clientIp)) {
    void AuditLogService.record({
      action: "firewall.phase2.ip_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path },
    });
    res.status(403).json({ success: false, error: "Access denied by network policy" });
    return;
  }

  // Phase 3: WAF — OWASP Top 10 pattern checks on URL & query string
  const rawUrl = req.originalUrl || req.url || "";
  if (WAF_URI_PATTERN.test(rawUrl)) {
    void AuditLogService.record({
      action: "firewall.phase3.waf_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path },
    });
    res.status(403).json({ success: false, error: "Request blocked by Web Application Firewall" });
    return;
  }

  // Phase 4 (Pre-Parse): Bad Bot / Automated Scanner guard
  const ua = String(req.headers["user-agent"] || "");
  if (BAD_BOT_PATTERN.test(ua)) {
    void AuditLogService.record({
      action: "firewall.phase4.bot_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { userAgent: ua.slice(0, 100) },
    });
    res.status(403).json({ success: false, error: "Automated scanner blocked" });
    return;
  }

  next();
}

/**
 * Runs AFTER JSON/urlencoded parsers to block prototype pollution payloads.
 */
export function postParseFirewall(req: Request, res: Response, next: NextFunction): void {
  if (req.body && hasPrototypePollution(req.body)) {
    void AuditLogService.record({
      action: "firewall.phase4.proto_pollution_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: getClientIp(req),
      metadata: { path: req.path },
    });
    res.status(400).json({ success: false, error: "Malformed payload rejected" });
    return;
  }
  next();
}

/**
 * Combined 5-Phase Firewall (retained for unit tests and single-middleware consumers).
 */
export function fivePhaseFirewall(req: Request, res: Response, next: NextFunction): void {
  preParseFirewall(req, res, () => {
    postParseFirewall(req, res, next);
  });
}
