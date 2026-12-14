import type { Request, Response } from "express";
import { AuditLogService } from "../../modules/security/auditLog.service";
import { recordFirewallStrike } from "./stage1.edgeFlood";

/**
 * STAGE 3 — HARDENED WEB APPLICATION FIREWALL (OWASP TOP 10 + MULTI-PASS DECODING)
 *
 * Defends against:
 * 1. Path traversal & null-byte injection (including double/triple percent-encoded %252e%252e%252f).
 * 2. SQL injection (UNION SELECT, stacked DROP/TRUNCATE/ALTER, boolean tautologies, time-based SLEEP/WAITFOR).
 * 3. Cross-Site Scripting (XSS: <script>, javascript:, inline event handlers, <iframe/<svg onload).
 * 4. Template / JNDI / OS command injection (${jndi:ldap://}, ; cat /etc/passwd, /etc/shadow, win.ini).
 *
 * Explicitly exempts base64 binary upload keys (`BINARY_UPLOAD_KEYS`) from body string inspection
 * to avoid false positives on valid PDF/DOCX/image payloads.
 */

export const BINARY_UPLOAD_KEYS = new Set([
  "fileBase64",
  "imageBase64",
  "contentBase64",
  "fileData",
]);

const WAF_URI_PATTERN =
  /(\.\.[/\\]|%2e%2e%2f|%2e%2e%5c|<script\b|%3cscript|\0|%00|union\s+(all\s+)?select\b|;\s*(drop|truncate|alter)\s+table\b|\$\{jndi:|\/etc\/passwd|\/etc\/shadow|windows\/win\.ini)/i;

const WAF_BODY_PATTERN =
  /(<script\b[^>]*>|<iframe\b[^>]*>|<svg\b[^>]*\bon\w+\s*=|javascript:\s*[^\s]|\0|union\s+(all\s+)?select\b|;\s*(drop|truncate|alter)\s+table\b|'\s+or\s+'1'\s*=\s*'1|\b(?:pg_sleep|sleep|benchmark)\s*\(\s*\d+|\bwaitfor\s+delay\b|\$\{jndi:(?:ldap|rmi|dns|iiop):)/i;

/**
 * Safely decodes nested percent-encoding up to `maxPasses` rounds so attackers
 * cannot evade WAF signatures with double/triple encoding (e.g. %252e%252e%252f).
 */
export function safeDecodeUri(raw: string, maxPasses = 3): string {
  let current = raw;
  for (let i = 0; i < maxPasses; i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      // Partial/malformed encoding: try decoding valid %XX sequences safely
      const next = current.replace(/%([0-9a-fA-F]{2})/g, (_m, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
      if (next === current) break;
      current = next;
    }
  }
  return current;
}

export function inspectUrlWaf(rawUrl: string): boolean {
  if (!rawUrl) return false;
  if (WAF_URI_PATTERN.test(rawUrl)) return true;
  const decoded = safeDecodeUri(rawUrl, 3);
  return WAF_URI_PATTERN.test(decoded);
}

export function inspectBodyWafString(value: string): boolean {
  if (!value || value.length > 16_384) return false;
  return WAF_BODY_PATTERN.test(value);
}

/**
 * Executes Stage 3 Pre-Parse URL/Query/Header WAF checks.
 * Returns `true` if clean, `false` if blocked (403 + strike + audit).
 */
export function runStage3PreParseWaf(req: Request, res: Response, clientIp: string): boolean {
  const rawUrl = req.originalUrl || req.url || "";
  const referer = typeof req.headers?.["referer"] === "string" ? req.headers["referer"] : "";

  if (
    inspectUrlWaf(rawUrl) ||
    (referer && /\$\{jndi:|<script\b/i.test(safeDecodeUri(referer, 2)))
  ) {
    recordFirewallStrike(clientIp);
    void AuditLogService.record({
      action: "firewall.phase3.waf_blocked",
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
