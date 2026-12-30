/**
 * Fast server-side Stale-While-Revalidate (SWR) in-memory cache with singleflight
 * coalescing, generation-based race protection, and instant write invalidation.
 *
 * Designed specifically for Neon Postgres deployments:
 * - Fresh hit (< ttlMs): returns in <0.1ms with zero DB round trips.
 * - Stale hit (ttlMs .. staleTtlMs): returns last known good value IMMEDIATELY (<0.1ms)
 *   while refreshing silently in the background — tab switches NEVER block or fail on
 *   momentary network blips!
 * - Coalesces concurrent cold reads for the same key into a single Postgres query.
 * - Generation tracking ensures an in-flight read started before a write can NEVER
 *   write stale data back into cache after invalidation.
 * - Automatically invalidated on EVERY write mutation (sync, page edit, settings, auth, alerts)
 *   so users never see stale data after saving or syncing.
 */

interface CacheEntry<T> {
  value: T;
  freshUntil: number;
  staleUntil: number;
}

interface CacheStore {
  entries: Map<string, CacheEntry<unknown>>;
  inflight: Map<string, Promise<unknown>>;
  generation: number;
  hits: number;
  misses: number;
}

declare global {
  var __pagetrackerServerCache: CacheStore | undefined;
}

function getStore(): CacheStore {
  if (!globalThis.__pagetrackerServerCache) {
    globalThis.__pagetrackerServerCache = {
      entries: new Map(),
      inflight: new Map(),
      generation: 1,
      hits: 0,
      misses: 0,
    };
  }
  return globalThis.__pagetrackerServerCache;
}

const MAX_CACHE_ENTRIES = 500;
const STALE_MULTIPLIER = 6; // Keep stale fallback in RAM for 6x TTL (e.g. 30 min)

function pruneIfNeeded(store: CacheStore, now: number) {
  if (store.entries.size <= MAX_CACHE_ENTRIES) return;
  for (const [k, entry] of store.entries) {
    if (entry.staleUntil <= now) {
      store.entries.delete(k);
    }
  }
  while (store.entries.size > MAX_CACHE_ENTRIES) {
    const firstKey = store.entries.keys().next().value;
    if (!firstKey) break;
    store.entries.delete(firstKey);
  }
}

function startLoad<T>(
  store: CacheStore,
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const pending = store.inflight.get(key);
  if (pending) {
    return pending as Promise<T>;
  }

  store.misses++;
  const startedGen = store.generation;
  const promise = loader()
    .then((value) => {
      if (store.generation === startedGen) {
        const finishedAt = Date.now();
        pruneIfNeeded(store, finishedAt);
        store.entries.set(key, {
          value,
          freshUntil: finishedAt + ttlMs,
          staleUntil: finishedAt + ttlMs * STALE_MULTIPLIER,
        });
      }
      return value;
    })
    .finally(() => {
      if (store.inflight.get(key) === promise) {
        store.inflight.delete(key);
      }
    });

  store.inflight.set(key, promise);
  return promise;
}

/**
 * Fetches from in-memory SWR cache if fresh; if stale-but-usable, returns immediately
 * and triggers silent background revalidation; if cold, coalesces concurrent reads
 * into a single Postgres query.
 */
export async function cachedQuery<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const store = getStore();
  const now = Date.now();
  const hit = store.entries.get(key);

  if (hit && hit.freshUntil > now) {
    store.hits++;
    return hit.value as T;
  }

  if (hit && hit.staleUntil > now) {
    store.hits++;
    // Return immediately (<0.1ms) and refresh silently in background
    void startLoad(store, key, ttlMs, loader).catch(() => undefined);
    return hit.value as T;
  }

  return startLoad(store, key, ttlMs, loader);
}

/**
 * Invalidates all cached entries matching any of the given key prefixes.
 * Bumps generation so racing in-flight reads cannot re-populate stale values.
 */
export function invalidateCachePrefixes(...prefixes: string[]): void {
  const store = getStore();
  store.generation++;
  for (const key of store.entries.keys()) {
    if (prefixes.some((p) => key.startsWith(p))) {
      store.entries.delete(key);
    }
  }
  for (const key of store.inflight.keys()) {
    if (prefixes.some((p) => key.startsWith(p))) {
      store.inflight.delete(key);
    }
  }
}

/** Clears the entire server read cache (e.g. after a full sync or bulk backfill). */
export function clearAllServerCache(): void {
  const store = getStore();
  store.generation++;
  store.entries.clear();
  store.inflight.clear();
}

export function getServerCacheStats(): {
  entries: number;
  hits: number;
  misses: number;
} {
  const store = getStore();
  return {
    entries: store.entries.size,
    hits: store.hits,
    misses: store.misses,
  };
}
