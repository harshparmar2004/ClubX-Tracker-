/**
 * Lightweight sliding-window rate limiter & IP extraction for Render / reverse proxies.
 * Protects login, token verification, and secret-reveal endpoints from brute-force abuse.
 */

interface Bucket {
  timestamps: number[];
}

declare global {
  var __pagetrackerRateLimitStore: Map<string, Bucket> | undefined;
}

function getStore(): Map<string, Bucket> {
  if (!globalThis.__pagetrackerRateLimitStore) {
    globalThis.__pagetrackerRateLimitStore = new Map();
  }
  return globalThis.__pagetrackerRateLimitStore;
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp =
    request.headers.get("x-real-ip") ||
    request.headers.get("cf-connecting-ip") ||
    "";
  return realIp.trim().slice(0, 64) || "unknown";
}

export function checkRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
}): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const store = getStore();
  const now = Date.now();
  const cutoff = now - params.windowMs;

  // Periodic lightweight cleanup to keep memory bounded
  if (store.size > 1500) {
    for (const [k, b] of store.entries()) {
      if (b.timestamps.length === 0 || b.timestamps[b.timestamps.length - 1] < cutoff) {
        store.delete(k);
      }
    }
  }

  const bucket = store.get(params.key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= params.limit) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + params.windowMs - now) / 1000)
    );
    store.set(params.key, bucket);
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  bucket.timestamps.push(now);
  store.set(params.key, bucket);
  return {
    allowed: true,
    remaining: Math.max(0, params.limit - bucket.timestamps.length),
    retryAfterSeconds: 0,
  };
}
