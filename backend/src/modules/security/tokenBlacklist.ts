import crypto from "crypto";
import { sql } from "../../config/database";
import { logger } from "../../config/logger";

const localBlacklistCache = new Map<string, number>();

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

/**
 * Persistent Token Blacklist (backed by public.token_blacklist with TTL matching
 * remaining token lifespan, plus a fast in-memory cache).
 */
export class TokenBlacklistService {
  private static pruneTimer: ReturnType<typeof setInterval> | null = null;

  public static async pruneExpiredTokens(): Promise<number> {
    const now = Date.now();
    for (const [hash, exp] of localBlacklistCache.entries()) {
      if (exp <= now) {
        localBlacklistCache.delete(hash);
      }
    }

    try {
      const deleted = await sql<Array<{ token_hash: string }>>`
        DELETE FROM public.token_blacklist
        WHERE expires_at <= NOW()
        RETURNING token_hash
      `;
      return deleted.length;
    } catch (err) {
      logger.warn("TokenBlacklistService prune skipped", {
        reason: err instanceof Error ? err.message : String(err),
      });
      return 0;
    }
  }

  public static startScheduledPruning(intervalMs = 15 * 60 * 1000): void {
    this.stopScheduledPruning();
    const safeInterval = Math.max(60_000, intervalMs);
    this.pruneTimer = setInterval(() => {
      void this.pruneExpiredTokens();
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

  public static async revokeToken(
    rawToken: string,
    opts: { userId?: string; reason?: string; ttlSeconds?: number } = {},
  ): Promise<void> {
    if (!rawToken || rawToken.trim().length === 0) return;
    const tokenHash = hashToken(rawToken);
    const ttlSeconds = Math.max(60, Math.trunc(opts.ttlSeconds ?? 7 * 24 * 60 * 60));
    const expiresAtMs = Date.now() + ttlSeconds * 1000;
    localBlacklistCache.set(tokenHash, expiresAtMs);

    try {
      await sql`
        INSERT INTO public.token_blacklist (token_hash, user_id, reason, expires_at)
        VALUES (
          ${tokenHash},
          ${opts.userId ?? null},
          ${opts.reason ?? "logout"},
          NOW() + (${ttlSeconds} * INTERVAL '1 second')
        )
        ON CONFLICT (token_hash) DO UPDATE SET
          reason = EXCLUDED.reason,
          expires_at = GREATEST(public.token_blacklist.expires_at, EXCLUDED.expires_at)
      `;
    } catch (err) {
      logger.warn("TokenBlacklistService DB write fallback", {
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  public static async isTokenBlacklisted(rawToken: string): Promise<boolean> {
    if (!rawToken || rawToken.trim().length === 0) return false;
    const tokenHash = hashToken(rawToken);
    const cachedExpiry = localBlacklistCache.get(tokenHash);
    if (cachedExpiry !== undefined) {
      if (cachedExpiry > Date.now()) return true;
      localBlacklistCache.delete(tokenHash);
    }

    try {
      const rows = await sql<Array<{ token_hash: string }>>`
        SELECT token_hash
        FROM public.token_blacklist
        WHERE token_hash = ${tokenHash}
          AND expires_at > NOW()
        LIMIT 1
      `;
      if (rows.length > 0) {
        localBlacklistCache.set(tokenHash, Date.now() + 5 * 60 * 1000);
        return true;
      }
    } catch {
      // Fail-open to DB session verification if blacklist table is transiently unavailable
    }
    return false;
  }
}
