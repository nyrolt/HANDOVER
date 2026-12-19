import type { Response } from "express";
import { logger } from "../../config/logger";

/**
 * STAGE 5 — OUTBOUND EGRESS FILTERING (SSRF) & RESPONSE DATA LOSS PREVENTION (DLP)
 *
 * 1. Outbound Egress Guard (`assertAllowedEgressUrl`):
 *    - Allows only http:/https: to explicitly approved hosts (loopback, SUPABASE_URL,
 *      HTTPS TEACHER_SCAN_URL, EGRESS_ALLOWED_HOSTS).
 *    - Unconditionally blocks cloud metadata IPs (AWS/GCP/Azure/ECS/Alibaba),
 *      RFC1918 private networks, link-local 169.254.0.0/16, and obfuscated decimal/hex IPs.
 * 2. Outbound Response DLP (`sanitizeEgressPayload` + `attachStage5ResponseDlp`):
 *    - Wraps `res.json` once per request to recursively strip forbidden secret keys
 *      and redact PostgreSQL URIs, Supabase service-role secrets, and PEM private keys.
 */

const CLOUD_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
  "169.254.170.2",
  "fd00:ec2::254",
  "[fd00:ec2::254]",
  "100.100.100.200",
]);

const DLP_FORBIDDEN_RESPONSE_KEYS = new Set([
  "password_hash",
  "token_hash",
  "service_role_key",
  "supabase_service_role_key",
  "vault_encryption_key",
  "database_url",
  "direct_url",
  "teacher_scan_internal_token",
  "forensics_decryption_key",
  "private_key",
]);

const POSTGRES_URI_LEAK_PATTERN = /postgres(?:ql)?:\/\/[^/\s:@]+:[^@\s]+@[^\s"']+/gi;
const SUPABASE_SECRET_KEY_PATTERN = /\bsb_secret_[A-Za-z0-9_-]{12,}\b/g;
const PEM_PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;

function isPrivateOrLinkLocalIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) {
    return false;
  }
  const [a, b] = parts.map((p) => Number.parseInt(p, 10));
  if (a === 169 && b === 254) return true; // AWS/Azure/GCP link-local metadata
  if (a === 10) return true; // RFC1918 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 0) return true; // 0.0.0.0/8
  return false;
}

function isObfuscatedNumericIp(host: string): boolean {
  // Reject decimal integer IPs (e.g. 2852039166) or hex IPs (0xa9fea9fe)
  return /^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host);
}

/**
 * Validates any outbound HTTP/HTTPS URL before server-side fetch().
 * Throws an Error on SSRF, private-network escape, or unapproved egress host.
 */
export function assertAllowedEgressUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Blocked egress protocol");
  }
  const host = parsed.hostname.toLowerCase();

  if (CLOUD_METADATA_HOSTS.has(host) || isObfuscatedNumericIp(host)) {
    throw new Error("Blocked SSRF target: cloud metadata endpoint");
  }

  const configuredAllowed = (process.env["EGRESS_ALLOWED_HOSTS"] || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (isPrivateOrLinkLocalIpv4(host) && !configuredAllowed.includes(host)) {
    throw new Error(`Blocked SSRF target: private/link-local address (${host})`);
  }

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
          (isLoopback ||
            (process.env["NODE_ENV"] !== "production" &&
              process.env["ALLOW_INSECURE_REMOTE_FORENSICS"] === "true")))
      ) {
        forensicsHost = fh;
      }
    } catch {
      // Malformed TEACHER_SCAN_URL fails closed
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
 * Recursively strips forbidden secret keys and redacts sensitive URIs/tokens from JSON payloads.
 */
export function sanitizeEgressPayload<T>(payload: T, depth = 0): T {
  if (depth > 16 || payload === null || payload === undefined) return payload;

  if (typeof payload === "string") {
    let cleaned: string = payload;
    if (POSTGRES_URI_LEAK_PATTERN.test(cleaned)) {
      POSTGRES_URI_LEAK_PATTERN.lastIndex = 0;
      cleaned = cleaned.replace(POSTGRES_URI_LEAK_PATTERN, "[REDACTED_DATABASE_URI]");
    }
    if (SUPABASE_SECRET_KEY_PATTERN.test(cleaned)) {
      SUPABASE_SECRET_KEY_PATTERN.lastIndex = 0;
      cleaned = cleaned.replace(SUPABASE_SECRET_KEY_PATTERN, "[REDACTED_SECRET_KEY]");
    }
    if (PEM_PRIVATE_KEY_PATTERN.test(cleaned)) {
      PEM_PRIVATE_KEY_PATTERN.lastIndex = 0;
      cleaned = cleaned.replace(PEM_PRIVATE_KEY_PATTERN, "[REDACTED_PRIVATE_KEY]");
    }
    return cleaned as unknown as T;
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

/**
 * Wraps `res.json()` once per request to enforce outbound response DLP automatically.
 */
export function attachStage5ResponseDlp(res: Response): void {
  if (typeof res.json === "function" && !(res.locals && res.locals["__dlpWrapped"])) {
    if (res.locals) {
      res.locals["__dlpWrapped"] = true;
    }
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => originalJson(sanitizeEgressPayload(body))) as typeof res.json;
  }
}
