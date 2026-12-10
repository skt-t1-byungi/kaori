import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SearchMode } from '@kaori/contract';
import { normalizeQuery, scrubTelemetryQuery } from '@kaori/contract/text';

export const DEFAULT_API_URL = 'https://kaori.spanby.workers.dev';
export const DEFAULT_INBOX_PATH = '~/github/kaori/data/factory/inbox.jsonl';
export const DEBOUNCE_MS = 250;
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const SEARCH_LIMIT = 16;

export interface KaomojiItem {
  id: string;
  text: string;
  category: string;
  tags: string[];
  score?: number;
}

export interface SearchPayload {
  query: string;
  mode: SearchMode;
  items: KaomojiItem[];
  fromCache: boolean;
}

export interface CacheLike {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): boolean;
}

interface StoredEntry {
  expiresAt: number;
  mode: SearchMode;
  items: KaomojiItem[];
}

export function resolveApiUrl(raw: string | undefined): string {
  try {
    const url = new URL((raw?.trim() || DEFAULT_API_URL).replace(/\/+$/, ''));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_API_URL;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return DEFAULT_API_URL;
  }
}

const isSearchMode = (v: string | null | undefined): v is SearchMode =>
  v === 'semantic' || v === 'lexical-fallback' || v === 'default';
const cacheKeyFor = (baseUrl: string, lang: string, limit: number, q: string) =>
  `kaori:v1:${baseUrl}:${lang}:${limit}:${q}`;

export function readCached(cache: CacheLike, key: string, now = Date.now()): StoredEntry | null {
  const raw = cache.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredEntry>;
    if (typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= now || !Array.isArray(parsed.items)) {
      cache.remove(key);
      return null;
    }
    return { expiresAt: parsed.expiresAt, mode: parsed.mode ?? 'semantic', items: parsed.items };
  } catch {
    cache.remove(key);
    return null;
  }
}

export async function fetchSearch(opts: {
  baseUrl: string;
  rawQuery: string;
  lang: string;
  limit?: number;
  cache: CacheLike;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): Promise<SearchPayload> {
  const now = opts.now ?? Date.now;
  const fetchFn = opts.fetchImpl ?? fetch;
  const limit = opts.limit ?? SEARCH_LIMIT;
  const lang = opts.lang || 'auto';
  const q = normalizeQuery(opts.rawQuery);
  const safe = q === '' || scrubTelemetryQuery(opts.rawQuery) !== null;
  const key = cacheKeyFor(opts.baseUrl, lang, limit, q);

  if (safe) {
    const hit = readCached(opts.cache, key, now());
    if (hit) return { query: q, mode: hit.mode, items: hit.items, fromCache: true };
  }

  // Forward rawQuery when scrub fails so the Worker applies its identical PII/obfuscation short-circuit.
  const wireQuery = safe ? q : opts.rawQuery;
  const params = new URLSearchParams({ q: wireQuery, limit: String(limit), lang });
  const res = await fetchFn(`${opts.baseUrl}/v1/search?${params}`, { signal: opts.signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { mode?: SearchMode; results?: KaomojiItem[] };
  const headerMode = res.headers.get('x-kaori-mode');
  const mode: SearchMode = isSearchMode(headerMode) ? headerMode : isSearchMode(data.mode) ? data.mode : q ? 'semantic' : 'default';
  const items = Array.isArray(data.results) ? data.results : [];
  const noStore = res.headers.get('cache-control')?.toLowerCase().includes('no-store') ?? false;

  if (safe && mode !== 'lexical-fallback' && !noStore) {
    opts.cache.set(key, JSON.stringify({ expiresAt: now() + CACHE_TTL_MS, mode, items } satisfies StoredEntry));
  }
  return { query: q, mode, items, fromCache: false };
}

export async function fetchRandom(opts: {
  baseUrl: string;
  lang: string;
  limit?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<KaomojiItem[]> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const params = new URLSearchParams({ limit: String(opts.limit ?? 12), lang: opts.lang || 'auto' });
  const res = await fetchFn(`${opts.baseUrl}/v1/random?${params}`, { cache: 'no-store', signal: opts.signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { results?: KaomojiItem[] };
  return Array.isArray(data.results) ? data.results : [];
}

/** Zero-PII fire-and-forget copy event (`POST /v1/events/copy`). */
export function reportCopy(opts: {
  baseUrl: string;
  query: string;
  id: string;
  rank: number;
  mode: SearchMode | 'random';
  fetchImpl?: typeof fetch;
}): void {
  const fetchFn = opts.fetchImpl ?? fetch;
  const body = JSON.stringify({
    query: scrubTelemetryQuery(opts.query) ?? '',
    id: opts.id,
    rank: Math.min(50, Math.max(1, Math.trunc(opts.rank))),
    mode: opts.mode === 'random' ? 'default' : opts.mode,
  });
  void fetchFn(`${opts.baseUrl}/v1/events/copy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  }).catch(() => undefined);
}

export function expandHome(targetPath: string, homeDir = os.homedir()): string {
  const trimmed = targetPath.trim() || DEFAULT_INBOX_PATH;
  return trimmed === '~' ? homeDir : trimmed.startsWith('~/') ? path.join(homeDir, trimmed.slice(2)) : trimmed;
}

/** Append one candidate or missing-query note as JSONL for local `pnpm review`. */
export function appendInboxEntry(
  targetPath: string,
  entry: { query: string; text?: string; note?: string },
  opts: { homeDir?: string; now?: () => Date } = {},
): string {
  const filePath = expandHome(targetPath, opts.homeDir);
  const record = {
    ts: (opts.now ?? (() => new Date()))().toISOString(),
    source: 'raycast',
    query: entry.query.trim(),
    ...(entry.text?.trim() ? { text: entry.text.trim() } : {}),
    ...(entry.note?.trim() ? { note: entry.note.trim() } : {}),
  };
  if (!record.query && !record.text) throw new Error('Enter a query or kaomoji before saving to inbox.');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, JSON.stringify(record) + '\n', 'utf8');
  return filePath;
}
