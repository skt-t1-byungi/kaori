import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { browsePath, groups, readBrowse, requestBrowse, toggleFilter, type Filter } from '../src/browse.js';
import { DEBOUNCE_MS, KaoriSearchClient, sendCopyTelemetry, type SearchViewState } from '../src/search-client.js';

it('round trips only the applied keys and page, with the most recent filter last', () => {
  const source = '?topic=food&style=plain,short&topic=animal&category=grateful&style=emoji&style=short&page=3&q=private&cursor=x';
  const route = readBrowse(source);
  expect(route).toEqual({ filters: ['short', 'animal', 'grateful', 'emoji'], page: 3 });
  const path = browsePath('/ja/', route);
  expect(path).toBe('/ja/?style=short&topic=animal&category=grateful&style=emoji&page=3');
  expect(readBrowse(new URL(path, 'https://example.org').search)).toEqual(route);
  expect(readBrowse('?category=animal&topic=constructor&style=__proto__&q=private&page=123')).toBeUndefined();
  expect(readBrowse('?browse=1&page=-1')).toEqual({ filters: [], page: 1 });
  expect(browsePath('/', { filters: [], page: 1 })).toBe('/?browse=1');
});

it('replaces only the relevant group and undoes a repeated choice', () => {
  let filters: Filter[] = ['short', 'plain', 'grateful', 'animal', 'multi'];
  for (const key of ['happy', 'music', 'emoji', 'multi'] as const) filters = toggleFilter(filters, key);
  expect(filters).toEqual(['short', 'happy', 'music', 'emoji']);
  expect(toggleFilter(filters, 'plain')).toEqual(['short', 'happy', 'music', 'plain']);
});

const request = vi.fn<typeof fetch>();
const render = vi.fn<(state: SearchViewState) => void>();
const settle = () => vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
const params = (i: number) => new URL(String(request.mock.calls[i]![0]), 'https://example.org').searchParams;
const filtered = { filters: ['grateful', 'short', 'plain'] as Filter[], page: 1 };
const response = (page = 1, total = 13, mode = 'default') => {
  const options = (names: object) => Object.keys(names).map(key => ({ key, count: 1 }));
  return {
    page, page_size: 12, mode, display_lang: 'ko', taxonomy_version: '1', total,
    prev: page === 1 ? undefined : 'prev', next: page * 12 < total ? 'next' : undefined,
    category_total: total, topic_total: total, style_total: total,
    categories: options(groups.category.ko), topics: options(groups.topic.ko), styles: options(groups.style.ko),
    results: Array.from({ length: Math.min(12, total - 12 * (page - 1)) }, (_, i) => ({ id: `id-${page}-${i}`, text: '(✿◠‿◠)' })),
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('fetch', request.mockImplementation(async () => Response.json(response())));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('keeps filters on debounced search, ignores old replies and returns to the 40-result search when cleared', async () => {
  const client = new KaoriSearchClient(render, 'ja');
  const slow = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(slow.promise);
  client.navigate({ ...filtered, page: 3 }, '');
  expect(params(0).get('entry')).toBe('1');
  expect(params(0).get('page')).toBe('3');
  expect(params(0).get('lang')).toBe('ja');
  expect(params(0).has('q')).toBe(false);
  request.mockResolvedValueOnce(Response.json(response(1, 2, 'lexical-fallback')));
  client.onInput('ありがとう');
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await settle();
  expect(params(1).getAll('style')).toEqual(['short', 'plain']);
  expect(Object.fromEntries(params(1))).toEqual({ category: 'grateful', style: 'plain', lang: 'auto', locale: 'ja', q: 'ありがとう' });
  slow.resolve(Response.json(response(3, 40)));
  await settle();
  expect(render.mock.lastCall?.[0]).toMatchObject({ route: filtered, mode: 'lexical-fallback', browse: { total: 2, page: 1 } });

  client.navigate(undefined, 'ありがとう');
  await settle();
  expect(request.mock.lastCall?.[0]).toMatch(/^\/v1\/search\?/);
  expect(Object.fromEntries(params(2))).toMatchObject({ limit: '40', q: 'ありがとう' });
  expect(render.mock.lastCall?.[0].route).toBeUndefined();
});

it.each([400, 409])('recovers from a stale page or cursor (%i) once with the same filters', async status => {
  const client = new KaoriSearchClient(render);
  request.mockResolvedValueOnce(new Response(null, { status }));
  client.navigate({ ...filtered, page: 2 }, 'hello', status === 409 ? 'stale' : undefined);
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  expect(params(0).get(status === 409 ? 'cursor' : 'page')).toBe(status === 409 ? 'stale' : '2');
  expect(params(1).has('cursor') || params(1).has('page')).toBe(false);
  expect(params(1).getAll('style')).toEqual(['short', 'plain']);
  expect(params(1).get('q')).toBe('hello');
  expect(render.mock.lastCall?.[0]).toMatchObject({ restarted: true, route: filtered, offline: false });
});

it('rejects repeated options and unsupported taxonomies in count previews', async () => {
  const preview = { lang: 'en', locale: 'en', query: '', signal: new AbortController().signal, preview: true };
  const data = response();
  for (const bad of [{ ...data, styles: [...data.styles, data.styles[0]] }, { ...data, taxonomy_version: '2' }]) {
    request.mockResolvedValueOnce(Response.json(bad));
    await expect(requestBrowse({ filters: [], page: 1 }, preview)).rejects.toThrow('Invalid browse counts');
  }
});

it('keeps faces previewed in the picker out of the browse statistics', async () => {
  const options = { lang: 'en', locale: 'en', query: '', signal: new AbortController().signal };
  await requestBrowse({ filters: ['grateful'], page: 1 }, { ...options, preview: true });
  await requestBrowse({ filters: ['grateful'], page: 1 }, options, undefined, true);
  expect([params(0).get('dnt'), params(0).get('entry')]).toEqual(['1', null]);
  expect([params(1).get('dnt'), params(1).get('entry')]).toEqual([null, '1']);
});

it('shows a recoverable failure for missing filters and retries a failed semantic page with the original cursor', async () => {
  const client = new KaoriSearchClient(render);
  request.mockResolvedValueOnce(Response.json({ ...response(), categories: [] }));
  client.navigate(filtered, 'hi');
  await settle();
  expect(render.mock.lastCall?.[0].offline).toBe(true);
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  client.navigate({ ...filtered, page: 2 }, 'hi', 'next');
  await settle();
  expect(render.mock.lastCall?.[0]).toMatchObject({ offline: true, items: [] });
  request.mockResolvedValueOnce(Response.json(response(2, 13, 'semantic')));
  client.searchImmediate('hi');
  await settle();
  expect(params(2).get('cursor')).toBe('next');
  expect(render.mock.lastCall?.[0]).toMatchObject({ mode: 'semantic', offline: false, browse: { page: 2 } });
});

it('keeps the old sensitive-query limit and never adds a rank or search term to a browse copy', async () => {
  const client = new KaoriSearchClient(render);
  const query = 'A'.repeat(80);
  client.navigate(filtered, query);
  await settle();
  expect(params(0).get('q')).toBe('A'.repeat(64) + '…');
  const event = { surface: 'browse', id: 'kao_0002', mode: 'semantic', page: 104, position: 9 } as const;
  sendCopyTelemetry({ ...event, query, rank: 1245 } as typeof event);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.lastCall?.[0]).toBe('/v1/events/copy');
  expect(JSON.parse(String(request.mock.lastCall?.[1]?.body))).toEqual(event);
});

it.each([{ doNotTrack: '1' }, { globalPrivacyControl: true }])('opts out of browse and search analytics for %o', async pref => {
  const sendBeacon = vi.fn();
  vi.stubGlobal('navigator', { ...pref, sendBeacon });
  const client = new KaoriSearchClient(render);
  client.navigate(filtered, '');
  await settle();
  await requestBrowse({ filters: [], page: 1 }, { lang: 'en', locale: 'en', query: '', signal: new AbortController().signal });
  client.navigate(undefined, 'thanks');
  await settle();
  sendCopyTelemetry({ surface: 'browse', id: 'kao_0001', mode: 'default', page: 1, position: 1 });
  sendCopyTelemetry({ query: 'thanks', id: 'kao_0001', mode: 'semantic', rank: 1 });
  expect(sendBeacon).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(3);
  for (const i of [0, 1, 2]) {
    expect(params(i).get('dnt')).toBe('1');
    expect(params(i).has('entry')).toBe(false);
  }
});
