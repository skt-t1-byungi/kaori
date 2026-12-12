import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CopyEvent, SearchMode } from '@kaori/contract';
import { copyEventBody, requestSearch, type DisplayItem } from '@kaori/contract/client';
import { DEFAULT_INBOX_PATH } from '@kaori/contract/local';
import { normalizeQuery, scrubTelemetryQuery } from '@kaori/contract/text';

export const DEFAULT_API_URL = 'https://kaori.byungi.dev';
export const DEBOUNCE_MS = 250;
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const SEARCH_LIMIT = 16;

export interface SearchPayload {
  query: string;
  mode: SearchMode;
  items: DisplayItem[];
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
  items: DisplayItem[];
}

export function resolveApiUrl(raw: string | undefined): string {
  try {
    const url = new URL(raw?.trim() || DEFAULT_API_URL);
    if (url.hostname === 'kaori.spanby.workers.dev') return DEFAULT_API_URL;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_API_URL;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return DEFAULT_API_URL;
  }
}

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
  const { mode, items, cacheable } = await requestSearch(wireQuery, lang, limit, opts);
  if (safe && cacheable) {
    opts.cache.set(key, JSON.stringify({ expiresAt: now() + CACHE_TTL_MS, mode, items } satisfies StoredEntry));
  }
  return { query: q, mode, items, fromCache: false };
}

/** Zero-PII fire-and-forget copy event (`POST /v1/events/copy`). */
export function reportCopy(opts: CopyEvent & { baseUrl: string; fetchImpl?: typeof fetch }): void {
  const fetchFn = opts.fetchImpl ?? fetch;
  void fetchFn(`${opts.baseUrl}/v1/events/copy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: copyEventBody(opts),
  }).catch(() => undefined);
}

export function resolveInboxPath(targetPath?: string): string {
  const file = targetPath?.trim();
  if (!file) return DEFAULT_INBOX_PATH;
  if (file.startsWith('~/')) return path.join(os.homedir(), file.slice(2));
  if (!path.isAbsolute(file)) throw new Error('Use an absolute path or ~/ for the inbox file.');
  return file;
}

export type InboxEntry = { query: string; text?: string; note?: string };

/** Append one candidate or missing-query note as JSONL for local `pnpm review`. */
export function appendInboxEntry(
  targetPath: string | undefined,
  entry: InboxEntry,
  opts: { now?: () => Date } = {},
): string {
  const filePath = resolveInboxPath(targetPath);
  const record = {
    ts: (opts.now?.() ?? new Date()).toISOString(),
    source: 'raycast',
    query: entry.query.trim(),
    ...(entry.text?.trim() ? { text: entry.text.trim() } : {}),
    ...(entry.note?.trim() ? { note: entry.note.trim() } : {}),
  };
  if (!record.query && !record.text) throw new Error('Enter a query or kaomoji before saving to inbox.');
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  fs.appendFileSync(filePath, JSON.stringify(record) + '\n', { mode: 0o600 });
  return filePath;
}
