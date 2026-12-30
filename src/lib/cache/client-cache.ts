"use client";

/**
 * Lightweight browser-memory Stale-While-Revalidate (SWR) cache for instant tab switching.
 * - Stored on `globalThis` so Next.js Fast Refresh / module re-evaluations never drop cached tabs.
 * - Strictly client-only (`typeof window === "undefined"` always returns null) to prevent any SSR hydration mismatch.
 * - Deduplicates concurrent in-flight requests per URL (singleflight).
 * - Cleared automatically on sync, settings updates, account edits, alert changes, and logout.
 */

interface ClientCacheEntry {
  data: unknown;
  updatedAt: number;
}

interface ClientCacheStore {
  cache: Map<string, ClientCacheEntry>;
  inflight: Map<string, Promise<unknown>>;
  generation: number;
}

declare global {
  var __pagetrackerClientCache: ClientCacheStore | undefined;
}

function getClientStore(): ClientCacheStore | null {
  if (typeof window === "undefined") return null;
  if (!globalThis.__pagetrackerClientCache) {
    globalThis.__pagetrackerClientCache = {
      cache: new Map(),
      inflight: new Map(),
      generation: 1,
    };
  }
  return globalThis.__pagetrackerClientCache;
}

const MAX_CLIENT_ENTRIES = 120;

function pruneClientStore(store: ClientCacheStore) {
  while (store.cache.size > MAX_CLIENT_ENTRIES) {
    const oldestKey = store.cache.keys().next().value;
    if (!oldestKey) break;
    store.cache.delete(oldestKey);
  }
}

export function getCachedJson<T>(url: string, maxAgeMs = 300_000): T | null {
  const store = getClientStore();
  if (!store) return null;
  const hit = store.cache.get(url);
  if (!hit) return null;
  if (Date.now() - hit.updatedAt > maxAgeMs) return null;
  return hit.data as T;
}

export function setCachedJson<T>(url: string, data: T): void {
  const store = getClientStore();
  if (!store) return;
  store.cache.set(url, { data, updatedAt: Date.now() });
  pruneClientStore(store);
}

export async function fetchJsonCached<T>(
  url: string,
  options?: {
    force?: boolean;
    staleMs?: number;
    init?: RequestInit;
  }
): Promise<T> {
  const store = getClientStore();
  const force = Boolean(options?.force);
  const staleMs = url.startsWith("/api/sync-all")
    ? (options?.staleMs ?? 5_000)
    : Math.max(options?.staleMs ?? 120_000, 90_000);

  if (store && !force) {
    const fresh = getCachedJson<T>(url, staleMs);
    if (fresh !== null) return fresh;
  }

  if (store && !force) {
    const pending = store.inflight.get(url);
    if (pending) {
      return pending as Promise<T>;
    }
  }

  const startedGen = store ? store.generation : 0;
  const req = fetch(url, {
    cache: "no-store",
    ...(options?.init ?? {}),
  })
    .then(async (res) => {
      const text = await res.text();
      let json: unknown = {};
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          throw new Error(`Invalid response (${res.status})`);
        }
      }
      if (!res.ok) {
        const msg =
          json &&
          typeof json === "object" &&
          "error" in json &&
          typeof (json as { error?: unknown }).error === "string"
            ? (json as { error: string }).error
            : `Request failed (${res.status})`;
        throw new Error(msg);
      }
      if (store && store.generation === startedGen) {
        store.cache.set(url, { data: json, updatedAt: Date.now() });
        pruneClientStore(store);
      }
      return json as T;
    })
    .finally(() => {
      if (store && store.inflight.get(url) === req) {
        store.inflight.delete(url);
      }
    });

  if (store) {
    store.inflight.set(url, req);
  }
  return req;
}

/**
 * Invalidates cached API responses. Pass a prefix (e.g. "/api/alerts") or omit to clear all.
 */
export function invalidateClientCache(prefix?: string): void {
  const store = getClientStore();
  if (!store) return;
  store.generation++;
  if (!prefix) {
    store.cache.clear();
    store.inflight.clear();
    return;
  }
  for (const key of store.cache.keys()) {
    if (key.startsWith(prefix)) store.cache.delete(key);
  }
  for (const key of store.inflight.keys()) {
    if (key.startsWith(prefix)) store.inflight.delete(key);
  }
}
