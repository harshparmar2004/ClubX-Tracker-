"use client";

/**
 * Lightweight browser-memory Stale-While-Revalidate (SWR) cache for instant tab switching.
 * - Keeps API responses in memory during the current browser session (never written to disk).
 * - When switching sidebar tabs (Overview -> Daily Tracker -> Weekly -> Monthly -> History -> Reels),
 *   components render cached data immediately (0ms, zero skeleton flicker) and revalidate silently.
 * - Cleared automatically on sync, settings updates, account edits, alert changes, and logout.
 */

interface ClientCacheEntry {
  data: unknown;
  updatedAt: number;
}

const cache = new Map<string, ClientCacheEntry>();
const inflight = new Map<string, Promise<unknown>>();
let clientGeneration = 1;

export function getCachedJson<T>(url: string, maxAgeMs = 120_000): T | null {
  const hit = cache.get(url);
  if (!hit) return null;
  if (Date.now() - hit.updatedAt > maxAgeMs) return null;
  return hit.data as T;
}

export function setCachedJson<T>(url: string, data: T): void {
  cache.set(url, { data, updatedAt: Date.now() });
}

export async function fetchJsonCached<T>(
  url: string,
  options?: {
    force?: boolean;
    staleMs?: number;
    init?: RequestInit;
  }
): Promise<T> {
  const force = Boolean(options?.force);
  const staleMs = options?.staleMs ?? 15_000;

  if (!force) {
    const fresh = getCachedJson<T>(url, staleMs);
    if (fresh !== null) return fresh;
  }

  const pending = inflight.get(url);
  if (pending && !force) {
    return pending as Promise<T>;
  }

  const startedGen = clientGeneration;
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
      if (clientGeneration === startedGen) {
        cache.set(url, { data: json, updatedAt: Date.now() });
      }
      return json as T;
    })
    .finally(() => {
      if (inflight.get(url) === req) {
        inflight.delete(url);
      }
    });

  inflight.set(url, req);
  return req;
}

/**
 * Invalidates cached API responses. Pass a prefix (e.g. "/api/alerts") or omit to clear all.
 */
export function invalidateClientCache(prefix?: string): void {
  clientGeneration++;
  if (!prefix) {
    cache.clear();
    inflight.clear();
    return;
  }
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
  for (const key of inflight.keys()) {
    if (key.startsWith(prefix)) inflight.delete(key);
  }
}
