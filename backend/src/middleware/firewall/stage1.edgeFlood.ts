import type { Request, Response } from "express";
import { AuditLogService } from "../../modules/security/auditLog.service";

/**
 * STAGE 1 — EDGE, VOLUMETRIC FLOOD, HEADER-FLOOD & AUTO-BAN STRIKE GUARD
 *
 * Complements NGINX `limit_req_zone` / `limit_conn_zone` at the Node edge:
 * 1. Bounded per-IP sliding-window burst ceiling (prevents memory exhaustion under spoofed floods).
 * 2. Automatic temporary IP ban after repeated high-severity WAF/scanner/pollution strikes.
 * 3. Header count & header byte-size caps to mitigate header-flood / Slowloris abuse.
 */

const MAX_TRACKED_BURST_IPS = 10_000;
const EDGE_BURST_WINDOW_MS = 60_000;
const MAX_TRACKED_STRIKE_IPS = 10_000;
const STRIKE_WINDOW_MS = 10 * 60_000;
const MAX_REQUEST_HEADERS = 100;
const MAX_SINGLE_HEADER_BYTES = 16_384;

interface BurstBucket {
  count: number;
  resetAt: number;
}

interface StrikeRecord {
  strikes: number;
  windowResetAt: number;
  bannedUntil: number;
}

const edgeBurstCounters = new Map<string, BurstBucket>();
const ipStrikeTable = new Map<string, StrikeRecord>();

function pruneMapIfFull<T>(
  map: Map<string, T>,
  maxSize: number,
  isExpired: (val: T, now: number) => boolean,
  now: number,
): void {
  if (map.size < maxSize) return;
  for (const [k, v] of map.entries()) {
    if (isExpired(v, now)) map.delete(k);
  }
  if (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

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
    pruneMapIfFull(edgeBurstCounters, MAX_TRACKED_BURST_IPS, (v, t) => v.resetAt <= t, now);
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

export function recordFirewallStrike(
  clientIp: string,
  options?: { threshold?: number; banMinutes?: number },
): { strikes: number; banned: boolean; retryAfterSec: number } {
  if (!clientIp || clientIp === "unknown") {
    return { strikes: 0, banned: false, retryAfterSec: 0 };
  }
  const strikeEnforcementEnabled =
    process.env["FIREWALL_STRIKE_BAN_ENABLED"] !== "false" &&
    (process.env["NODE_ENV"] !== "test" || process.env["FIREWALL_STRIKE_TEST_ENFORCE"] === "true");
  if (!strikeEnforcementEnabled) {
    return { strikes: 0, banned: false, retryAfterSec: 0 };
  }

  const threshold =
    options?.threshold ??
    Math.max(2, Number.parseInt(process.env["FIREWALL_STRIKE_BAN_THRESHOLD"] || "5", 10) || 5);
  const banMs =
    (options?.banMinutes ??
      Math.max(1, Number.parseInt(process.env["FIREWALL_STRIKE_BAN_MINUTES"] || "15", 10) || 15)) *
    60_000;

  const now = Date.now();
  const existing = ipStrikeTable.get(clientIp);

  if (!existing || (existing.windowResetAt <= now && existing.bannedUntil <= now)) {
    pruneMapIfFull(
      ipStrikeTable,
      MAX_TRACKED_STRIKE_IPS,
      (v, t) => v.windowResetAt <= t && v.bannedUntil <= t,
      now,
    );
    const banned = 1 >= threshold;
    ipStrikeTable.set(clientIp, {
      strikes: 1,
      windowResetAt: now + STRIKE_WINDOW_MS,
      bannedUntil: banned ? now + banMs : 0,
    });
    return { strikes: 1, banned, retryAfterSec: banned ? Math.ceil(banMs / 1000) : 0 };
  }

  existing.strikes += 1;
  if (existing.strikes >= threshold) {
    existing.bannedUntil = Math.max(existing.bannedUntil, now + banMs);
    return {
      strikes: existing.strikes,
      banned: true,
      retryAfterSec: Math.max(1, Math.ceil((existing.bannedUntil - now) / 1000)),
    };
  }

  return { strikes: existing.strikes, banned: false, retryAfterSec: 0 };
}

export function isTemporarilyBanned(clientIp: string): { banned: boolean; retryAfterSec: number } {
  const rec = ipStrikeTable.get(clientIp);
  if (!rec) return { banned: false, retryAfterSec: 0 };
  const now = Date.now();
  if (rec.bannedUntil > now) {
    return {
      banned: true,
      retryAfterSec: Math.max(1, Math.ceil((rec.bannedUntil - now) / 1000)),
    };
  }
  return { banned: false, retryAfterSec: 0 };
}

export function resetEdgeBurstCounters(): void {
  edgeBurstCounters.clear();
}

export function resetFirewallStrikes(): void {
  ipStrikeTable.clear();
}

/**
 * Executes Stage 1 checks. Returns `true` if the request may proceed, `false` if blocked.
 */
export function runStage1EdgeFlood(req: Request, res: Response, clientIp: string): boolean {
  // 1A. Temporary strike auto-ban check
  const ban = isTemporarilyBanned(clientIp);
  if (ban.banned) {
    res.setHeader("Retry-After", String(ban.retryAfterSec));
    void AuditLogService.record({
      action: "firewall.stage1.strike_ban_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path, retryAfterSec: ban.retryAfterSec },
    });
    res.status(403).json({
      success: false,
      error: "IP temporarily blocked due to repeated security violations.",
    });
    return false;
  }

  // 1B. Header count & single-header byte-size flood check
  const headersObj = req.headers || {};
  const headerKeys = Object.keys(headersObj);
  if (headerKeys.length > MAX_REQUEST_HEADERS) {
    void AuditLogService.record({
      action: "firewall.stage1.header_flood_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path, headerCount: headerKeys.length },
    });
    res.status(431).json({
      success: false,
      error: "Request header count limit exceeded.",
    });
    return false;
  }

  for (const key of headerKeys) {
    const val = headersObj[key];
    const len = Array.isArray(val)
      ? val.join(",").length
      : typeof val === "string"
        ? val.length
        : 0;
    if (len > MAX_SINGLE_HEADER_BYTES) {
      void AuditLogService.record({
        action: "firewall.stage1.header_size_blocked",
        resourceType: "request",
        outcome: "DENIED",
        ipAddress: clientIp,
        metadata: { path: req.path, header: key.slice(0, 40) },
      });
      res.status(431).json({
        success: false,
        error: "Request header size limit exceeded.",
      });
      return false;
    }
  }

  // 1C. Volumetric per-IP burst ceiling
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
      return false;
    }
  }

  return true;
}
