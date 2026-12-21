import { sql } from "../../config/database";
import { RateLimiter } from "./rateLimiter";
import { logger } from "../../config/logger";
import { SCHEDULER_LOCK_KEYS, withAdvisoryLock } from "../../jobs/schedulerLock";

export interface PersistentRateLimitResult {
  allowed: boolean;
  remaining: number;
  resetSeconds: number;
}

/**
 * Shared Postgres-backed sliding/fixed window rate limiter that works across
 * multiple API server instances and survives process restarts, with automatic
 * in-memory fallback if Postgres is transiently unreachable.
 */
export class PersistentRateLimiter {
  private static pruneTimer: ReturnType<typeof setInterval> | null = null;

  public static async pruneExpiredBuckets(): Promise<number> {
    try {
      const deletedBuckets = await sql<Array<{ bucket_key: string }>>`
        DELETE FROM public.rate_limit_buckets
        WHERE expires_at <= NOW()
        RETURNING bucket_key
      `;
      // Also clean up sessions expired/revoked more than 30 days ago
      await sql`
        DELETE FROM public.user_sessions
        WHERE expires_at < NOW() - INTERVAL '30 days'
           OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '30 days')
      `;
      return deletedBuckets.length;
    } catch (err) {
      logger.warn("PersistentRateLimiter prune skipped", {
        reason: err instanceof Error ? err.message : String(err),
      });
      return 0;
    }
  }

  public static startScheduledPruning(intervalMs = 30 * 60 * 1000): void {
    this.stopScheduledPruning();
    const safeInterval = Math.max(60_000, intervalMs);
    this.pruneTimer = setInterval(() => {
      void withAdvisoryLock(SCHEDULER_LOCK_KEYS.RATE_LIMIT_PRUNE, "ratelimit.prune", async () => {
        await this.pruneExpiredBuckets();
      });
    }, safeInterval);
    if (typeof this.pruneTimer.unref === "function") {
      this.pruneTimer.unref();
    }
  }

  public static stopScheduledPruning(): void {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
  }

  private readonly maxHits: number;
  private readonly windowSeconds: number;
  private readonly fallback: RateLimiter;

  constructor(maxHits: number, windowSeconds: number) {
    this.maxHits = maxHits;
    this.windowSeconds = windowSeconds;
    this.fallback = new RateLimiter(maxHits, windowSeconds);
  }

  /**
   * Batched read-only lockout check across multiple buckets in a single SQL query.
   */
  public static async peekMany(
    checks: Array<{ key: string; limiter: PersistentRateLimiter }>,
  ): Promise<PersistentRateLimitResult[]> {
    if (checks.length === 0) return [];
    const keys = checks.map((c) => c.key);
    try {
      const rows = await sql<Array<{ bucket_key: string; hit_count: number; expires_at: string }>>`
        SELECT bucket_key, hit_count, expires_at
        FROM public.rate_limit_buckets
        WHERE bucket_key = ANY(${keys})
          AND expires_at > NOW()
      `;
      const byKey = new Map(rows.map((r) => [r.bucket_key, r]));
      const now = Date.now();
      return checks.map(({ key, limiter }) => {
        const row = byKey.get(key);
        if (!row) {
          return {
            allowed: true,
            remaining: limiter.maxHits,
            resetSeconds: limiter.windowSeconds,
          };
        }
        const hits = Number(row.hit_count);
        const resetMs = Math.max(0, new Date(row.expires_at).getTime() - now);
        return {
          allowed: hits < limiter.maxHits,
          remaining: Math.max(0, limiter.maxHits - hits),
          resetSeconds: Math.max(1, Math.ceil(resetMs / 1000)),
        };
      });
    } catch {
      return checks.map(({ limiter }) => ({
        allowed: true,
        remaining: limiter.maxHits,
        resetSeconds: limiter.windowSeconds,
      }));
    }
  }

  /**
   * Read-only check to test if a bucket is already locked out without incrementing hits.
   */
  public async peek(key: string): Promise<PersistentRateLimitResult> {
    try {
      const rows = await sql<Array<{ hit_count: number; expires_at: string }>>`
        SELECT hit_count, expires_at
        FROM public.rate_limit_buckets
        WHERE bucket_key = ${key}
          AND expires_at > NOW()
        LIMIT 1
      `;
      const row = rows[0];
      if (!row) {
        return { allowed: true, remaining: this.maxHits, resetSeconds: this.windowSeconds };
      }
      const hits = Number(row.hit_count);
      const resetMs = Math.max(0, new Date(row.expires_at).getTime() - Date.now());
      return {
        allowed: hits < this.maxHits,
        remaining: Math.max(0, this.maxHits - hits),
        resetSeconds: Math.max(1, Math.ceil(resetMs / 1000)),
      };
    } catch {
      return { allowed: true, remaining: this.maxHits, resetSeconds: this.windowSeconds };
    }
  }

  public async check(key: string): Promise<PersistentRateLimitResult> {
    try {
      const rows = await sql<Array<{ hit_count: number; expires_at: string }>>`
        INSERT INTO public.rate_limit_buckets (bucket_key, hit_count, window_started_at, expires_at)
        VALUES (
          ${key},
          1,
          NOW(),
          NOW() + (${this.windowSeconds} * INTERVAL '1 second')
        )
        ON CONFLICT (bucket_key) DO UPDATE SET
          hit_count = CASE
            WHEN public.rate_limit_buckets.expires_at <= NOW() THEN 1
            ELSE public.rate_limit_buckets.hit_count + 1
          END,
          window_started_at = CASE
            WHEN public.rate_limit_buckets.expires_at <= NOW() THEN NOW()
            ELSE public.rate_limit_buckets.window_started_at
          END,
          expires_at = CASE
            WHEN public.rate_limit_buckets.expires_at <= NOW()
              THEN NOW() + (${this.windowSeconds} * INTERVAL '1 second')
            ELSE public.rate_limit_buckets.expires_at
          END
        RETURNING hit_count, expires_at
      `;

      const row = rows[0];
      if (!row) {
        return this.fallback.check(key);
      }
      const hits = Number(row.hit_count);
      const resetMs = Math.max(0, new Date(row.expires_at).getTime() - Date.now());
      return {
        allowed: hits <= this.maxHits,
        remaining: Math.max(0, this.maxHits - hits),
        resetSeconds: Math.max(1, Math.ceil(resetMs / 1000)),
      };
    } catch (err) {
      logger.warn("PersistentRateLimiter DB fallback triggered", {
        reason: err instanceof Error ? err.message : String(err),
      });
      return this.fallback.check(key);
    }
  }

  public async reset(key: string): Promise<void> {
    this.fallback.reset(key);
    try {
      await sql`DELETE FROM public.rate_limit_buckets WHERE bucket_key = ${key}`;
    } catch {
      // Ignore cleanup errors
    }
  }
}
