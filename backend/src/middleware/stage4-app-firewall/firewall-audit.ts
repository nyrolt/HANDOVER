import type { Request } from "express";
import { logger } from "../../config/logger";
import { getRequestContext } from "../../config/requestContext";
import { AuditLogService } from "../../modules/security/auditLog.service";

export interface FirewallBlockEvent {
  stage: string;
  rule: string;
  method: string;
  path: string;
  ip: string;
  requestId?: string;
  statusCode?: number;
}

export function extractFirewallIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || "unknown";
  return raw.replace(/^::ffff:/, "");
}

/**
 * Non-blocking structured WAF/Firewall block logger.
 * Emits a structured `WAF_BLOCKED` warning log and records asynchronously to
 * `public.security_audit_logs` without leaking secrets or failing closed if DB logging fails.
 */
export function logFirewallBlock(event: FirewallBlockEvent): void {
  const requestId = event.requestId || getRequestContext()?.requestId || "unknown";
  const safePath = String(event.path || "/").slice(0, 200);
  const safeMethod = String(event.method || "GET")
    .toUpperCase()
    .slice(0, 16);

  const payload = {
    stage: event.stage,
    rule: event.rule,
    method: safeMethod,
    path: safePath,
    ip: event.ip || "unknown",
    requestId,
    ...(event.statusCode !== undefined ? { statusCode: event.statusCode } : {}),
  };

  try {
    logger.warn("WAF_BLOCKED", payload);
  } catch {
    // Never fail request handling because of logger errors
  }

  try {
    void AuditLogService.record({
      action: "WAF_BLOCKED",
      resourceType: "request",
      outcome: "DENIED",
      ipAddress: payload.ip,
      metadata: payload,
    }).catch(() => {
      // Non-blocking: swallow DB audit write errors so firewall stays fail-safe
    });
  } catch {
    // Non-blocking safeguard
  }
}
