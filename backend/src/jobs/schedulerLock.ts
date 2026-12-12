import { sql } from "../config/database";
import { logger } from "../config/logger";

export const SCHEDULER_LOCK_KEYS = {
  VERIFICATION_RECOVERY: 400101,
  MARKS_RECONCILIATION: 400102,
  TOKEN_BLACKLIST_PRUNE: 400103,
  RATE_LIMIT_PRUNE: 400104,
} as const;

/**
 * Coordinates periodic background tasks across multiple API replicas using
 * PostgreSQL transaction-scoped advisory locks (`pg_try_advisory_xact_lock`).
 * Transaction-scoped locks remain safely pinned to a dedicated backend connection
 * even behind PgBouncer transaction-mode poolers and auto-release on commit/rollback.
 */
export async function withAdvisoryLock(
  lockKey: number,
  taskName: string,
  fn: () => Promise<void>,
): Promise<boolean> {
  try {
    if (typeof sql.begin !== "function") {
      await fn();
      return true;
    }

    return await sql.begin(async (tx) => {
      const q = tx as unknown as typeof sql;
      const lockRows = await q<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(${lockKey}) AS locked
      `;
      if (!lockRows[0]?.locked) {
        return false;
      }

      await fn();
      return true;
    });
  } catch (err) {
    logger.warn(`Scheduled task "${taskName}" advisory-lock execution skipped/failed`, {
      taskName,
      lockKey,
      reason: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
