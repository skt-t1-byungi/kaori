import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEBOUNCE_MS, KaoriSearchClient, type SearchViewState } from '../src/search-client.js';

const response = (text: string, headers?: HeadersInit) =>
  Response.json({ results: [{ id: 'a', text }, null] }, { headers });

const request = vi.fn<typeof fetch>();
const render = vi.fn<(state: SearchViewState) => void>();
const settle = () => vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('fetch', request.mockImplementation(async () => response('ok')));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('replaces pending requests on locale change and discards late responses even on a cache hit', async () => {
  const client = new KaoriSearchClient(render);
  const slow = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(slow.promise);
  client.searchImmediate('hello');
  client.setLang('en');
  await settle();
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(request.mock.calls[1]?.[0]).toContain('lang=en');
  slow.resolve(response('stale'));
  await settle();
  expect(render.mock.lastCall?.[0].items.map((item) => item.text)).toEqual(['ok']);

  const late = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(late.promise);
  client.searchImmediate('different');
  client.onInput(' HELLO ');
  late.resolve(response('stale'));
  await settle();
  expect(request).toHaveBeenCalledTimes(3);
  expect(render.mock.lastCall?.[0]).toMatchObject({ normalizedQuery: 'hello', isPending: false });
});

it.each([['zh-hans', 'pin'], ['zh-hant', 'ㄓ']])('waits for %s composition but searches Hangul and kana', async (lang, syllable) => {
  const client = new KaoriSearchClient(render, lang);
  client.setComposing(true, syllable);
  client.onInput(syllable);
  await settle();
  expect(request).not.toHaveBeenCalled();
  client.onCompositionEnd('好');
  await settle();
  for (const text of ['감사', 'かな']) {
    client.setComposing(true, text);
    client.onInput(text);
    await settle();
    client.onCompositionEnd(text);
  }
  expect(request).toHaveBeenCalledTimes(3);
});

it('flushes debounce on submit, caches defaults and skips sensitive, fallback and no-store results', async () => {
  const client = new KaoriSearchClient(render);
  client.resetToDefault();
  await settle();
  expect(render.mock.lastCall?.[0].mode).toBe('default');
  client.onInput('a');
  client.searchImmediate('a');
  expect(request).toHaveBeenCalledTimes(2);
  await settle();
  client.resetToDefault();
  expect(request).toHaveBeenCalledTimes(2);

  for (const [q, headers] of [
    ['test@example.org', {}],
    ['b', { 'X-Kaori-Mode': 'lexical-fallback' }],
    ['c', { 'Cache-Control': 'no-store' }],
  ] as const) {
    request.mockResolvedValueOnce(response('x', headers));
    client.searchImmediate(q);
    await settle();
    client.searchImmediate(q);
    await settle();
  }
  expect(request).toHaveBeenCalledTimes(8);
});

it('shows a retryable error for malformed responses instead of caching a false miss', async () => {
  const client = new KaoriSearchClient(render);
  request.mockResolvedValueOnce(Response.json({ error: 'bad gateway' }));
  client.searchImmediate('again');
  await settle();
  expect(render.mock.lastCall?.[0].offline).toBe(true);
  client.searchImmediate('again');
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  expect(render.mock.lastCall?.[0].items[0]?.text).toBe('ok');
});

it('keeps the page locale for home, and separates automatic and manual display languages', async () => {
  const client = new KaoriSearchClient(render, 'ko');
  const params = (n: number) => Object.fromEntries(new URL(String(request.mock.calls[n]![0]), 'http://localhost').searchParams);
  request.mockResolvedValueOnce(Response.json({
    display_lang: 'ko',
    results: [{ id: 'a', text: '👍', category_label: '기쁨', meme: '이거지' }],
  }));
  client.resetToDefault();
  await settle();
  expect(params(0)).toMatchObject({ home: '1', limit: '40', lang: 'ko', locale: 'ko', display: 'localized' });
  expect(render.mock.lastCall?.[0].items[0]).toMatchObject({ category_label: '기쁨', meme: '이거지' });
  request.mockResolvedValueOnce(Response.json({
    display_lang: 'ja', results: [{ id: 'a', text: '👍', category_label: '感謝' }],
  }));
  client.searchImmediate('ありがとう');
  await settle();
  expect(params(1)).toMatchObject({ limit: '40', lang: 'auto', locale: 'ko', display: 'localized' });
  expect(params(1)).not.toHaveProperty('home');
  client.setLang('zh-hant');
  await settle();
  expect(params(2)).toMatchObject({ lang: 'zh-hant', locale: 'ko' });
  client.setLang('auto');
  expect(render.mock.lastCall?.[0].displayLang).toBe('ja');
  client.resetToDefault();
  expect(render.mock.lastCall?.[0].displayLang).toBe('ko');
  expect(request).toHaveBeenCalledTimes(3);
});
