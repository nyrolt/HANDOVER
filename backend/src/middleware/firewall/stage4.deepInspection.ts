import type { Request, Response } from "express";
import { AuditLogService } from "../../modules/security/auditLog.service";
import { recordFirewallStrike } from "./stage1.edgeFlood";
import { BINARY_UPLOAD_KEYS, inspectBodyWafString } from "./stage3.waf";

/**
 * STAGE 4 — DEEP REQUEST INSPECTION, SCANNER BLOCKING & STRUCTURAL ANOMALY GUARD
 *
 * Pre-Parse:
 * 1. Blocks automated vulnerability scanners & recon tools (sqlmap, nikto, nuclei, nmap, etc.).
 * 2. Blocks CRLF header/URI injection and embedded null bytes.
 *
 * Post-Parse:
 * 3. Blocks JavaScript prototype pollution keys (__proto__, constructor, prototype).
 * 4. Enforces JSON nesting depth (<= 12) and key/array width (<= 500) to prevent parser/CPU DoS.
 * 5. Invokes Stage 3 recursive JSON body WAF on non-binary string leaves.
 */

const BAD_BOT_PATTERN =
  /(sqlmap|nikto|acunetix|nessus|masscan|nmap|dirbuster|gobuster|wpscan|nuclei|zgrab|hydra|wfuzz|ffuf|havij)/i;
const CRLF_OR_NULL_PATTERN = /[\r\n\0]/;
const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_JSON_NESTING_DEPTH = 12;
const MAX_JSON_TOTAL_KEYS = 500;

export interface BodyInspectionState {
  keyCount: number;
  protoPollution: boolean;
  wafHit: boolean;
  anomalyHit: boolean;
}

export function inspectBodyStructureAndWaf(
  value: unknown,
  state: BodyInspectionState,
  depth = 0,
): void {
  if (state.protoPollution || state.wafHit || state.anomalyHit) return;

  if (depth > MAX_JSON_NESTING_DEPTH) {
    state.anomalyHit = true;
    return;
  }

  if (typeof value === "string") {
    if (inspectBodyWafString(value)) {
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
 * Executes Stage 4 Pre-Parse scanner & CRLF injection checks.
 * Returns `true` if clean, `false` if blocked.
 */
export function runStage4PreParseInspection(
  req: Request,
  res: Response,
  clientIp: string,
): boolean {
  const rawUrl = req.originalUrl || req.url || "";
  if (CRLF_OR_NULL_PATTERN.test(rawUrl)) {
    recordFirewallStrike(clientIp);
    void AuditLogService.record({
      action: "firewall.stage4.crlf_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path },
    });
    res
      .status(400)
      .json({ success: false, error: "Malformed request control characters rejected" });
    return false;
  }

  const ua = String(req.headers?.["user-agent"] || "");
  if (BAD_BOT_PATTERN.test(ua)) {
    recordFirewallStrike(clientIp);
    void AuditLogService.record({
      action: "firewall.phase4.bot_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { userAgent: ua.slice(0, 100) },
    });
    res.status(403).json({ success: false, error: "Automated scanner blocked" });
    return false;
  }

  return true;
}

/**
 * Executes Stage 4 + Stage 3 Post-Parse body inspection.
 * Returns `true` if clean, `false` if blocked.
 */
export function runStage4PostParseInspection(
  req: Request,
  res: Response,
  clientIp: string,
): boolean {
  if (!req.body || typeof req.body !== "object") {
    return true;
  }

  const state: BodyInspectionState = {
    keyCount: 0,
    protoPollution: false,
    wafHit: false,
    anomalyHit: false,
  };
  inspectBodyStructureAndWaf(req.body, state);

  if (state.protoPollution) {
    recordFirewallStrike(clientIp);
    void AuditLogService.record({
      action: "firewall.phase4.proto_pollution_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path },
    });
    res.status(400).json({ success: false, error: "Malformed payload rejected" });
    return false;
  }

  if (state.anomalyHit) {
    recordFirewallStrike(clientIp);
    void AuditLogService.record({
      action: "firewall.stage4.payload_anomaly_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path },
    });
    res.status(400).json({ success: false, error: "Payload complexity limit exceeded" });
    return false;
  }

  if (state.wafHit) {
    recordFirewallStrike(clientIp);
    void AuditLogService.record({
      action: "firewall.stage3.body_waf_blocked",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: clientIp,
      metadata: { path: req.path },
    });
    res.status(403).json({ success: false, error: "Request blocked by Web Application Firewall" });
    return false;
  }

  return true;
}
