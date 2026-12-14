import crypto from "crypto";
import { sql } from "../../config/database";
import { assertCan } from "@handover/shared";
import { logger } from "../../config/logger";
import type { User } from "@handover/shared";

export interface AuditLogInput {
  institutionId?: string | null;
  actorUserId?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome?: "SUCCESS" | "DENIED" | "FAILURE";
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuditLogRecord {
  id: string;
  institutionId: string | null;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: "SUCCESS" | "DENIED" | "FAILURE";
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

const REDACTED_KEYS = new Set([
  "password",
  "token",
  "secret",
  "authorization",
  "cookie",
  "apikey",
  "hash",
  "creditcard",
  "sessiontoken",
  "csrftoken",
  "accesstoken",
  "refreshtoken",
]);

function sanitizeMetadata(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (
      REDACTED_KEYS.has(k.toLowerCase()) ||
      k.toLowerCase().includes("password") ||
      k.toLowerCase().includes("token")
    ) {
      continue;
    }
    clean[k] = v;
  }
  return clean;
}

const MAX_INFLIGHT_AUDIT_WRITES = 4;
let inFlightAuditWrites = 0;

export class AuditLogService {
  public static async record(input: AuditLogInput): Promise<void> {
    // Backpressure guard: prevent volumetric firewall/WAF floods from saturating the DB pool
    if (inFlightAuditWrites >= MAX_INFLIGHT_AUDIT_WRITES) {
      return;
    }
    inFlightAuditWrites += 1;
    try {
      const id = `aud_${crypto.randomUUID()}`;
      const outcome = input.outcome || "SUCCESS";
      const safeMeta = sanitizeMetadata(input.metadata);
      await sql`
        INSERT INTO public.security_audit_logs (
          id, institution_id, actor_user_id, actor_role, action,
          resource_type, resource_id, outcome, ip_address, metadata
        )
        VALUES (
          ${id},
          ${input.institutionId ?? null},
          ${input.actorUserId ?? null},
          ${input.actorRole ?? null},
          ${input.action},
          ${input.resourceType},
          ${input.resourceId ?? null},
          ${outcome},
          ${input.ipAddress ?? null},
          ${sql.json(safeMeta as unknown as Parameters<typeof sql.json>[0])}
        )
      `;
    } catch (err) {
      logger.warn("Security audit log write skipped", {
        action: input.action,
        reason: err instanceof Error ? err.message : String(err),
      });
    } finally {
      inFlightAuditWrites = Math.max(0, inFlightAuditWrites - 1);
    }
  }

  public static async listForInstitution(
    adminUser: User,
    opts: { limit?: number; offset?: number; action?: string } = {},
  ): Promise<AuditLogRecord[]> {
    assertCan(adminUser, "manage:faculty", "faculty", {
      institutionId: adminUser.institutionId,
    });

    const safeLimit = Math.min(Math.max(1, Math.trunc(opts.limit ?? 50)), 100);
    const safeOffset = Math.max(0, Math.trunc(opts.offset ?? 0));

    const rows = await sql<
      Array<{
        id: string;
        institution_id: string | null;
        actor_user_id: string | null;
        actor_role: string | null;
        action: string;
        resource_type: string;
        resource_id: string | null;
        outcome: "SUCCESS" | "DENIED" | "FAILURE";
        ip_address: string | null;
        metadata: Record<string, unknown> | null;
        created_at: string;
      }>
    >`
      SELECT
        id, institution_id, actor_user_id, actor_role, action,
        resource_type, resource_id, outcome, ip_address, metadata, created_at
      FROM public.security_audit_logs
      WHERE institution_id = ${adminUser.institutionId}
        ${opts.action ? sql`AND action = ${opts.action}` : sql``}
      ORDER BY created_at DESC
      LIMIT ${safeLimit}
      OFFSET ${safeOffset}
    `;

    return rows.map((r) => ({
      id: r.id,
      institutionId: r.institution_id,
      actorUserId: r.actor_user_id,
      actorRole: r.actor_role,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      outcome: r.outcome,
      ipAddress: r.ip_address,
      metadata:
        typeof r.metadata === "string"
          ? (JSON.parse(r.metadata) as Record<string, unknown>)
          : r.metadata || {},
      createdAt: r.created_at,
    }));
  }
}
