import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  CACHE_TTL_MS,
  appendInboxEntry,
  readCached,
  resolveInboxPath,
  fetchSearch,
  resolveApiUrl,
  type CacheLike,
} from '../src/client.js';

function memoryCache(): CacheLike {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k),
    set: (k, v) => {
      map.set(k, v);
    },
    remove: (k) => map.delete(k),
  };
}

const jsonRes = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ...headers } });

describe('@kaori/raycast client', () => {
  it('resolves the review inbox without relying on a checkout or working directory', () => {
    const file = path.join(os.homedir(), '.kaori', 'inbox.jsonl');
    expect(resolveInboxPath()).toBe(file);
    expect(resolveInboxPath('   ')).toBe(file);
    expect(resolveInboxPath(' ~/my notes/inbox.jsonl ')).toBe(path.join(os.homedir(), 'my notes', 'inbox.jsonl'));
    expect(() => resolveInboxPath('relative/inbox.jsonl')).toThrow(/absolute/);
  });

  it('migrates the retired Worker endpoint while keeping custom API URLs', () => {
    expect(resolveApiUrl(' ')).toBe('https://kaori.byungi.dev');
    expect(resolveApiUrl('https://kaori.spanby.workers.dev/')).toBe('https://kaori.byungi.dev');
    expect(resolveApiUrl('http://localhost:8787/')).toBe('http://localhost:8787');
    expect(resolveApiUrl(' https://example.test/proxy/ ')).toBe('https://example.test/proxy');
  });

  it('never falls back to a public host when the configured URL is invalid', async () => {
    const fetchImpl = vi.fn();
    for (const baseUrl of [
      'javascript:alert(1)',
      'localhost:8787',
      'private.test',
      'http:/private.test',
      'https://x:y@private.test',
      'https://private.test/?token=value',
      'https://private.test/#x',
    ]) {
      await expect(
        fetchSearch({ baseUrl, rawQuery: 'test', lang: 'en', cache: memoryCache(), fetchImpl }),
      ).rejects.toThrow(/API Base URL/);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('discards malformed responses and retries instead of caching a false empty result', async () => {
    const cache = memoryCache();
    const opts = { baseUrl: 'https://example.test', rawQuery: 'hmm', lang: 'en', cache };
    for (const bad of [
      { error: 'upstream' },
      { results: 'oops' },
      { results: [null] },
      { results: [{ id: 'x', text: 'bad\nrow' }] },
      { results: [], mode: 'error' },
    ]) {
      await expect(fetchSearch({ ...opts, fetchImpl: async () => jsonRes(bad) })).rejects.toThrow();
    }
    const valid = { id: 'x', text: '(｡•́︿•̀｡)' };
    const fetchImpl = vi.fn(async () => jsonRes({ results: [valid] }));
    const first = await fetchSearch({ ...opts, fetchImpl });
    expect(first.items[0]).toMatchObject({ ...valid, tags: [] });
    expect((await fetchSearch({ ...opts, fetchImpl })).fromCache).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('evicts unusable local entries', () => {
    const cache = memoryCache();
    for (const value of [
      '{',
      JSON.stringify({ mode: 'wat', items: [], expiresAt: 9 }),
      JSON.stringify({ mode: 'semantic', items: [null], expiresAt: 9 }),
    ]) {
      cache.set('bad', value);
      expect(readCached(cache, 'bad', 1)).toBeNull();
      expect(cache.get('bad')).toBeUndefined();
    }
  });

  it('keeps localized categories, tags and captions in separate caches by preference and device locale', async () => {
    const cache = memoryCache();
    const item = {
      id: 'kao_1',
      text: '(o^-^)b',
      category: 'work',
      category_label: '仕事',
      tags: ['了解'],
      caption: '任せて！',
    };
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonRes({ display_lang: 'ja', results: [item] }));
    const opts = { rawQuery: '', lang: 'auto', locale: 'ja-JP', cache, fetchImpl };
    cache.set(
      'kaori:v2:https://kaori.byungi.dev:auto:ja-JP:16:',
      JSON.stringify({ mode: 'default', items: [], expiresAt: Date.now() + CACHE_TTL_MS }),
    );
    expect(await fetchSearch(opts)).toMatchObject({ fromCache: false, items: [item] });
    expect(await fetchSearch(opts)).toMatchObject({ fromCache: true, items: [item] });
    await fetchSearch({ ...opts, locale: 'zh-TW' });
    await fetchSearch({ ...opts, lang: 'ko' });
    const requests = fetchImpl.mock.calls.map(([url]) => Object.fromEntries(new URL(String(url)).searchParams));
    const home = (lang: string, locale: string) => {
      const params = { q: '', display: 'localized', lang, locale };
      return [
        { ...params, limit: '16' },
        { ...params, limit: '3', home: '1' },
      ];
    };
    expect(requests).toEqual([...home('auto', 'ja-JP'), ...home('auto', 'zh-TW'), ...home('ko', 'ja-JP')]);
  });

  it('previews up to three named memes in release order without repeating curated faces', async () => {
    const faces = ['one', 'two', 'three', 'four'].map((meme, i) => ({ id: String(i), text: `(${i})`, meme }));
    const picks = [
      { id: '0', text: '(0)' },
      { id: 'different', text: '(1)' },
      { id: 'pick', text: ':)' },
    ];
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      jsonRes({ mode: 'default', results: new URL(String(url)).searchParams.has('home') ? faces : picks }),
    );
    const opts = { rawQuery: ' ', lang: 'en', cache: memoryCache(), fetchImpl };
    for (const [seconds, fromCache] of [
      [0, false],
      [3599, true],
      [3600, false],
    ] as const) {
      const result = await fetchSearch({ ...opts, now: () => seconds * 1000 });
      expect(result.fromCache).toBe(fromCache);
      expect(result.items).toMatchObject([...faces.slice(0, 3), picks[2]]);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('keeps ordinary picks when the preview fails, retries, and ignores unnamed filler', async () => {
    const pick = { id: '1', text: '(^_^)' };
    const meme = { id: '2', text: 'ㄴ(°ᗝ°)ㄱ', meme: '상상도 못한 정체' };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonRes({ results: [pick] }))
      .mockRejectedValueOnce(new Error('Preview unavailable'))
      .mockResolvedValueOnce(jsonRes({ results: [pick] }))
      .mockResolvedValueOnce(jsonRes({ results: [meme, { id: '3', text: ':)' }] }));
    const opts = { rawQuery: '', lang: 'ko', cache: memoryCache(), fetchImpl };
    expect((await fetchSearch(opts)).items).toMatchObject([pick]);
    expect((await fetchSearch(opts)).items).toMatchObject([meme, pick]);
  });

  it('does not cache a no-store preview or turn a cancelled home request into a successful result', async () => {
    const cache = memoryCache();
    const opts = { rawQuery: '', lang: 'en', cache };
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      jsonRes({ results: [] }, new URL(String(url)).searchParams.has('home') ? { 'Cache-Control': 'no-store' } : {}),
    );
    await fetchSearch({ ...opts, fetchImpl });
    expect((await fetchSearch({ ...opts, fetchImpl })).fromCache).toBe(false);
    const controller = new AbortController();
    const pending = fetchSearch({ ...opts, signal: controller.signal, fetchImpl });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('caches semantic responses for 24h and expires them cleanly', async () => {
    let clock = 1_000;
    const cache = memoryCache();
    const fetchImpl = vi.fn(async () =>
      jsonRes({
        mode: 'semantic',
        results: [{ id: 'kao_1', text: '(o^-^)b', category: 'work', tags: ['ㅇㅇ'], score: 0.8 }],
      }),
    );

    const r1 = await fetchSearch({
      baseUrl: 'https://kaori.test',
      rawQuery: 'ㅇㅇ',
      lang: 'auto',
      cache,
      fetchImpl,
      now: () => clock,
    });
    expect(r1.fromCache).toBe(false);
    expect(r1.items[0]?.text).toBe('(o^-^)b');

    const r2 = await fetchSearch({
      baseUrl: 'https://kaori.test',
      rawQuery: '  ㅇㅇ ',
      lang: 'auto',
      cache,
      fetchImpl,
      now: () => clock + 10_000,
    });
    expect(r2.fromCache).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    clock += CACHE_TTL_MS + 1;
    const r3 = await fetchSearch({
      baseUrl: 'https://kaori.test',
      rawQuery: 'ㅇㅇ',
      lang: 'auto',
      cache,
      fetchImpl,
      now: () => clock,
    });
    expect(r3.fromCache).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('never caches lexical-fallback, no-store, or sensitive PII queries and forwards raw sensitive query', async () => {
    const cache = memoryCache();
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonRes({ mode: 'lexical-fallback', results: [] }, { 'Cache-Control': 'no-store' });
    });

    const rawSecret = 'sk-\u200b1234567890abcdef1234';
    await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery: rawSecret, lang: 'auto', cache, fetchImpl });
    await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery: rawSecret, lang: 'auto', cache, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(decodeURIComponent(new URL(calls[0]!).searchParams.get('q') ?? '')).toBe(rawSecret);

    const noStoreFetch = vi.fn(async () =>
      jsonRes(
        { mode: 'semantic', results: [{ id: 'kao_1', text: 'hi', category: 'happy', tags: [] }] },
        { 'Cache-Control': 'no-store' },
      ),
    );
    await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery: 'hello', lang: 'en', cache, fetchImpl: noStoreFetch });
    await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery: 'hello', lang: 'en', cache, fetchImpl: noStoreFetch });
    expect(noStoreFetch).toHaveBeenCalledTimes(2);
  });

  it('requests Do Not Track for every search, including default and uncached sensitive queries', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonRes({ results: [] }));
    for (const rawQuery of ['', 'tysm', 'alice@secret.example.com']) {
      await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery, lang: 'auto', cache: memoryCache(), fetchImpl });
    }
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(fetchImpl.mock.calls.filter(([url]) => new URL(String(url)).searchParams.has('home'))).toHaveLength(1);
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(new URL(String(url)).pathname).toBe('/v1/search');
      expect(new Headers(init?.headers).get('DNT')).toBe('1');
    }
  });

  it('appends JSONL inbox entries safely', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-ray-'));
    try {
      const target = path.join(tmp, 'nested', 'inbox.jsonl');
      appendInboxEntry(
        target,
        { query: '미묘하게 서운함', text: '(´･_･`)', note: 'slack' },
        { now: () => new Date('2026-12-10T00:00:00.000Z') },
      );
      const lines = fs.readFileSync(target, 'utf8').trim().split('\n');
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0]!)).toEqual({
        ts: '2026-12-10T00:00:00.000Z',
        source: 'raycast',
        query: '미묘하게 서운함',
        text: '(´･_･`)',
        note: 'slack',
      });
      expect(() => appendInboxEntry(target, { query: '  ' })).toThrow();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
