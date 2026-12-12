import type { SearchResponse } from '@kaori/contract';

export const DEFAULT_LRU_MAX_ENTRIES = 512;
export const DEFAULT_LRU_TTL_MS = 15 * 60 * 1000;
export const DEFAULT_MISS_LIMIT_PER_MIN = 60;
export const DEFAULT_MISS_WINDOW_MS = 60 * 1000;
export const DEFAULT_RATE_LIMIT_MAX_KEYS = 4096;

function setBounded<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

/** O(1) Map-based in-isolate LRU cache with per-entry TTL. */
export class LruCache<V> {
  private readonly map = new Map<string, { value: V; expiresAt: number }>();

  constructor(
    private readonly maxEntries = DEFAULT_LRU_MAX_ENTRIES,
    private readonly ttlMs = DEFAULT_LRU_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V): void {
    if (this.maxEntries <= 0 || this.ttlMs <= 0) return;
    setBounded(this.map, key, { value, expiresAt: this.now() + this.ttlMs }, this.maxEntries);
  }

  deleteIfSame(key: string, value: V): void {
    if (this.map.get(key)?.value === value) this.map.delete(key);
  }
}

/** Bounded per-IP miss-only sliding window rate limiter (ephemeral memory only, never logged). */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly limit = DEFAULT_MISS_LIMIT_PER_MIN,
    private readonly windowMs = DEFAULT_MISS_WINDOW_MS,
    private readonly maxKeys = DEFAULT_RATE_LIMIT_MAX_KEYS,
    private readonly now: () => number = Date.now,
  ) {}

  consume(key: string): boolean {
    if (this.limit <= 0) return false;
    const current = this.now();
    const cutoff = current - this.windowMs;
    const active = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (active.length >= this.limit) {
      setBounded(this.buckets, key, active, this.maxKeys);
      return false;
    }
    active.push(current);
    setBounded(this.buckets, key, active, this.maxKeys);
    return true;
  }
}

export const buildEdgeCacheRequest = (
  requestUrl: string,
  bundleVersion: string,
  lang: string,
  limit: number,
  q: string,
): Request =>
  new Request(
    new URL(`/_cache/v1/search?${new URLSearchParams({ v: bundleVersion, lang, limit: String(limit), q })}`, requestUrl),
  );

export const getClientIp = (headers: Headers): string =>
  headers.get('cf-connecting-ip')?.trim() ||
  headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
  headers.get('x-real-ip')?.trim() ||
  'unknown';

interface EdgeCacheLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

function getEdgeCache(): EdgeCacheLike | null {
  try {
    const def = (globalThis as { caches?: { default?: EdgeCacheLike } }).caches?.default;
    return def && typeof def.match === 'function' && typeof def.put === 'function' ? def : null;
  } catch {
    return null;
  }
}

/** Fail-open wrappers around Cloudflare `caches.default` (no-op in Vitest / `*.workers.dev`). */
export async function matchEdgeCache(cacheReq: Request): Promise<SearchResponse | null> {
  const cache = getEdgeCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(cacheReq);
    if (!hit?.ok) return null;
    const data = (await hit.json()) as Partial<SearchResponse> | null;
    return data &&
      typeof data.query === 'string' &&
      typeof data.mode === 'string' &&
      typeof data.bundle_version === 'string' &&
      Array.isArray(data.results)
      ? (data as SearchResponse)
      : null;
  } catch {
    return null;
  }
}

export async function putEdgeCache(
  cacheReq: Request,
  payload: SearchResponse,
  maxAgeSec: number,
): Promise<void> {
  const cache = getEdgeCache();
  if (!cache) return;
  try {
    await cache.put(
      cacheReq,
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${Math.max(1, Math.trunc(maxAgeSec))}`,
        },
      }),
    );
  } catch {
    // Fail-open on edge cache write errors.
  }
}
