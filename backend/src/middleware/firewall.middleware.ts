import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import { AuditLogService } from "../modules/security/auditLog.service";
import { serverConfig } from "../config/env";
import { logger } from "../config/logger";

// Stage 1: Bounded in-memory pre-parse volumetric burst guard (complements NGINX limit_req_zone)
const MAX_TRACKED_BURST_IPS = 10_000;
const EDGE_BURST_WINDOW_MS = 60_000;
const edgeBurstCounters = new Map<string, { count: number; resetAt: number }>();

// Stage 2: Blocked HTTP methods (XST / proxy tunneling)
const BLOCKED_HTTP_METHODS = new Set(["TRACE", "TRACK", "CONNECT"]);

// Stage 3: WAF signatures (URL & JSON string fields)
const WAF_URI_PATTERN =
  /(\.\.[/\\]|%2e%2e%2f|%2e%2e%5c|<script\b|%3cscript|\0|%00|union\s+select\b|;\s*drop\s+table\b)/i;
const WAF_BODY_PATTERN =
  /(<script\b[^>]*>|javascript:\s*[^\s]|\0|union\s+all?\s+select\b|;\s*(drop|truncate)\s+table\b|'\s+or\s+'1'\s*=\s*'1)/i;
const BINARY_UPLOAD_KEYS = new Set(["fileBase64", "imageBase64", "contentBase64", "fileData"]);

// Stage 4: Deep inspection (bots, prototype pollution, structural JSON anomalies)
const BAD_BOT_PATTERN =
  /(sqlmap|nikto|acunetix|nessus|masscan|nmap|dirbuster|gobuster|wpscan|nuclei|zgrab)/i;
const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_JSON_NESTING_DEPTH = 12;
const MAX_JSON_TOTAL_KEYS = 500;

// Stage 5: Outbound response DLP keys & connection-string pattern
const DLP_FORBIDDEN_RESPONSE_KEYS = new Set([
  "password_hash",
  "token_hash",
  "service_role_key",
  "supabase_service_role_key",
  "vault_encryption_key",
  "database_url",
  "direct_url",
  "teacher_scan_internal_token",
]);
const POSTGRES_URI_LEAK_PATTERN = /postgres(?:ql)?:\/\/[^/\s:@]+:[^@\s]+@[^\s"']+/gi;

function getClientIp(req: Request): string {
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
 * Stage 2 helper: matches an exact IP address or an IPv4 CIDR subnet (e.g. "203.0.113.0/24").
 */
export function matchesIpOrCidr(clientIp: string, rule: string): boolean {
  const trimmed = rule.trim();
  if (!trimmed) return false;
  if (!trimmed.includes("/")) {
    return clientIp === trimmed;
  }
  const [networkStr, prefixStr] = trimmed.split("/");
  const prefix = Number.parseInt(prefixStr || "", 10);
  if (!networkStr || !Number.isFinite(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }
  const clientInt = ipv4ToInt(clientIp);
  const netInt = ipv4ToInt(networkStr);
  if (clientInt === null || netInt === null) return false;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (clientInt & mask) === (netInt & mask);
}

/**
 * Stage 1 helper: checks pre-parse per-IP burst ceiling.
 */
export function checkEdgeBurstLimit(
  clientIp: string,
  maxRequestsPerMin?: number,
): { allowed: boolean; retryAfterSec: number; count: number } {
  const limit =
    maxRequestsPerMin ??
    Math.max(10, Number.parseInt(process.env["FIREWALL_EDGE_MAX_REQ_PER_MIN"] || "600", 10) || 600);
  const now = Date.now();
  const existing = edgeBurstCounters.get(clientIp);

  if (!existing || existing.resetAt <= now) {
    if (edgeBurstCounters.size >= MAX_TRACKED_BURST_IPS) {
      for (const [k, v] of edgeBurstCounters.entries()) {
        if (v.resetAt <= now) edgeBurstCounters.delete(k);
      }
      if (edgeBurstCounters.size >= MAX_TRACKED_BURST_IPS) {
        const oldest = edgeBurstCounters.keys().next().value;
        if (oldest !== undefined) edgeBurstCounters.delete(oldest);
      }
    }
    edgeBurstCounters.set(clientIp, { count: 1, resetAt: now + EDGE_BURST_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0, count: 1 };
  }

  existing.count += 1;
  if (existing.count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec, count: existing.count };
  }

  return { allowed: true, retryAfterSec: 0, count: existing.count };
}

export function resetEdgeBurstCounters(): void {
  edgeBurstCounters.clear();
}

function inspectBodyStructureAndWaf(
  value: unknown,
  state: { keyCount: number; protoPollution: boolean; wafHit: boolean; anomalyHit: boolean },
  depth = 0,
): void {
  if (state.protoPollution || state.wafHit || state.anomalyHit) return;

  if (depth > MAX_JSON_NESTING_DEPTH) {
    state.anomalyHit = true;
    return;
  }

  if (typeof value === "string") {
    if (value.length <= 16_384 && WAF_BODY_PATTERN.test(value)) {
      state.wafHit = true;
    }
    return;
  }

  if (!value || typeof value !== "object") return;

  if (Array.isArray(value)) {
    if (value.length > MAX_JSON_TOTAL_KEYS) {
      state.anomalyHit = true;
      return;
    }
    for (const item of value) {
      inspectBodyStructureAndWaf(item, state, depth + 1);
      if (state.protoPollution || state.wafHit || state.anomalyHit) return;
    }
    return;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      state.protoPollution = true;
      return;
    }
    state.keyCount += 1;
    if (state.keyCount > MAX_JSON_TOTAL_KEYS) {
      state.anomalyHit = true;
      return;
    }
    if (BINARY_UPLOAD_KEYS.has(key)) {
      continue;
    }
    inspectBodyStructureAndWaf(record[key], state, depth + 1);
    if (state.protoPollution || state.wafHit || state.anomalyHit) return;
  }
}

/**
 * Stage 5 (Egress Filtering): Strict outbound URL allowlist preventing SSRF
 * against cloud metadata services (169.254.169.254) and unapproved external hosts.
 */
export function assertAllowedEgressUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Blocked egress protocol");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "169.254.169.254" ||
    host === "metadata.google.internal" ||
    host === "169.254.170.2" ||
    host === "fd00:ec2::254"
  ) {
    throw new Error("Blocked SSRF target: cloud metadata endpoint");
  }
  const configuredAllowed = (process.env["EGRESS_ALLOWED_HOSTS"] || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const supabaseHost = process.env["SUPABASE_URL"]
    ? new URL(process.env["SUPABASE_URL"]).hostname.toLowerCase()
    : "";
  let forensicsHost = "";
  const rawForensicsUrl = process.env["TEACHER_SCAN_URL"]?.trim();
  if (rawForensicsUrl) {
    try {
      const parsedForensics = new URL(rawForensicsUrl);
      const fh = parsedForensics.hostname.toLowerCase();
      const isLoopback = fh === "127.0.0.1" || fh === "localhost" || fh === "::1" || fh === "[::1]";
      if (
        parsedForensics.protocol === "https:" ||
        (parsedForensics.protocol === "http:" &&
          (isLoopback || process.env["ALLOW_INSECURE_REMOTE_FORENSICS"] === "true"))
      ) {
        forensicsHost = fh;
      }
    } catch {
      // Ignore malformed TEACHER_SCAN_URL here; caller will fail closed
    }
  }
  const allowedHosts = new Set([
    "127.0.0.1",
    "localhost",
    supabaseHost,
    forensicsHost,
    ...configuredAllowed,
  ]);
  allowedHosts.delete("");
  if (!allowedHosts.has(host)) {
    throw new Error(`Blocked outbound egress host: ${host}`);
  }
  return parsed;
}

/**
 * Stage 5 (Outbound DLP): Strips accidentally serialized sensitive secret keys
 * and redacts PostgreSQL connection strings from JSON response payloads.
 */
export function sanitizeEgressPayload<T>(payload: T, depth = 0): T {
  if (depth > 16 || payload === null || payload === undefined) return payload;

  if (typeof payload === "string") {
    if (POSTGRES_URI_LEAK_PATTERN.test(payload)) {
      POSTGRES_URI_LEAK_PATTERN.lastIndex = 0;
      return payload.replace(POSTGRES_URI_LEAK_PATTERN, "[REDACTED_DATABASE_URI]") as unknown as T;
    }
    return payload;
  }

  if (Array.isArray(payload)) {
    return payload.map((item) => sanitizeEgressPayload(item, depth + 1)) as unknown as T;
  }

  if (typeof payload === "object" && !(payload instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      if (DLP_FORBIDDEN_RESPONSE_KEYS.has(k.toLowerCase())) {
        logger.warn("Firewall Stage 5 DLP stripped sensitive response key", { key: k });
        continue;
      }
      out[k] = sanitizeEgressPayload(v, depth + 1);
    }
    return out as T;
  }

  return payload;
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
 * Stages 1–4 (Pre-Parse): Runs BEFORE body parsers so floods, blocked IPs/CIDRs,
 * forbidden HTTP methods, WAF URL patterns, and vulnerability scanners never consume JSON RAM.
 */
export function preParseFirewall(req: Request, res: Response, next: NextFunction): void {
  const clientIp = getClientIp(req);
  applyResponseSecurityHeaders(res);

  // Stage 1: Volumetric / Flood Protection (pre-parse per-IP burst ceiling)
  const stage1Enabled =
    process.env["FIREWALL_STAGE1_ENABLED"] !== "false" &&
    (process.env["NODE_ENV"] !== "test" || process.env["FIREWALL_EDGE_TEST_ENFORCE"] === "true");
  if (stage1Enabled) {
    const burst = checkEdgeBurstLimit(clientIp);
    if (!burst.allowed) {
      res.setHeader("Retry-After", String(burst.retryAfterSec));
      void AuditLogService.record({
        action: "firewall.stage1.burst_blocked",
        resourceType: "request",
        outcome: "DENIED",
        ipAddress: clientIp,
        metadata: { path: req.path, count: burst.count },
      });
      res.status(429).json({
        success: false,
        error: "Rate limit exceeded by edge firewall. Please retry shortly.",
      });
      return;
    }
  }

  // Stage 2: Network, CIDR IP Filtering & Method Restriction
  const method = (req.method || "GET").toUpperCase();
  if (BLOCKED_HTTP_METHODS.has(method)) {
    void AuditLogService.record({
      action: "firewall.stage2.method_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { method, path: req.path },
    });
    res.status(405).json({ success: false, error: "HTTP method not allowed" });
    return;
  }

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
    return;
  }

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
    return;
  }

  // Stage 3 (Pre-Parse): WAF — OWASP Top 10 pattern checks on URL & query string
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

  // Stage 4 (Pre-Parse): Bad Bot / Automated Scanner guard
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
 * Stages 3–5 (Post-Parse): Runs AFTER JSON/urlencoded parsers to block body WAF attacks,
 * prototype pollution, deep/wide JSON anomalies, and attach Stage 5 outbound response DLP.
 */
export function postParseFirewall(req: Request, res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === "object") {
    const state = { keyCount: 0, protoPollution: false, wafHit: false, anomalyHit: false };
    inspectBodyStructureAndWaf(req.body, state);

    if (state.protoPollution) {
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

    if (state.anomalyHit) {
      void AuditLogService.record({
        action: "firewall.stage4.payload_anomaly_blocked",
        resourceType: "request",
        outcome: "DENIED",
        ipAddress: getClientIp(req),
        metadata: { path: req.path },
      });
      res.status(400).json({ success: false, error: "Payload complexity limit exceeded" });
      return;
    }

    if (state.wafHit) {
      void AuditLogService.record({
        action: "firewall.stage3.body_waf_blocked",
        resourceType: "request",
        outcome: "DENIED",
        ipAddress: getClientIp(req),
        metadata: { path: req.path },
      });
      res
        .status(403)
        .json({ success: false, error: "Request blocked by Web Application Firewall" });
      return;
    }
  }

  // Stage 5: Wrap res.json once to enforce outbound response DLP
  if (typeof res.json === "function" && !(res.locals && res.locals["__dlpWrapped"])) {
    if (res.locals) {
      res.locals["__dlpWrapped"] = true;
    }
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => originalJson(sanitizeEgressPayload(body))) as typeof res.json;
  }

  next();
}

/**
 * Combined 5-Stage Server Firewall (retained for unit tests and single-middleware consumers).
 */
export function fivePhaseFirewall(req: Request, res: Response, next: NextFunction): void {
  preParseFirewall(req, res, () => {
    postParseFirewall(req, res, next);
  });
}
