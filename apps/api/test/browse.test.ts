import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  BrowseResponseSchema, CategoriesResponseSchema, CATEGORY_LABELS, STYLE_LABELS, TOPIC_LABELS,
  type BrowseCopyEvent, type CatalogItem, type Manifest,
} from '@kaori/contract';
import { describe, expect, it, vi } from 'vitest';
import { createApp, type KaoriEnv } from '../src/app.js';
import { type KaoriBundle } from '../src/search.js';
import { type D1DatabaseBinding, type D1PreparedStatementLike } from '../src/telemetry.js';

function bundle(): KaoriBundle {
  const manifest: Manifest = JSON.parse(readFileSync(new URL('../../../data/published/manifest.json', import.meta.url), 'utf8'));
  const catalog = Array.from({ length: 86 }, (_, i): CatalogItem => ({
    id: 'face_' + i,
    text: '(' + i + ')',
    category: i < 60 ? 'happy' : 'comfort',
    topics: i === 0 ? [] : i % 2 ? ['animal', 'interaction'] : ['animal'],
    styles: i % 2 ? ['multi', 'decorated'] : [],
    tags: { ko: ['위로'], en: [i === 85 || i < 60 ? 'hug' : 'hugs'], ja: ['慰め'], 'zh-hans': ['安慰'], 'zh-hant': ['安慰'] },
    caption: '함께하는 모습. Friends together.',
    traits: { has_emoji: i % 3 === 0, rich_unicode: false, display_cells: i % 4 === 0 ? 13 : 12, chat_width_px: 80 },
    source: 'test',
  }));
  manifest.taxonomy_version = '1';
  manifest.count = catalog.length;
  manifest.embedding.dims = 2;
  manifest.embedding.exact_tag_boost = 0.05;
  // The 60 global leaders starve the filtered results if a top-40 cut is applied too early.
  const vectors = Int8Array.from(catalog.flatMap((_, i) => i < 60 ? [127, 0] : i === 85 ? [90, 90] : [93, 86]));
  return { manifest, catalog, vectors };
}

const load = async (res: Response) => {
  expect(res.status).toBe(200);
  return BrowseResponseSchema.parse(await res.json());
};
const copy: BrowseCopyEvent = { surface: 'browse', id: 'face_85', page: 6, position: 4, mode: 'default' };
const post = (body: unknown, headers?: HeadersInit) => ({
  method: 'POST', body: JSON.stringify(body), headers,
});

describe('browse routes', () => {
  it('leaves legacy search available without advertising zero-count filters on an unclassified bundle', async () => {
    const data = bundle();
    delete data.manifest.taxonomy_version;
    for (const item of data.catalog) {
      delete item.topics;
      delete item.styles;
    }
    const app = createApp(data);
    const run = vi.fn();
    for (const path of ['/v1/categories', '/v1/browse?topic=meme&q=hug']) {
      const res = await app.request(path, {}, { AI: { run } });
      expect(res.status).toBe(503);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(run).not.toHaveBeenCalled();
    expect((await app.request('/v1/events/copy', post(copy))).status).toBe(503);
    expect((await app.request('/v1/search?q=hug')).status).toBe(200);
    expect((await app.request('/v1/events/copy', post({ id: copy.id, mode: 'default', rank: 1, query: '' }))).status).toBe(204);
  });

  it('returns localized options, real examples and a stable mixed list without AI or home memes', async () => {
    const data = bundle();
    const app = createApp(data);
    const run = vi.fn();
    const env = { AI: { run } };
    let reference: string[] | undefined;
    for (const lang of ['ko', 'en', 'ja', 'zh-hans', 'zh-hant'] as const) {
      const args = '?lang=auto&locale=' + lang;
      const menu = CategoriesResponseSchema.parse(await (await app.request('/v1/categories' + args, {}, env)).json());
      expect(menu).toMatchObject({ display_lang: lang, taxonomy_version: '1', total: 86 });
      expect(menu.categories.map(row => row.label)).toEqual(Object.values(CATEGORY_LABELS[lang]));
      expect(menu.topics.map(row => row.label)).toEqual(Object.values(TOPIC_LABELS[lang]));
      expect(menu.styles.map(row => row.label)).toEqual(Object.values(STYLE_LABELS[lang]));
      expect(menu.topics.find(row => row.key === 'interaction')).toMatchObject({ count: 43, example: '(1)' });
      expect(menu.topics.find(row => row.key === 'meme')).not.toHaveProperty('example');
      const page = await load(await app.request('/v1/browse' + args + '&q=%20', {}, env));
      expect(page).toMatchObject({ ...menu, mode: 'default', page: 1, page_size: 12 });
      expect(page.prev).toBeUndefined();
      expect(new Set(page.results.map(item => item.category)).size).toBe(2);
      for (const item of page.results) {
        const original = data.catalog.find(row => row.id === item.id)!;
        expect(item.category_label).toEqual(CATEGORY_LABELS[lang][original.category as 'happy' | 'comfort']);
        expect(item.tags).toEqual(original.tags[lang]);
        expect(item.meme).toBeUndefined();
      }
      reference ??= page.results.map(row => row.id);
      expect(page.results.map(row => row.id)).toEqual(reference);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('counts replacements and intersections, including an empty selection, in both endpoints', async () => {
    const app = createApp(bundle());
    const query = '?lang=ko&category=comfort&topic=interaction&style=plain&style=short';
    const page = await load(await app.request('/v1/browse' + query));
    const options = CategoriesResponseSchema.parse(await (await app.request('/v1/categories' + query)).json());
    expect(page).toMatchObject(options);
    const repeated = [...options.topics.slice(1), options.topics[1]];
    expect(CategoriesResponseSchema.safeParse({ ...options, topics: repeated }).success).toBe(false);
    expect(BrowseResponseSchema.safeParse({ ...page, styles: page.styles.slice(1) }).success).toBe(false);
    expect(page).toMatchObject({ total: 9, style_total: 13, category_total: 29, topic_total: 13 });
    expect(Object.fromEntries(page.styles.map(s => [s.key, s.count]))).toEqual({
      plain: 9, emoji: 4, short: 9, decorated: 9, multi: 9,
    });
    const empty = await load(await app.request('/v1/browse?category=comfort&topic=food'));
    expect(empty).toMatchObject({ results: [], total: 0, topic_total: 26 });
    expect(empty.next).toBeUndefined();
  });

  it('ranks only eligible IDs in both modes, preserving late exact boosts, ties and cached query vectors', async () => {
    const app = createApp(bundle());
    const run = vi.fn(async () => [[1, 0]]);
    const env = { AI: { run } };
    const query = '?category=comfort&q=hug&lang=en';
    for (const semantic of [false, true]) {
      const current = semantic ? env : {};
      const first = await load(await app.request('/v1/browse' + query, {}, current));
      expect(first.mode).toBe(semantic ? 'semantic' : 'lexical-fallback');
      expect(first.total).toBe(26);
      expect(first.results[0]?.id).toBe('face_85');
      expect(first.next).not.toContain('hug');
      const ids = first.results.map(row => row.id);
      let page = first;
      while (page.next) {
        // Workers AI comes online after a keyword page. That list must remain lexical.
        page = await load(await app.request('/v1/browse' + query + '&cursor=' + page.next, {}, env));
        expect(page.mode).toBe(first.mode);
        ids.push(...page.results.map(row => row.id));
      }
      expect(ids).toEqual(['face_85', ...Array.from({ length: 25 }, (_, i) => 'face_' + (60 + i))]);
      expect(run).toHaveBeenCalledTimes(semantic ? 1 : 0);
    }
    const search = await app.request('/v1/search?q=hug&limit=40', {}, env);
    expect(search.headers.get('X-Cache')).toBe('HIT');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('keeps fallback counts restricted to keyword hits when inference fails', async () => {
    const app = createApp(bundle());
    const env = { AI: { run: async () => { throw new Error('offline'); } } };
    for (const route of ['/v1/browse', '/v1/categories']) {
      const missing = await app.request(route + '?q=nonexistent&lang=en', {}, env);
      expect(missing.headers.get('Cache-Control')).toBe('no-store');
      expect(missing.headers.get('X-Kaori-Mode')).toBe('lexical-fallback');
      expect(await missing.json()).toMatchObject({ total: 0, category_total: 0, topic_total: 0, style_total: 0 });
      const hit = await app.request(route + '?q=comfort&topic=interaction&lang=en', {}, env);
      expect(await hit.json()).toMatchObject({ total: 13, topic_total: 26 });
    }
  });
});

describe('browse continuation', () => {
  it('round-trips next, previous and direct links across normalized style and query order', async () => {
    const app = createApp(bundle());
    const first = await load(await app.request('/v1/browse?style=plain,short&q=%20HUG&lang=en'));
    const query = '/v1/browse?lang=en&style=short&style=plain&q=hug';
    const second = await load(await app.request(query + '&cursor=' + first.next));
    expect(second.page).toBe(2);
    expect(second.results.some(row => first.results.some(other => other.id === row.id))).toBe(false);
    expect(await load(await app.request(query + '&cursor=' + second.prev))).toEqual(first);
    expect(await load(await app.request(query + '&page=2'))).toEqual(second);
  });

  it('rejects invalid keys, ambiguous pages, stale versions and cursor reuse across requests before AI', async () => {
    const data = bundle();
    const app = createApp(data);
    const run = vi.fn(async () => [[1, 0]]);
    const env = { AI: { run } };
    const first = await load(await app.request('/v1/browse?style=short&lang=en&q=hug', {}, env));
    const cursor = first.next!;
    for (const params of [
      'category=constructor', 'topic=__proto__', 'style=toString', 'style=fancy', 'category=happy&category=comfort',
      'categoryz=happy', 'entry=1&entry=0', 'entry=unknown', 'dnt=0&dnt=1',
      'topic=food&topic=animal', 'q=hug&q=hugs', 'style=plain,emoji', 'style=plain&style=emoji', 'style=',
      'page=0', 'page=01', 'page=2.1', 'page=-1', 'page=9', 'page=2&topic=game', 'cursor=',
      'cursor=invalid', 'cursor=' + cursor, 'style=short&lang=ko&q=hug&cursor=' + cursor,
      'style=short&lang=en&q=hug&page=2&cursor=' + cursor, 'style=short&lang=en&q=hugs&cursor=' + cursor,
      'style=plain&lang=en&q=hug&cursor=' + cursor, 'style=short&lang=en&q=hug&category=comfort&cursor=' + cursor,
      'style=short&lang=en&q=hug&topic=interaction&cursor=' + cursor,
      'style=short&lang=en&q=hug&cursor=' + cursor.replace(':2:', ':3:'),
      'style=short&lang=en&q=hug&cursor=' + cursor.replace('semantic', 'lexical-fallback'),
    ]) expect((await app.request('/v1/browse?' + params, {}, env)).status, params).toBe(400);
    const resume = '/v1/browse?style=short&lang=en&q=hug&cursor=';
    expect((await app.request(resume + cursor.replace(':1:', ':2:'), {}, env)).status).toBe(409);
    const nextVersion = bundle();
    nextVersion.manifest.bundle_version = data.manifest.bundle_version + '.1';
    expect((await createApp(nextVersion).request(resume + cursor, {}, env)).status).toBe(409);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('never silently mixes semantic and fallback orders or changed query embeddings', async () => {
    const app = createApp(bundle(), { lruMaxEntries: 0 });
    const base = '/v1/browse?q=hug';
    const first = await load(await app.request(base, {}, { AI: { run: async () => [[1, 0]] } }));
    const next = base + '&cursor=' + first.next;
    expect((await app.request(next)).status).toBe(503);
    expect((await app.request(next, {}, { AI: { run: async () => [[0, 1]] } })).status).toBe(409);
  });
});

describe('browse telemetry', () => {
  it('keeps queries out of analytics, distinguishes entries, excludes opt-outs and skips sensitive searches', async () => {
    const app = createApp(bundle());
    const writeDataPoint = vi.fn();
    const run = vi.fn(async () => [[1, 0]]);
    const env: KaoriEnv = { TELEMETRY: { writeDataPoint }, AI: { run } };
    const query = '?entry=1&q=privatewords&lang=en&topic=animal&style=plain';
    await app.request('/v1/categories' + query, {}, env);
    const probe = await app.request('/v1/browse?entry=1', { method: 'HEAD' }, env);
    expect(probe.status).toBe(200);
    expect(await probe.text()).toBe('');
    const secret = await app.request('/v1/browse?q=test@example.com', {}, env);
    expect(secret.headers.get('Cache-Control')).toBe('no-store');
    expect((await load(secret)).mode).toBe('lexical-fallback');
    expect(run).toHaveBeenCalledTimes(1);
    expect(writeDataPoint).not.toHaveBeenCalled();
    for (const param of ['dnt=', 'dnt=unknown', 'entry=yes', 'entry=1&entry=0']) {
      const res = await app.request('/v1/browse?q=another&' + param, {}, env);
      expect(res.status, param).toBe(400);
    }
    expect(run).toHaveBeenCalledTimes(1);
    expect(writeDataPoint).not.toHaveBeenCalled();
    for (const headers of [new Headers({ DNT: '1' }), new Headers({ 'Sec-GPC': '0, 1' })]) {
      await app.request('/v1/browse' + query, { headers }, env);
      await app.request('/v1/events/copy', post(copy, headers), env);
    }
    await app.request('/v1/browse' + query + '&dnt=1', {}, env);
    await app.request('/v1/search?q=hello&dnt=1', {}, env);
    await app.request('/v1/events/copy?dnt=1', post(copy), env);
    expect(writeDataPoint).not.toHaveBeenCalled();
    const page = await load(await app.request('/v1/browse' + query, {}, env));
    await app.request('/v1/browse' + query.replace('entry=1', 'entry=0') + '&cursor=' + page.next, {}, env);
    expect((await app.request('/v1/events/copy', post(copy), env)).status).toBe(204);
    for (const patch of [{ page: 8, position: 3 }, { position: 13 }, { id: 'not-catalog' }, { query: 'privatewords', rank: 40 }]) {
      expect((await app.request('/v1/events/copy', post({ ...copy, ...patch }), env)).status).toBe(400);
    }
    const events = writeDataPoint.mock.calls.map(([event]) => event);
    expect(events.map(item => item.blobs.slice(0, 2))).toEqual([['browse', 'entry'], ['browse', 'view'], ['browse', 'copy']]);
    expect(events[2].doubles).toEqual([6, 0, 4]);
    expect(JSON.stringify(events)).not.toContain('privatewords');
    expect(JSON.stringify(events)).not.toContain(page.next!);
  });

  it('writes one D1 row per event without altering legacy totals, and tolerates an unapplied migration', async ({ onTestFinished }) => {
    const db = new DatabaseSync(':memory:');
    onTestFinished(() => db.close());
    const migrate = (sql: string) => db.exec(readFileSync(new URL('../migrations/' + sql, import.meta.url), 'utf8'));
    migrate('0001_telemetry.sql');
    const d1: D1DatabaseBinding = {
      prepare(sql) {
        let values: SQLInputValue[] = [];
        const statement: D1PreparedStatementLike = {
          bind(...args) { values = args as SQLInputValue[]; return statement; },
          async run() { return db.prepare(sql).run(...values); },
        };
        return statement;
      },
    };
    const app = createApp(bundle());
    const env = { TELEMETRY_DB: d1 };
    const browse = () => app.request('/v1/browse?lang=ko&q=privatewords&entry=1&category=happy&topic=animal&style=short&style=plain', {}, env);
    const send = () => app.request('/v1/events/copy', post(copy), env);
    expect((await browse()).status).toBe(200);
    expect((await send()).status).toBe(204);
    migrate('0002_browse.sql');
    await browse();
    await send();
    const rows = db.prepare('SELECT * FROM browse_events ORDER BY id').all();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kind: 'entry', mode: 'lexical-fallback', lang: 'ko', category: 'happy', topic: 'animal',
      styles: 'plain,short', total: 0, page: 1, kaomoji_id: null, position: null });
    expect(rows[1]).toMatchObject({ kind: 'copy', page: 6, position: 4, kaomoji_id: 'face_85', total: null });
    expect(JSON.stringify(rows)).not.toContain('privatewords');
    for (const table of ['search_events', 'copy_events']) expect(db.prepare('SELECT * FROM ' + table).all()).toHaveLength(0);
  });
});
