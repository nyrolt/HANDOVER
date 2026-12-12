export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetSeconds: number;
}

interface RateLimitBucket {
  tokens: number;
  lastRefill: number;
}

export class RateLimiter {
  private buckets: Map<string, RateLimitBucket> = new Map();
  private maxTokens: number;
  private refillIntervalMs: number;
  private maxBuckets: number;

  constructor(maxRequests: number, windowSeconds: number, maxBuckets = 10_000) {
    this.maxTokens = maxRequests;
    this.refillIntervalMs = windowSeconds * 1000;
    this.maxBuckets = Math.max(1, maxBuckets);
  }

  public get size(): number {
    return this.buckets.size;
  }

  private evictIfNeeded(now: number): void {
    if (this.buckets.size < this.maxBuckets) return;

    // First pass: remove expired buckets
    for (const [k, b] of this.buckets.entries()) {
      if (now - b.lastRefill > this.refillIntervalMs) {
        this.buckets.delete(k);
      }
    }

    // Second pass: if still at capacity, evict oldest entries (Map preserves insertion order)
    while (this.buckets.size >= this.maxBuckets) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }
  }

  public check(key: string): RateLimitResult {
    const now = Date.now();
    let bucket = this.buckets.get(key);

    if (!bucket) {
      this.evictIfNeeded(now);
      bucket = {
        tokens: this.maxTokens - 1,
        lastRefill: now,
      };
      this.buckets.set(key, bucket);
      return {
        allowed: true,
        remaining: bucket.tokens,
        resetSeconds: Math.ceil(this.refillIntervalMs / 1000),
      };
    }

    // Refill tokens based on elapsed time
    const elapsed = now - bucket.lastRefill;
    if (elapsed > this.refillIntervalMs) {
      bucket.tokens = this.maxTokens;
      bucket.lastRefill = now;
    }

    if (bucket.tokens > 0) {
      bucket.tokens -= 1;
      return {
        allowed: true,
        remaining: bucket.tokens,
        resetSeconds: Math.ceil((this.refillIntervalMs - (now - bucket.lastRefill)) / 1000),
      };
    }

    return {
      allowed: false,
      remaining: 0,
      resetSeconds: Math.ceil((this.refillIntervalMs - (now - bucket.lastRefill)) / 1000),
    };
  }

  public reset(key: string): void {
    this.buckets.delete(key);
  }
}

// Pre-configured rate limiters for critical endpoints:
export const authRateLimiter = new RateLimiter(5, 15 * 60); // 5 attempts per 15 minutes
export const exportRateLimiter = new RateLimiter(10, 60); // 10 exports per minute
export const generalApiLimiter = new RateLimiter(120, 60); // 120 requests per minute
