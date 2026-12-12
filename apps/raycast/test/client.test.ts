import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  CACHE_TTL_MS,
  appendInboxEntry,
  resolveInboxPath,
  fetchSearch,
  reportCopy,
  resolveApiUrl,
  type CacheLike,
} from '../src/client.js';

function memoryCache(): CacheLike {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k),
    set: (k, v) => { map.set(k, v); },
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
    expect(resolveApiUrl('https://kaori.spanby.workers.dev/')).toBe('https://kaori.byungi.dev');
    expect(resolveApiUrl('http://localhost:8787/')).toBe('http://localhost:8787');
  });

  it('caches semantic responses for 24h and expires them cleanly', async () => {
    let clock = 1_000;
    const cache = memoryCache();
    const fetchImpl = vi.fn(async () =>
      jsonRes({ mode: 'semantic', results: [{ id: 'kao_1', text: '(o^-^)b', category: 'work', tags: ['ㅇㅇ'], score: 0.8 }] }),
    );

    const r1 = await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery: 'ㅇㅇ', lang: 'auto', cache, fetchImpl, now: () => clock });
    expect(r1.fromCache).toBe(false);
    expect(r1.items[0]?.text).toBe('(o^-^)b');

    const r2 = await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery: '  ㅇㅇ ', lang: 'auto', cache, fetchImpl, now: () => clock + 10_000 });
    expect(r2.fromCache).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    clock += CACHE_TTL_MS + 1;
    const r3 = await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery: 'ㅇㅇ', lang: 'auto', cache, fetchImpl, now: () => clock });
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
      jsonRes({ mode: 'semantic', results: [{ id: 'kao_1', text: 'hi', category: 'happy', tags: [] }] }, { 'Cache-Control': 'no-store' }),
    );
    await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery: 'hello', lang: 'en', cache, fetchImpl: noStoreFetch });
    await fetchSearch({ baseUrl: 'https://kaori.test', rawQuery: 'hello', lang: 'en', cache, fetchImpl: noStoreFetch });
    expect(noStoreFetch).toHaveBeenCalledTimes(2);
  });

  it('scrubs copy telemetry and appends JSONL inbox entries safely', async () => {
    const copyFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    reportCopy({ baseUrl: 'https://kaori.test', query: 'alice@secret.example.com', id: 'kao_2', rank: 1, mode: 'default', fetchImpl: copyFetch });
    expect(JSON.parse(String(copyFetch.mock.calls[0]?.[1]?.body))).toEqual({
      query: '',
      id: 'kao_2',
      rank: 1,
      mode: 'default',
    });

    expect(resolveApiUrl('javascript:alert(1)')).toBe('https://kaori.byungi.dev');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-ray-'));
    try {
      const target = path.join(tmp, 'nested', 'inbox.jsonl');
      appendInboxEntry(target, { query: '미묘하게 서운함', text: '(´･_･`)', note: 'slack' }, { now: () => new Date('2026-12-10T00:00:00.000Z') });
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
