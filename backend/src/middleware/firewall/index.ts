import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import { serverConfig } from "../../config/env";
import { runStage1EdgeFlood } from "./stage1.edgeFlood";
import { getClientIp, runStage2NetworkIp } from "./stage2.networkIp";
import { runStage3PreParseWaf } from "./stage3.waf";
import { runStage4PreParseInspection, runStage4PostParseInspection } from "./stage4.deepInspection";
import { attachStage5ResponseDlp } from "./stage5.egressDlp";

/**
 * HARD 5-STAGE SERVER FIREWALL ORCHESTRATOR
 *
 * Connects all five dedicated defense-in-depth stage modules into two Express middlewares:
 * - `preParseFirewall`  (mounted BEFORE JSON/urlencoded parsers):
 *     Security Headers (per-request CSP nonce) -> Stage 1 -> Stage 2 -> Stage 3 (URL) -> Stage 4 (Bot/CRLF)
 * - `postParseFirewall` (mounted AFTER JSON/urlencoded parsers):
 *     Stage 4 (Proto Pollution + JSON Depth/Keys) + Stage 3 (Body WAF) -> Stage 5 (Response DLP)
 *
 * Outbound SSRF egress protection (`assertAllowedEgressUrl`) from Stage 5 is also exported
 * for integrations (`pythonForensics.service.ts`, `fileStorage.service.ts`).
 */

export {
  checkEdgeBurstLimit,
  resetEdgeBurstCounters,
  recordFirewallStrike,
  isTemporarilyBanned,
  resetFirewallStrikes,
  runStage1EdgeFlood,
} from "./stage1.edgeFlood";
export { getClientIp, matchesIpOrCidr, runStage2NetworkIp } from "./stage2.networkIp";
export {
  BINARY_UPLOAD_KEYS,
  safeDecodeUri,
  inspectUrlWaf,
  inspectBodyWafString,
  runStage3PreParseWaf,
} from "./stage3.waf";
export {
  inspectBodyStructureAndWaf,
  runStage4PreParseInspection,
  runStage4PostParseInspection,
} from "./stage4.deepInspection";
export {
  assertAllowedEgressUrl,
  sanitizeEgressPayload,
  attachStage5ResponseDlp,
} from "./stage5.egressDlp";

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
 * Stages 1–4 (Pre-Parse): Runs BEFORE body parsers so floods, strike-banned IPs,
 * blocked IPs/CIDRs, smuggled/forbidden HTTP methods, double-encoded WAF URLs,
 * CRLF injections, and vulnerability scanners never consume JSON parser memory.
 */
export function preParseFirewall(req: Request, res: Response, next: NextFunction): void {
  const clientIp = getClientIp(req);
  applyResponseSecurityHeaders(res);

  if (!runStage1EdgeFlood(req, res, clientIp)) return;
  if (!runStage2NetworkIp(req, res, clientIp)) return;
  if (!runStage3PreParseWaf(req, res, clientIp)) return;
  if (!runStage4PreParseInspection(req, res, clientIp)) return;

  next();
}

/**
 * Stages 3–5 (Post-Parse): Runs AFTER JSON/urlencoded parsers to block prototype pollution,
 * JSON structural DoS, body WAF attacks, and attach Stage 5 outbound response DLP.
 */
export function postParseFirewall(req: Request, res: Response, next: NextFunction): void {
  const clientIp = getClientIp(req);

  if (!runStage4PostParseInspection(req, res, clientIp)) return;
  attachStage5ResponseDlp(res);

  next();
}

/**
 * Combined 5-Stage Hard Server Firewall (chains preParseFirewall -> postParseFirewall).
 */
export function fivePhaseFirewall(req: Request, res: Response, next: NextFunction): void {
  preParseFirewall(req, res, () => {
    postParseFirewall(req, res, next);
  });
}
