/**
 * Fast server-side in-memory TTL cache with singleflight (in-flight promise coalescing),
 * generation-based race protection, and namespace-based instant write invalidation.
 *
 * Designed specifically for Neon Postgres deployments (e.g. Render Web Service -> Neon):
 * - Eliminates repetitive cross-region round trips when switching dashboard tabs.
 * - Coalesces concurrent cold reads for the same key into a single Postgres query.
 * - Generation tracking ensures an in-flight read started before a write can NEVER
 *   write stale data back into cache after invalidation.
 * - Automatically invalidated on EVERY write mutation (sync, page edit, settings, auth, alerts)
 *   so users never see stale data after saving or syncing.
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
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

function pruneIfNeeded(store: CacheStore, now: number) {
  if (store.entries.size <= MAX_CACHE_ENTRIES) return;
  for (const [k, entry] of store.entries) {
    if (entry.expiresAt <= now) {
      store.entries.delete(k);
    }
  }
  while (store.entries.size > MAX_CACHE_ENTRIES) {
    const firstKey = store.entries.keys().next().value;
    if (!firstKey) break;
    store.entries.delete(firstKey);
  }
}

/**
 * Fetches from in-memory cache if fresh; otherwise runs `loader` once
 * (coalescing concurrent calls for the same key) and stores the result for `ttlMs`.
 */
export async function cachedQuery<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const store = getStore();
  const now = Date.now();
  const hit = store.entries.get(key);
  if (hit && hit.expiresAt > now) {
    store.hits++;
    return hit.value as T;
  }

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
        store.entries.set(key, { value, expiresAt: finishedAt + ttlMs });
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
