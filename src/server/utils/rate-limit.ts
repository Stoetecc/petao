import type { Context } from 'hono';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

export function getClientIpKey(c: Context): string {
  const xff = c.req.header('x-forwarded-for');
  if (xff) {
    const parts = xff
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return last.slice(0, 64);
  }
  const realIp = c.req.header('x-real-ip')?.trim();
  if (realIp) return realIp.slice(0, 64);
  return 'local';
}

export interface InMemoryRateLimiter {
  check: (key: string, nowMs?: number) => RateLimitResult;
  consume: (key: string, nowMs?: number) => RateLimitResult;
  reset: (key: string) => void;
}

/**
 * Limitador de tasa en memoria con poda automática para proteger webhooks y API externa.
 */
export function createInMemoryRateLimiter(opts: {
  windowMs: number;
  maxRequests: number;
  maxEntries?: number;
}): InMemoryRateLimiter {
  const { windowMs, maxRequests, maxEntries = 1000 } = opts;
  const buckets = new Map<string, RateLimitBucket>();

  const prune = (nowMs: number) => {
    if (buckets.size < maxEntries) return;
    for (const [k, b] of buckets) {
      if (nowMs >= b.resetAt) buckets.delete(k);
    }
    if (buckets.size >= maxEntries) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) buckets.delete(oldestKey);
    }
  };

  return {
    check(key: string, nowMs = Date.now()): RateLimitResult {
      const b = buckets.get(key);
      if (!b || nowMs >= b.resetAt) {
        return { allowed: true, retryAfterSec: 0, remaining: maxRequests };
      }
      const allowed = b.count < maxRequests;
      return {
        allowed,
        retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil((b.resetAt - nowMs) / 1000)),
        remaining: Math.max(0, maxRequests - b.count),
      };
    },
    consume(key: string, nowMs = Date.now()): RateLimitResult {
      prune(nowMs);
      let b = buckets.get(key);
      if (!b || nowMs >= b.resetAt) {
        b = { count: 0, resetAt: nowMs + windowMs };
        buckets.set(key, b);
      }
      if (b.count >= maxRequests) {
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((b.resetAt - nowMs) / 1000)),
          remaining: 0,
        };
      }
      b.count += 1;
      return {
        allowed: true,
        retryAfterSec: 0,
        remaining: Math.max(0, maxRequests - b.count),
      };
    },
    reset(key: string): void {
      buckets.delete(key);
    },
  };
}
