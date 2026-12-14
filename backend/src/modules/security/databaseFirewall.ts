import { logger } from "../../config/logger";
import { AuditLogService } from "./auditLog.service";

export class DatabaseFirewallError extends Error {
  public readonly statusCode: number;
  public readonly stage: 1 | 2 | 3 | 4 | 5;
  public readonly code: string;

  constructor(stage: 1 | 2 | 3 | 4 | 5, code: string, message: string, statusCode = 403) {
    super(message);
    this.name = "DatabaseFirewallError";
    this.stage = stage;
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface DatabaseConnectionPolicyResult {
  valid: boolean;
  host: string;
  port: number;
  tlsRequired: boolean;
  statementTimeoutMs: number;
  idleInTransactionTimeoutMs: number;
  maxPoolSize: number;
}

export interface DatabasePerimeterReport {
  totalPublicTables: number;
  rlsEnabledTables: number;
  tablesWithoutRls: string[];
  sensitiveTablesWithPublicGrants: string[];
  passed: boolean;
}

// Stage 3: Runtime SQL patterns strictly forbidden in application query paths
const STACKED_STATEMENT_PATTERN =
  /;\s*(select|insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|do|call|execute|with)\b/i;
const RUNTIME_DDL_PATTERN =
  /\b(drop\s+(table|schema|database|index|view|role|function)|truncate\s+table|alter\s+(role|user|system|database)|create\s+(or\s+replace\s+)?function\b|grant\s+all|revoke\s+all)\b/i;
const DANGEROUS_PG_FUNCTION_PATTERN =
  /\b(pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_sleep|lo_import|lo_export|dblink|dblink_exec|copy\s+.+\s+(from|to)\s+program)\b/i;
const UNGUARDED_DELETE_PATTERN = /^\s*delete\s+from\s+[a-z0-9_."]+(\s*;?\s*$)/i;
const UNGUARDED_UPDATE_PATTERN = /^\s*update\s+[a-z0-9_."]+\s+set\s+(?:(?!\bwhere\b).)+$/is;
const TAUTOLOGY_WHERE_PATTERN = /\bwhere\s+(1\s*=\s*1|true|'[^']*'\s*=\s*'[^']*')\s*(;|\s*$)/i;
const SAFE_SQL_IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

const SENSITIVE_DB_COLUMNS = new Set([
  "password_hash",
  "token_hash",
  "storage_path",
  "stored_filename",
  "encrypted_secret",
  "service_role_key",
]);

const SENSITIVE_PERIMETER_TABLES = [
  "user_sessions",
  "token_blacklist",
  "rate_limit_buckets",
  "audit_logs",
];

function stripSqlLiteralsAndComments(query: string): string {
  return query
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:''|[^'])*'/g, "''");
}

function isAllowedDbHost(host: string, allowlist: string[]): boolean {
  const normalized = host.toLowerCase();
  for (const pattern of allowlist) {
    const p = pattern.trim().toLowerCase();
    if (!p) continue;
    if (p.startsWith("*.")) {
      const suffix = p.slice(1); // e.g. ".supabase.co"
      if (normalized.endsWith(suffix) && normalized.length > suffix.length) return true;
    } else if (normalized === p) {
      return true;
    }
  }
  return false;
}

/**
 * DB Stage 1 — Connection, Transport & Timeout Policy Enforcement.
 * Validates DATABASE_URL protocol, TLS requirements, host allowlist, and bounded pool/timeout settings.
 */
export function validateDatabaseConnectionPolicy(
  rawUrl: string,
  options?: {
    isProduction?: boolean;
    allowedHostsEnv?: string;
    poolMaxEnv?: string;
    statementTimeoutEnv?: string;
    idleInTxTimeoutEnv?: string;
  },
): DatabaseConnectionPolicyResult {
  const isProd = options?.isProduction ?? process.env["NODE_ENV"] === "production";
  if (!rawUrl || !rawUrl.trim()) {
    throw new DatabaseFirewallError(
      1,
      "DB_STAGE1_MISSING_URL",
      "Database firewall blocked boot: DATABASE_URL is not configured",
      500,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new DatabaseFirewallError(
      1,
      "DB_STAGE1_MALFORMED_URL",
      "Database firewall rejected malformed DATABASE_URL",
      500,
    );
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new DatabaseFirewallError(
      1,
      "DB_STAGE1_INVALID_PROTOCOL",
      `Database firewall rejected unsupported protocol: ${parsed.protocol}`,
      500,
    );
  }

  const host = parsed.hostname.toLowerCase();
  const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();
  if (isProd && (sslMode === "disable" || sslMode === "allow")) {
    throw new DatabaseFirewallError(
      1,
      "DB_STAGE1_TLS_REQUIRED",
      `Database firewall blocked insecure sslmode="${sslMode}" in production`,
      500,
    );
  }

  const configuredHosts = (options?.allowedHostsEnv ?? process.env["DB_ALLOWED_HOSTS"] ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  const defaultHosts = ["*.supabase.co", "*.pooler.supabase.com", "127.0.0.1", "localhost", "::1"];
  const activeAllowlist = configuredHosts.length > 0 ? configuredHosts : defaultHosts;

  if (!isAllowedDbHost(host, activeAllowlist)) {
    throw new DatabaseFirewallError(
      1,
      "DB_STAGE1_UNAPPROVED_HOST",
      `Database firewall blocked connection to unapproved host: ${host}`,
      500,
    );
  }

  const parsedPool = Number.parseInt(options?.poolMaxEnv ?? process.env["DB_POOL_MAX"] ?? "10", 10);
  const maxPoolSize = Number.isFinite(parsedPool) ? Math.min(50, Math.max(2, parsedPool)) : 10;

  const parsedStmt = Number.parseInt(
    options?.statementTimeoutEnv ?? process.env["DB_STATEMENT_TIMEOUT_MS"] ?? "15000",
    10,
  );
  const statementTimeoutMs = Number.isFinite(parsedStmt)
    ? Math.min(120_000, Math.max(1_000, parsedStmt))
    : 15_000;

  const parsedIdleTx = Number.parseInt(
    options?.idleInTxTimeoutEnv ?? process.env["DB_IDLE_IN_TX_TIMEOUT_MS"] ?? "30000",
    10,
  );
  const idleInTransactionTimeoutMs = Number.isFinite(parsedIdleTx)
    ? Math.min(120_000, Math.max(5_000, parsedIdleTx))
    : 30_000;

  const port = parsed.port ? Number.parseInt(parsed.port, 10) : 5432;

  return {
    valid: true,
    host,
    port: Number.isFinite(port) ? port : 5432,
    tlsRequired: true,
    statementTimeoutMs,
    idleInTransactionTimeoutMs,
    maxPoolSize,
  };
}

/**
 * DB Stage 2 — Identity, RLS & Privilege Perimeter Audit (Strictly Read-Only).
 * Confirms 100% RLS coverage across public tables and zero anon/authenticated grants on sensitive tables.
 */
export async function verifyDatabasePerimeter(
  queryRunner: <T extends readonly object[]>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<T>,
): Promise<DatabasePerimeterReport> {
  const tableRows = await queryRunner<Array<{ tablename: string; rowsecurity: boolean }>>`
    SELECT tablename, rowsecurity
    FROM pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename ASC
  `;

  const grantRows = await queryRunner<Array<{ table_name: string; grantee: string }>>`
    SELECT DISTINCT table_name, grantee
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee IN ('anon', 'authenticated', 'PUBLIC')
      AND table_name = ANY(${SENSITIVE_PERIMETER_TABLES}::text[])
  `;

  const tablesWithoutRls = tableRows.filter((r) => !r.rowsecurity).map((r) => r.tablename);
  const sensitiveTablesWithPublicGrants = Array.from(
    new Set(grantRows.map((r) => `${r.table_name}:${r.grantee}`)),
  );

  const report: DatabasePerimeterReport = {
    totalPublicTables: tableRows.length,
    rlsEnabledTables: tableRows.filter((r) => r.rowsecurity).length,
    tablesWithoutRls,
    sensitiveTablesWithPublicGrants,
    passed: tablesWithoutRls.length === 0 && sensitiveTablesWithPublicGrants.length === 0,
  };

  if (!report.passed) {
    logger.warn("Database Firewall Stage 2 perimeter warning", {
      tablesWithoutRls: report.tablesWithoutRls,
      sensitiveTablesWithPublicGrants: report.sensitiveTablesWithPublicGrants,
    });
  }

  return report;
}

/**
 * DB Stage 3 — SQL Query & Statement Firewall.
 * Inspects runtime SQL text against stacked queries, destructive runtime DDL,
 * server-side OS/file escape functions, and unguarded broad DELETE/UPDATE statements.
 */
export function assertSafeRuntimeSql(queryText: string, context?: { actorId?: string }): void {
  const normalized = stripSqlLiteralsAndComments(queryText).trim();
  if (!normalized) {
    throw new DatabaseFirewallError(
      3,
      "DB_STAGE3_EMPTY_QUERY",
      "Empty SQL statement rejected",
      400,
    );
  }

  let violationCode: string | null = null;
  let violationReason = "";

  if (STACKED_STATEMENT_PATTERN.test(normalized)) {
    violationCode = "DB_STAGE3_STACKED_SQL";
    violationReason = "Stacked multi-statement SQL is blocked at runtime";
  } else if (RUNTIME_DDL_PATTERN.test(normalized)) {
    violationCode = "DB_STAGE3_RUNTIME_DDL";
    violationReason = "Destructive or privilege-altering DDL is blocked in application runtime";
  } else if (DANGEROUS_PG_FUNCTION_PATTERN.test(normalized)) {
    violationCode = "DB_STAGE3_DANGEROUS_FUNCTION";
    violationReason = "Restricted PostgreSQL administrative/OS function blocked";
  } else if (
    UNGUARDED_DELETE_PATTERN.test(normalized) ||
    UNGUARDED_UPDATE_PATTERN.test(normalized) ||
    TAUTOLOGY_WHERE_PATTERN.test(normalized)
  ) {
    violationCode = "DB_STAGE3_UNGUARDED_MUTATION";
    violationReason = "Broad DELETE/UPDATE without a restrictive WHERE clause is blocked";
  }

  if (violationCode) {
    void AuditLogService.record({
      action: `db.firewall.${violationCode.toLowerCase()}`,
      actorUserId: context?.actorId,
      resourceType: "database",
      outcome: "DENIED",
      metadata: { reason: violationReason },
    });
    throw new DatabaseFirewallError(3, violationCode, violationReason, 403);
  }
}

/**
 * DB Stage 3 — Safe SQL Identifier Allowlist Enforcement (for dynamic sort columns/tables).
 */
export function assertSafeSqlIdentifier(identifier: string, allowlist: readonly string[]): string {
  const cleaned = identifier.trim();
  if (!SAFE_SQL_IDENTIFIER.test(cleaned) || !allowlist.includes(cleaned)) {
    throw new DatabaseFirewallError(
      3,
      "DB_STAGE3_INVALID_IDENTIFIER",
      `Unapproved SQL identifier rejected: ${cleaned.slice(0, 40)}`,
      400,
    );
  }
  return cleaned;
}

/**
 * DB Stage 4 — Mandatory Multi-Tenant Scope & Resource Quota Guard.
 */
export function assertTenantScope(
  institutionId: string | null | undefined,
  context?: { actorId?: string; resource?: string },
): string {
  const trimmed = typeof institutionId === "string" ? institutionId.trim() : "";
  if (!trimmed || trimmed.length > 128) {
    void AuditLogService.record({
      action: "db.firewall.stage4.missing_tenant_scope",
      actorUserId: context?.actorId,
      resourceType: context?.resource || "database",
      outcome: "DENIED",
    });
    throw new DatabaseFirewallError(
      4,
      "DB_STAGE4_MISSING_TENANT_SCOPE",
      "Database firewall blocked query missing mandatory institution_id tenant scope",
      403,
    );
  }
  return trimmed;
}

export function enforceQueryRowQuota(requestedLimit: number, maxRows = 1000): number {
  const safeMax = Math.max(1, Math.min(5000, maxRows));
  if (!Number.isFinite(requestedLimit) || requestedLimit < 1) {
    return Math.min(50, safeMax);
  }
  return Math.min(Math.floor(requestedLimit), safeMax);
}

export function recordSlowQueryAnomaly(
  operation: string,
  durationMs: number,
  thresholdMs?: number,
): boolean {
  const limit =
    thresholdMs ??
    Math.max(250, Number.parseInt(process.env["DB_SLOW_QUERY_MS"] || "2000", 10) || 2000);
  if (durationMs >= limit) {
    logger.warn("Database Firewall Stage 4 slow query anomaly detected", {
      operation,
      durationMs: Math.round(durationMs * 10) / 10,
      thresholdMs: limit,
    });
    return true;
  }
  return false;
}

/**
 * DB Stage 5 — Database Egress Data Loss Prevention (DLP).
 * Strips sensitive internal database columns before serialization to API responses.
 */
export function redactSensitiveDbRow<T extends Record<string, unknown>>(
  row: T,
  extraBlockedColumns: readonly string[] = [],
): Partial<T> {
  const blocked = new Set([
    ...SENSITIVE_DB_COLUMNS,
    ...extraBlockedColumns.map((c) => c.toLowerCase()),
  ]);
  const sanitized: Record<string, unknown> = {};
  const stripped: string[] = [];

  for (const [key, value] of Object.entries(row)) {
    if (blocked.has(key.toLowerCase())) {
      stripped.push(key);
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date)) {
      sanitized[key] = redactSensitiveDbRow(value as Record<string, unknown>, extraBlockedColumns);
    } else {
      sanitized[key] = value;
    }
  }

  if (stripped.length > 0) {
    logger.warn("Database Firewall Stage 5 stripped sensitive DB columns before egress", {
      columns: stripped,
    });
  }

  return sanitized as Partial<T>;
}
