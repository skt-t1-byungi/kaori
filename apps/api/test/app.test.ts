import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  CONTRACT_SCHEMA_VERSION,
  CatalogSchema,
  HealthResponseSchema,
  ManifestSchema,
  QUANTIZATION_SCALE,
  RaycastResponseSchema,
  SearchResponseSchema,
  hasExactTag,
  quantizeInt8,
  scoreAllInt8,
  type CatalogItem,
  type Manifest,
} from '@kaori/contract';
import { describe, expect, it, vi } from 'vitest';
import { createApp, type KaoriEnv } from '../src/app.js';
import { buildEdgeCacheRequest, LruCache } from '../src/cache.js';
import { extractEmbeddingVector, localizedCaption, rankLexicalFallback, rankPacked, type KaoriBundle } from '../src/search.js';
import {
  classifyStatusBucket,
  type AnalyticsEngineDataPointLike,
  type D1DatabaseBinding,
  type D1PreparedStatementLike,
} from '../src/telemetry.js';

const ZERO_SHA = '0'.repeat(64);
const TEST_MODEL = '@cf/google/embeddinggemma-2';
const TEST_DIMS = 768;

function makeBasisVector(activeIndex: number, dims = TEST_DIMS): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[activeIndex] = 1;
  return vec;
}

const raycastRequest = (params: string) =>
  new Request(`http://kaori.test/v1/raycast?${params}`, { headers: { 'X-Kaori-Client': 'raycast' } });

function createTestBundle(opts: {
  model?: string;
  inputField?: 'text' | 'input';
  queryInstruction?: string;
  dims?: number;
  exactTagBoost?: number;
} = {}): KaoriBundle {
  const dims = opts.dims ?? TEST_DIMS;
  const catalog: CatalogItem[] = CatalogSchema.parse([
    {
      id: 'kao_0001',
      text: '(=´ω`*=)♥',
      category: 'grateful',
      tags: {
        ko: ['감사', '고마워', 'ㄱㅅ', '감동'],
        en: ['thanks', 'grateful', 'tysm'],
        ja: ['ありがとう', 'あざす'],
        'zh-hans': ['谢谢', '感恩'],
        'zh-hant': ['謝謝', '感恩'],
      },
      caption: '따뜻하게 고마움을 전하는 고양이 미소. Warm cat smile expressing thanks.',
      traits: { has_emoji: false, rich_unicode: false, display_cells: 9, chat_width_px: 92 },
      source: 'wave0a_keep',
    },
    {
      id: 'kao_0002',
      text: '(✿◠‿◠)',
      category: 'happy',
      tags: { ko: ['행복', '미소', '기쁨'], en: ['happy', 'smile', 'joy'], ja: ['嬉しい', '笑顔'] },
      caption: '환하게 웃으며 기분 좋은 마음을 전함. Bright serene floral smile.',
      traits: { has_emoji: false, rich_unicode: false, display_cells: 7, chat_width_px: 78 },
      source: 'wave0a_keep',
    },
    {
      id: 'kao_0003',
      text: '(*^▽^*)',
      category: 'happy',
      tags: { ko: ['신남', '환호'], en: ['excited', 'yay'], ja: ['わーい'] },
      caption: '반갑거나 신나는 일에 크게 웃음. Cheerful wide open-mouthed grin.',
      traits: { has_emoji: false, rich_unicode: false, display_cells: 7, chat_width_px: 76 },
      source: 'wave0a_keep',
    },
    {
      id: 'kao_0004',
      text: '(•̀ᴗ•́)و',
      category: 'work',
      tags: { ko: ['승인', '파이팅', '완료'], en: ['lgtm', 'approved', 'fighting'], ja: ['了解', 'よし'], es: ['aprobado'] },
      caption: '코드 리뷰 승인이나 업무 의지 표현. Crisp fist-pump approval for PRs.',
      traits: { has_emoji: false, rich_unicode: true, display_cells: 7, chat_width_px: 74 },
      source: 'wave0a_keep',
    },
    {
      id: 'kao_0005',
      text: '(;´Д`)',
      category: 'tired',
      tags: { ko: ['피곤', '지침', '퇴근'], en: ['tired', 'exhausted', 'ded'], ja: ['疲れた', 'しんどい'] },
      caption: '기력이 바닥나 땀 흘리는 피곤한 표정. Drained sweating exhaustion.',
      traits: { has_emoji: false, rich_unicode: false, display_cells: 6, chat_width_px: 68 },
      source: 'curated',
    },
    {
      id: 'custom-cozy-6',
      text: '(._.)',
      category: 'Cozy',
      tags: { ko: ['슬퍼', '시무룩', 'ㅈㅅ'], en: ['sad', 'sorry', 'sry'], ja: ['悲しい', 'ぴえん'] },
      caption: '기운 없이 고개를 숙인 조용한 표정. Quiet downcast apology.',
      traits: { has_emoji: false, rich_unicode: false, display_cells: 5, chat_width_px: 52 },
      source: 'community',
    },
  ]);

  const vectors = new Int8Array(catalog.length * dims);
  for (let i = 0; i < catalog.length; i++) {
    vectors.set(quantizeInt8(makeBasisVector(i, dims), dims, QUANTIZATION_SCALE), i * dims);
  }

  const manifest: Manifest = ManifestSchema.parse({
    schema_version: CONTRACT_SCHEMA_VERSION,
    bundle_version: '2026.12.08',
    count: catalog.length,
    embedding: {
      model: opts.model ?? TEST_MODEL,
      input_field: opts.inputField ?? 'input',
      doc_instruction: 'title: none | text: ',
      query_instruction: opts.queryInstruction ?? '',
      raw_dims: dims,
      dims,
      quantization: { dtype: 'int8', scale: QUANTIZATION_SCALE, renormalize_after_truncate: true },
      ...(opts.exactTagBoost !== undefined ? { exact_tag_boost: opts.exactTagBoost } : {}),
    },
    artifacts: {
      vectors_file: 'vectors_int8.bin',
      catalog_sha256: ZERO_SHA,
      vectors_sha256: ZERO_SHA,
      vectors_byte_length: vectors.byteLength,
    },
    eval_scores: { scope: 'unit-test', eval_set_size: 10, hit_at_1: 0.8, hit_at_5: 1, mrr_at_10: 0.9 },
  });

  return { manifest, catalog, vectors };
}

function createMockCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) { pending.push(p); },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;
  return { ctx, flush: () => Promise.all(pending) };
}

describe('@kaori/api', () => {
  it('formats sentence case for display without changing the embedded caption', () => {
    const item = { ...createTestBundle().catalog[0]!, caption: '인사하는 얼굴. waving hello.' };
    expect(localizedCaption(item, 'ko')).toBe('인사하는 얼굴');
    expect(localizedCaption(item, 'en')).toBe('Waving hello');
    expect(item.caption).toBe('인사하는 얼굴. waving hello.');
  });

  it('keeps the full-sort results across repeated cutoffs, late ties and tag boosts', () => {
    const bundle = createTestBundle({ dims: 8, exactTagBoost: 0.05 });
    const original = bundle.catalog;
    bundle.catalog = Array.from({ length: 83 }, (_, i) => ({
      ...original[i % original.length]!,
      id: `kao_${String(83 - i).padStart(4, '0')}`,
    }));
    const query = quantizeInt8([1, 0, 0, 0, 0, 0, 0, 0], 8);
    bundle.vectors = new Int8Array(bundle.catalog.length * 8);
    bundle.catalog.forEach((_, i) => {
      bundle.vectors.set(quantizeInt8([i % 7 - 3, 1, 0, 0, 0, 0, 0, 0], 8), i * 8);
    });
    const scores = scoreAllInt8(query, bundle.vectors, bundle.catalog.length, 8);
    for (const term of ['', 'thanks', '감사', 'tired']) {
      const sorted = bundle.catalog.map(({ id, tags }, i) => ({
        id, score: scores[i]! + (hasExactTag(term, tags) ? 0.05 : 0),
      })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
      for (const k of [0, 1, 5, 8, 20, 100]) {
        expect(rankPacked(bundle, query, k, 'auto', term).map(row => [row.id, row.score]))
          .toEqual(sorted.slice(0, k).map(row => [row.id, Math.round(row.score * 10000) / 10000 || 0]));
      }
    }
    expect(() => rankPacked(bundle, query.slice(1), 5, 'auto', '')).toThrow(/dimensions/);
  });

  it('keeps older exact matches visible when tied IDs cross 9999 in either search mode', () => {
    const bundle = createTestBundle({ dims: 8 });
    const expected = [
      'kao_0001', 'kao_0529', 'kao_0683', 'kao_1533', 'kao_2191', 'kao_9999', 'kao_10000',
      'other', 'other-02', 'other-2', 'other-10',
    ];
    const term = '瞪大眼';
    const item = bundle.catalog[0]!;
    bundle.catalog = [...expected].reverse().map(id => ({ ...item, id, tags: { ...item.tags, 'zh-hans': [term] } }));
    const query = quantizeInt8(makeBasisVector(0, 8), 8);
    bundle.vectors = new Int8Array(expected.length * 8);
    bundle.catalog.forEach((_, i) => bundle.vectors.set(query, i * 8));
    for (const limit of [5, expected.length]) {
      const ids = expected.slice(0, limit);
      expect(rankPacked(bundle, query, limit, 'zh-hans', term).map(x => x.id)).toEqual(ids);
      expect(rankLexicalFallback(bundle, term, limit, 'zh-hans').map(x => x.id)).toEqual(ids);
    }
  });

  it('serves /v1/health reflecting manifest model, dims, count, and ai_binding', async () => {
    const app = createApp(createTestBundle());
    const r0 = await app.fetch(new Request('http://kaori.test/v1/health'), {});
    expect(r0.status).toBe(200);
    expect(r0.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(HealthResponseSchema.parse(await r0.json())).toMatchObject({
      ai_binding: false, count: 6, dims: 768, model: TEST_MODEL,
    });

    const r1 = await app.fetch(new Request('http://kaori.test/v1/health'), {
      AI: { run: vi.fn(async () => ({ data: [{ embedding: makeBasisVector(0) }] })) },
    });
    expect(HealthResponseSchema.parse(await r1.json()).ai_binding).toBe(true);
  });

  it('returns deterministic default slice with 0 AI calls on empty query and clamps limit', async () => {
    const aiRun = vi.fn();
    const app = createApp(createTestBundle());
    const res = await app.fetch(new Request('http://kaori.test/v1/search?q=%20%20&limit=3'), { AI: { run: aiRun } });
    expect(res.headers.get('X-Kaori-Mode')).toBe('default');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
    const body = SearchResponseSchema.parse(await res.json());
    expect(body.results.map((r) => r.id)).toEqual(['kao_0001', 'kao_0002', 'kao_0004']);
    expect(body.results[0]?.caption).toBe('따뜻하게 고마움을 전하는 고양이 미소');
    expect(aiRun).not.toHaveBeenCalled();

    const clamped = SearchResponseSchema.parse(await (await app.fetch(new Request('http://kaori.test/v1/search?q=&limit=0'), {})).json());
    expect(clamped.results).toHaveLength(1);
  });

  function manyFaces(count: number) {
    const bundle = createTestBundle({ dims: 8 });
    const item = bundle.catalog[0]!;
    bundle.catalog = Array.from({ length: count }, (_, i) => ({ ...item, id: `kao_${1000 + i}`, text: `(${i})` }));
    bundle.vectors = new Int8Array(count * 8);
    bundle.catalog.forEach((_, i) => bundle.vectors.set(quantizeInt8(makeBasisVector(0, 8), 8), i * 8));
    return { bundle, ids: bundle.catalog.map((row) => row.id) };
  }

  it('caps public results at 40 and Raycast searches at 200, and pages its opening list to the end', async () => {
    const { bundle, ids } = manyFaces(250);
    const aiRun = vi.fn(async () => ({ data: [{ embedding: makeBasisVector(0, 8) }] }));
    const app = createApp(bundle);
    const env = { AI: { run: aiRun } };
    const search = async (params: string) =>
      SearchResponseSchema.parse(await (await app.fetch(new Request(`http://kaori.test/v1/search?${params}`), env)).json())
        .results.map((row) => row.id);
    expect(await search('q=warm&limit=12')).toEqual(ids.slice(0, 12));
    expect(await search('q=warm&limit=100')).toEqual(ids.slice(0, 40));
    expect(await search('limit=100')).toHaveLength(40);

    const pages = async (q: string, bindings: KaoriEnv) => {
      const seen: string[][] = [];
      for (let cursor: string | undefined = ''; cursor !== undefined;) {
        const res: Response = await app.fetch(raycastRequest(`q=${q}&locale=en&cursor=${cursor}`), bindings);
        const { sections, next } = RaycastResponseSchema.parse(await res.json());
        expect(sections).toHaveLength(1);
        seen.push([sections[0]!.title, ...sections[0]!.items.map((row) => row.id)]);
        cursor = next;
      }
      const titles = new Set(seen.map(([title]) => title));
      return { titles: [...titles], sizes: seen.map((page) => page.length - 1), ids: seen.flatMap((page) => page.slice(1)) };
    };
    const matches = { sizes: Array(5).fill(40), ids: ids.slice(0, 200) };
    expect(await pages('warm', env)).toEqual({ titles: ['Semantic'], ...matches });
    expect(await pages('', env)).toEqual({ titles: ['Curated'], sizes: [...Array(6).fill(40), 10], ids });
    expect(aiRun).toHaveBeenCalledTimes(1);
    expect(await pages('thanks', {})).toEqual({ titles: ['Lexical Fallback'], ...matches });

    // Raycast may still hold a cached page that points past the end.
    const past = RaycastResponseSchema.parse(await (await app.fetch(raycastRequest('q=warm&cursor=semantic:240'), env)).json());
    expect(past).toMatchObject({ mode: 'semantic', sections: [] });
    expect(past).not.toHaveProperty('next');
  });

  it('finishes a Raycast list in the order it started', async () => {
    const { bundle } = manyFaces(100);
    const run = vi.fn(async () => ({ data: [{ embedding: makeBasisVector(0, 8) }] }));
    const page = (cursor: string, env: KaoriEnv) =>
      createApp(bundle).fetch(raycastRequest(`q=thanks&cursor=${cursor}`), env);
    const interrupted = await page('semantic:40', {});
    expect(interrupted.status).toBe(503);
    expect(interrupted.headers.get('Cache-Control')).toBe('no-store');
    const keyword = await page('lexical-fallback:40', { AI: { run } });
    expect(RaycastResponseSchema.parse(await keyword.json())).toMatchObject({ mode: 'lexical-fallback', next: 'lexical-fallback:80' });
    expect(run).not.toHaveBeenCalled();
    for (const bad of ['40', 'semantic:-1', 'semantic:1e3', 'other:40']) expect((await page(bad, {})).status).toBe(400);
  });

  it('reuses one query vector from the edge cache across isolates, languages, counts and pages', async () => {
    const { bundle, ids } = manyFaces(100);
    const stored = new Map<string, Response>();
    vi.stubGlobal('caches', { default: {
      match: async (req: Request) => stored.get(req.url)?.clone(),
      put: async (req: Request, res: Response) => void stored.set(req.url, res),
    } });
    try {
      const run = vi.fn(async () => ({ data: [{ embedding: makeBasisVector(0, 8) }] }));
      const { ctx, flush } = createMockCtx();
      const isolate = (request: Request, env: KaoriEnv = {}) => createApp(bundle).fetch(request, env, ctx);
      const first = await isolate(new Request('http://kaori.test/v1/search?q=warm&lang=ko&limit=3'), { AI: { run } });
      expect(first.headers.get('X-Cache')).toBe('MISS');
      await flush();
      expect([...stored.keys()]).toEqual([
        `http://kaori.test/_cache/v1/vector?v=${bundle.manifest.bundle_version}&q=warm`,
      ]);
      const other = await isolate(new Request('http://kaori.test/v1/search?q=warm&lang=en&limit=40'));
      expect(other.headers.get('X-Cache')).toBe('HIT');
      expect(SearchResponseSchema.parse(await other.json()).results.map((row) => row.id)).toEqual(ids.slice(0, 40));
      const page = await isolate(raycastRequest('q=warm&cursor=semantic:80'));
      expect(RaycastResponseSchema.parse(await page.json()).sections[0]!.items.map((row) => row.id)).toEqual(ids.slice(80));

      const [key] = stored.keys();
      stored.set(key!, new Response(new Uint8Array(3)));
      const damaged = await isolate(new Request('http://kaori.test/v1/search?q=warm'));
      expect(damaged.headers.get('X-Kaori-Mode')).toBe('lexical-fallback');
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reserves the Raycast route for requests with its header, which other sites cannot send', async () => {
    const app = createApp(createTestBundle());
    const denied = await app.fetch(new Request('http://kaori.test/v1/raycast?q=thanks'), {});
    expect(denied.status).toBe(403);
    expect(denied.headers.get('Cache-Control')).toBe('no-store');
    const preflight = await app.fetch(new Request('http://kaori.test/v1/raycast', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://example.com', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-kaori-client',
      },
    }), {});
    expect(preflight.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).not.toContain('x-kaori-client');

    const missing = await app.fetch(raycastRequest('q=zzzzqqqq'), {});
    expect(missing.headers.get('Cache-Control')).toBe('no-store');
    expect(RaycastResponseSchema.parse(await missing.json()).sections).toEqual([]);
  });

  it('uses the serving origin for edge keys without carrying over request parameters', () => {
    const key = buildEdgeCacheRequest('https://my.host:9443/v1/search?extra=1', 'v2', 'a & b');
    expect(key.url).toBe('https://my.host:9443/_cache/v1/vector?v=v2&q=a+%26+b');
  });

  it('runs pure-vector semantic search across both {input} and {text} models and caches HITs', async () => {
    const aiRun = vi.fn(async () => ({ data: [{ index: 0, object: 'embedding', embedding: makeBasisVector(0) }] }));
    const app = createApp(createTestBundle({ inputField: 'input', queryInstruction: 'task: search result | query: ' }));
    const env: KaoriEnv = { AI: { run: aiRun } };

    const first = await app.fetch(new Request('http://kaori.test/v1/search?q=Warm%20Thanks&limit=3&lang=en'), env);
    expect(first.headers.get('X-Cache')).toBe('MISS');
    expect(first.headers.get('X-Kaori-Mode')).toBe('semantic');
    const body = SearchResponseSchema.parse(await first.json());
    expect(body.results[0]?.id).toBe('kao_0001');
    expect(body.results[0]?.tags[0]).toBe('thanks');
    expect(body.results[0]?.caption).toBe('Warm cat smile expressing thanks');
    expect(aiRun).toHaveBeenCalledWith(TEST_MODEL, { input: ['task: search result | query: warm thanks'] });

    const second = await app.fetch(new Request('http://kaori.test/v1/search?q=%20WARM%09thanks%20&limit=3&lang=en'), env);
    expect(second.headers.get('X-Cache')).toBe('HIT');
    expect(aiRun).toHaveBeenCalledTimes(1);

    // Works seamlessly with a different model/dims/input_field ('text') via manifest alone
    const bgeRun = vi.fn(async () => ({ data: [makeBasisVector(3, 1024)] }));
    const bgeApp = createApp(createTestBundle({ model: '@cf/baai/bge-m3', inputField: 'text', dims: 1024 }));
    const esRes = await bgeApp.fetch(new Request('http://kaori.test/v1/search?q=aprobado&limit=1&lang=es'), { AI: { run: bgeRun } });
    const esBody = SearchResponseSchema.parse(await esRes.json());
    expect(esBody.results[0]?.id).toBe('kao_0004');
    expect(esBody.results[0]?.tags[0]).toBe('aprobado');
    expect(bgeRun).toHaveBeenCalledWith('@cf/baai/bge-m3', { text: ['aprobado'] });

    // Manifest-configured exact_tag_boost breaks close cosine ties only on literal tag equality
    const tieVec = new Array<number>(TEST_DIMS).fill(0);
    tieVec[1] = 0.72; // kao_0002 (no 'ㄱㅅ' tag) slightly closer in raw cosine
    tieVec[0] = 0.7;  // kao_0001 (has literal 'ㄱㅅ' tag)
    const tieAi = { AI: { run: vi.fn(async () => ({ data: [{ embedding: tieVec }] })) } };
    const unboosted = SearchResponseSchema.parse(
      await (await createApp(createTestBundle({ exactTagBoost: 0 })).fetch(new Request(`http://kaori.test/v1/search?q=${encodeURIComponent('ㄱㅅ')}&limit=2`), tieAi)).json(),
    );
    expect(unboosted.results[0]?.id).toBe('kao_0002');
    const boosted = SearchResponseSchema.parse(
      await (await createApp(createTestBundle({ exactTagBoost: 0.05 })).fetch(new Request(`http://kaori.test/v1/search?q=${encodeURIComponent('ㄱㅅ')}&limit=2`), tieAi)).json(),
    );
    expect(boosted.results[0]?.id).toBe('kao_0001');
    const phrase = SearchResponseSchema.parse(
      await (await createApp(createTestBundle({ exactTagBoost: 0.05 })).fetch(new Request(`http://kaori.test/v1/search?q=${encodeURIComponent('정말 ㄱㅅ해요')}&limit=2`), tieAi)).json(),
    );
    expect(phrase.results[0]?.id).toBe('kao_0002');
  });

  it('serves zh-hans / zh-hant tags for Chinese locale aliases, and Traditional queries match without AI', async () => {
    const app = createApp(createTestBundle());
    const search = async (q: string, lang: string) =>
      SearchResponseSchema.parse(await (await app.fetch(new Request(`http://kaori.test/v1/search?q=${encodeURIComponent(q)}&limit=1&lang=${lang}`), {})).json());
    const hant = await search('謝謝', 'zh-TW');
    expect(hant.mode).toBe('lexical-fallback');
    expect(hant.results[0]?.id).toBe('kao_0001');
    expect(hant.results[0]?.tags.slice(0, 2)).toEqual(['謝謝', '感恩']);
    expect(hant.results[0]?.caption).toBe('Warm cat smile expressing thanks');
    expect((await search('谢谢', 'zh-CN')).results[0]?.tags[0]).toBe('谢谢');
  });

  it('extracts vectors across all Workers AI and OpenAI response shapes', () => {
    expect(extractEmbeddingVector([1, 2, 3])).toEqual([1, 2, 3]);
    expect(extractEmbeddingVector([[1, 2, 3]])).toEqual([1, 2, 3]);
    expect(extractEmbeddingVector({ data: [[4, 5, 6]] })).toEqual([4, 5, 6]);
    expect(extractEmbeddingVector({ data: [{ embedding: [9, 8, 7] }] })).toEqual([9, 8, 7]);
    expect(extractEmbeddingVector({ result: { data: [[7, 8, 9]] } })).toEqual([7, 8, 9]);
    expect(extractEmbeddingVector({ result: { data: [{ embedding: [3, 2, 1] }] } })).toEqual([3, 2, 1]);
    expect(() => extractEmbeddingVector({ nope: true })).toThrow();
  });

  it('throttles per-IP misses to HTTP 200 lexical-fallback while cached HITs consume zero quota', async () => {
    const aiRun = vi.fn(async () => ({ data: [{ embedding: makeBasisVector(1) }] }));
    const app = createApp(createTestBundle(), { missLimitPerMin: 2 });
    const env: KaoriEnv = { AI: { run: aiRun } };
    const ipA = { 'cf-connecting-ip': '203.0.113.10' };

    await app.fetch(new Request('http://kaori.test/v1/search?q=happy', { headers: ipA }), env);
    await app.fetch(new Request('http://kaori.test/v1/search?q=smile', { headers: ipA }), env);
    const hit = await app.fetch(new Request('http://kaori.test/v1/search?q=HAPPY', { headers: ipA }), env);
    expect(hit.headers.get('X-Cache')).toBe('HIT');
    expect(aiRun).toHaveBeenCalledTimes(2);

    // 3rd miss uses data-driven lexical fallback (slang & inflections match without AI!)
    const throttled = await app.fetch(new Request(`http://kaori.test/v1/search?q=${encodeURIComponent('ㄱㅅ')}`, { headers: ipA }), env);
    expect(throttled.status).toBe(200);
    expect(throttled.headers.get('X-Kaori-Mode')).toBe('lexical-fallback');
    expect(throttled.headers.get('Cache-Control')).toBe('no-store');
    expect(SearchResponseSchema.parse(await throttled.json()).results[0]?.id).toBe('kao_0001');
    const inflected = await app.fetch(new Request(`http://kaori.test/v1/search?q=${encodeURIComponent('피곤해죽겠다')}`, { headers: ipA }), env);
    expect(inflected.headers.get('X-Kaori-Mode')).toBe('lexical-fallback');
    expect(SearchResponseSchema.parse(await inflected.json()).results[0]?.id).toBe('kao_0005');
    expect(aiRun).toHaveBeenCalledTimes(2);
  });

  it('shares one AI call while localizing and limiting each concurrent response independently', async () => {
    let resolve!: (value: unknown) => void;
    const delayed = new Promise(resolveRequest => { resolve = resolveRequest; });
    const run = vi.fn(() => delayed);
    const app = createApp(createTestBundle(), { missLimitPerMin: 1 });
    const search = (lang: string, limit: number) =>
      app.fetch(new Request(`http://kaori.test/v1/search?q=thanks&lang=${lang}&limit=${limit}`), { AI: { run } });
    const requests = Array.from({ length: 8 }, (_, i) => search(i % 2 ? 'ko' : 'en', i % 3 + 1));
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    resolve({ data: [makeBasisVector(0)] });
    const responses = await Promise.all(requests);
    expect(responses.filter(r => r.headers.get('X-Cache') === 'MISS')).toHaveLength(1);
    for (const [i, response] of responses.entries()) {
      const data = SearchResponseSchema.parse(await response.json());
      expect(data.mode).toBe('semantic');
      expect(data.results).toHaveLength(i % 3 + 1);
      expect(data.results[0]?.tags[0]).toBe(i % 2 ? '감사' : 'thanks');
    }
    const extra = await search('ja', 6);
    expect(SearchResponseSchema.parse(await extra.json()).results[0]?.tags[0]).toBe('ありがとう');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('returns keyword hits after an AI timeout and permits a fresh retry', async () => {
    const app = createApp(createTestBundle(), { aiTimeoutMs: 10 });
    const run = vi.fn<() => Promise<unknown>>()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue({ data: [makeBasisVector(0)] });
    const search = () => app.fetch(new Request('http://kaori.test/v1/search?q=thanks'), { AI: { run } });
    const slow = await search();
    expect(slow.headers.get('X-Kaori-Mode')).toBe('lexical-fallback');
    expect(slow.headers.get('Cache-Control')).toBe('no-store');
    expect(SearchResponseSchema.parse(await slow.json()).results[0]?.id).toBe('kao_0001');
    expect((await search()).headers.get('X-Kaori-Mode')).toBe('semantic');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('degrades gracefully when AI throws without poisoning cache, and handles prototype keys safely', async () => {
    const flakyRun = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('Neurons exhausted'))
      .mockResolvedValue({ data: [{ embedding: makeBasisVector(3) }] });
    const app = createApp(createTestBundle());
    const rErr = await app.fetch(new Request('http://kaori.test/v1/search?q=lgtm'), { AI: { run: flakyRun } });
    expect(rErr.headers.get('X-Kaori-Mode')).toBe('lexical-fallback');
    const rOk = await app.fetch(new Request('http://kaori.test/v1/search?q=lgtm'), { AI: { run: flakyRun } });
    expect(rOk.headers.get('X-Kaori-Mode')).toBe('semantic');

    for (const q of ['constructor', '__proto__', 'toString', 'js constructor error']) {
      const r = await app.fetch(new Request(`http://kaori.test/v1/search?q=${encodeURIComponent(q)}`), { AI: { run: flakyRun } });
      expect(r.status).toBe(200);
      const cold = await createApp(createTestBundle()).fetch(new Request(`http://kaori.test/v1/search?q=${encodeURIComponent(q)}`), {});
      expect(cold.status).toBe(200);
    }
  });

  it('short-circuits sensitive PII/secret queries (0 AI calls, 0 cache, 0 telemetry, no-store)', async () => {
    const aiRun = vi.fn(async () => ({ data: [{ embedding: makeBasisVector(0) }] }));
    const points: AnalyticsEngineDataPointLike[] = [];
    const env: KaoriEnv = { AI: { run: aiRun }, TELEMETRY: { writeDataPoint: (p) => p && points.push(p) } };
    const app = createApp(createTestBundle());
    const { ctx, flush } = createMockCtx();

    for (const secret of [
      'SK-1234567890ABCDEF1234',
      'GHP_1234567890ABCDEF123456',
      'sk_live_1234567890abcdef',
      'xoxe-2-123456-abcdef1234',
      'alice@secret.example.com',
      '테스트@example.invalid',
      '(010) 0000-0000',
      '+821000000000',
      '02-1234-5678',
      '+82-10-1234-5678',
      'foo\x00sk-\x001234567890abcdef',
      'sk-\u200b1234567890abcdef1234',
      'sk-\n1234567890abcdef1234',
      '\x0bhello',
    ]) {
      const r = await app.fetch(new Request(`http://kaori.test/v1/search?q=${encodeURIComponent(secret)}`), env, ctx);
      expect(r.status).toBe(200);
      expect(r.headers.get('X-Kaori-Mode')).toBe('lexical-fallback');
      expect(r.headers.get('Cache-Control')).toBe('no-store');
      expect(r.headers.get('X-Cache')).toBe('MISS');
    }
    await flush();
    expect(aiRun).not.toHaveBeenCalled();
    expect(points).toHaveLength(0);
  });

  it.each([['DNT', '1'], ['Sec-GPC', '1'], ['DNT', '1, 1'], ['Sec-GPC', '0, 1']])(
    'respects %s %s on fresh, cached, fallback and copy requests', async (header, value) => {
    const app = createApp(createTestBundle());
    const { ctx, flush } = createMockCtx();
    const writeDataPoint = vi.fn();
    const run = vi.fn(async () => ({ data: [makeBasisVector(0)] }));
    const env = { TELEMETRY: { writeDataPoint }, AI: { run } };
    const headers = { [header]: value };
    const search = () => new Request('http://kaori.test/v1/search?q=thanks', { headers });
    expect((await app.fetch(search(), env, ctx)).status).toBe(200);
    expect((await app.fetch(search(), env, ctx)).status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
    await app.fetch(new Request('http://kaori.test/v1/search?q=happy', { headers }), { TELEMETRY: env.TELEMETRY }, ctx);
    const copy = new Request('http://kaori.test/v1/events/copy', {
      method: 'POST', headers, body: JSON.stringify({ id: 'kao_0001', rank: 1, query: 'thanks' }),
    });
    expect((await app.fetch(copy, env, ctx)).status).toBe(204);
    await flush();
    expect(writeDataPoint).not.toHaveBeenCalled();
    await app.fetch(new Request('http://kaori.test/v1/search?q=thanks'), env, ctx);
    await flush();
    expect(writeDataPoint).toHaveBeenCalledTimes(1);
  });

  it('validates /v1/events/copy (dynamic IDs, 4KB cap, WAE scrubbing, fail-silent D1 fallback)', async () => {
    const points: AnalyticsEngineDataPointLike[] = [];
    const env: KaoriEnv = { TELEMETRY: { writeDataPoint: (p) => p && points.push(p) } };
    const app = createApp(createTestBundle());
    const { ctx, flush } = createMockCtx();

    // Non-kao_xxxx catalog ID works cleanly
    const okCustom = await app.fetch(
      new Request('http://kaori.test/v1/events/copy', {
        method: 'POST',
        body: JSON.stringify({ id: 'custom-cozy-6', rank: 1, query: '  LGTM  ', mode: 'semantic' }),
      }),
      env,
      ctx,
    );
    expect(okCustom.status).toBe(204);

    // Sensitive query returns 204 without writing to telemetry
    await app.fetch(
      new Request('http://kaori.test/v1/events/copy', {
        method: 'POST',
        body: JSON.stringify({ id: 'kao_0001', rank: 1, query: 'SK-1234567890ABCDEF1234' }),
      }),
      env,
      ctx,
    );
    await flush();
    expect(points).toHaveLength(1);
    expect(points[0]?.blobs).toEqual(['copy', 'custom-cozy-6', 'lgtm', 'semantic', '2026.12.08']);

    // Unknown ID -> 400, bad JSON -> 400, >4KB -> 413
    expect((await app.fetch(new Request('http://kaori.test/v1/events/copy', { method: 'POST', body: JSON.stringify({ id: 'kao_9999', rank: 1 }) }), {})).status).toBe(400);
    expect((await app.fetch(new Request('http://kaori.test/v1/events/copy', { method: 'POST', body: '{bad' }), {})).status).toBe(400);
    expect((await app.fetch(new Request('http://kaori.test/v1/events/copy', { method: 'POST', body: JSON.stringify({ id: 'kao_0001', rank: 1, query: 'x'.repeat(5000) }) }), {})).status).toBe(413);

    // D1 fail-silent fallback
    const run = vi.fn(async () => { throw new Error('D1 down'); });
    const stmt: D1PreparedStatementLike = { bind: vi.fn(() => stmt), run };
    const d1Ctx = createMockCtx();
    const d1Res = await app.fetch(
      new Request('http://kaori.test/v1/events/copy', { method: 'POST', body: JSON.stringify({ id: 'kao_0001', rank: 1 }) }),
      { TELEMETRY_DB: { prepare: () => stmt } },
      d1Ctx.ctx,
    );
    expect(d1Res.status).toBe(204);
    await d1Ctx.flush();
    expect(run).toHaveBeenCalledTimes(1);

    // LRU eviction + status bucket helpers
    expect(classifyStatusBucket(0, 0.9)).toBe('zero_hit');
    expect(classifyStatusBucket(3, 0.27)).toBe('zero_hit');
    expect(classifyStatusBucket(3, 0.35)).toBe('low_score');
    expect(classifyStatusBucket(3, 0.5)).toBe('ok');
    expect(classifyStatusBucket(3, 0.63, { zero_hit: 0.64, low_score: 0.7 })).toBe('zero_hit');
    expect(classifyStatusBucket(3, 0.68, { zero_hit: 0.64, low_score: 0.7 })).toBe('low_score');
    expect(classifyStatusBucket(3, 0.72, { zero_hit: 0.64, low_score: 0.7 })).toBe('ok');
    let clock = 0;
    const cache = new LruCache<string>(2, 100, () => clock);
    cache.set('a', '1'); cache.set('b', '2'); cache.get('a'); cache.set('c', '3');
    expect(cache.get('b')).toBeUndefined();
    clock = 200;
    expect(cache.get('a')).toBeUndefined();
  });

  it('returns 404 for removed /v1/random, /v1, and /mcp routes (without ASSETS)', async () => {
    const app = createApp(createTestBundle());
    expect((await app.fetch(new Request('http://kaori.test/v1/random'), { ASSETS: { fetch: vi.fn() } })).status).toBe(404);
    expect((await app.fetch(new Request('http://kaori.test/v1'), { ASSETS: { fetch: vi.fn() } })).status).toBe(404);
    expect((await app.fetch(new Request('http://kaori.test/mcp', { method: 'POST', body: '{}' }), {})).status).toBe(404);
  });

  it('sets CORS headers, nosniff on OPTIONS, and forwards non-API routes to ASSETS', async () => {
    const assetsFetch = vi.fn(async () => new Response('<html>spa</html>', { status: 200 }));
    const app = createApp(createTestBundle());
    const opt = await app.fetch(
      new Request('http://kaori.test/v1/search', { method: 'OPTIONS', headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'GET' } }),
      {},
    );
    expect(opt.status).toBe(204);
    expect(opt.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(opt.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const spa = await app.fetch(new Request('http://kaori.test/'), { ASSETS: { fetch: assetsFetch } });
    expect(spa.status).toBe(200);
    expect(assetsFetch).toHaveBeenCalledTimes(1);
  });

  it('writes search/copy telemetry into D1 migration schema and queries cleanly with telemetry-report.sql', async ({ onTestFinished }) => {
    const here = import.meta.dirname;
    const migrationSql = fs.readFileSync(path.resolve(here, '../migrations/0001_telemetry.sql'), 'utf8');
    const reportSql = fs.readFileSync(path.resolve(here, '../../../tools/factory/telemetry-report.sql'), 'utf8');
    const db = new DatabaseSync(':memory:');
    onTestFinished(() => db.close());
    db.exec(migrationSql);

    const d1: D1DatabaseBinding = {
      prepare(sql: string) {
        let params: unknown[] = [];
        const stmt: D1PreparedStatementLike = {
          bind(...values: unknown[]) { params = values; return stmt; },
          async run() { return db.prepare(sql).run(...(params as SQLInputValue[])); },
        };
        return stmt;
      },
    };

    const app = createApp(createTestBundle());
    const { ctx, flush } = createMockCtx();
    const env: KaoriEnv = { TELEMETRY_DB: d1 };

    for (let i = 0; i < 3; i++) {
      await app.fetch(new Request('http://kaori.test/v1/search?q=unmatchedslang&lang=ko'), env, ctx);
    }
    await app.fetch(new Request('http://kaori.test/v1/search?q=alice@secret.example.com'), env, ctx);
    await app.fetch(
      new Request('http://kaori.test/v1/events/copy', {
        method: 'POST',
        body: JSON.stringify({ id: 'kao_0001', rank: 1, query: '감사', mode: 'semantic' }),
      }),
      env,
      ctx,
    );
    await app.fetch(
      new Request('http://kaori.test/v1/events/copy', {
        method: 'POST',
        body: JSON.stringify({ id: 'kao_0001', rank: 3, query: '고마워', mode: 'semantic' }),
      }),
      env,
      ctx,
    );
    await flush();

    const statements = reportSql
      .split(';')
      .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean);
    expect(statements).toHaveLength(3);

    const summary = db.prepare(statements[0]!).all() as Array<Record<string, unknown>>;
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatchObject({ mode: 'lexical-fallback', status_bucket: 'zero_hit', searches: 3 });

    const gaps = db.prepare(statements[1]!).all() as Array<Record<string, unknown>>;
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ query: 'unmatchedslang', lang: 'ko', status_bucket: 'zero_hit', hits: 3 });

    const copies = db.prepare(statements[2]!).all() as Array<Record<string, unknown>>;
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ kaomoji_id: 'kao_0001', copies: 2, avg_rank: 2 });
    // Fix the report clock so the preceding millisecond falls on the same UTC date.
    const atNoon = statements.map((sql) => db.prepare(sql.replaceAll("'now'", "'2026-12-12T12:00:00.000Z'")));
    db.exec(`
      UPDATE search_events SET created_at = '2026-12-05T12:00:00.000Z';
      UPDATE search_events SET created_at = '2026-12-05T11:59:59.999Z' WHERE id = 1;
      UPDATE copy_events SET created_at = '2026-11-12T12:00:00.000Z';
      UPDATE copy_events SET created_at = '2026-11-12T11:59:59.999Z' WHERE id = 1;
    `);
    expect(atNoon[0]!.get()).toMatchObject({ searches: 2 });
    expect(atNoon[2]!.get()).toMatchObject({ copies: 1, avg_rank: 3 });
    db.exec("UPDATE search_events SET created_at = '2026-11-12T11:59:59.999Z' WHERE id = 1");
    expect(atNoon[1]!.all()).toHaveLength(0);
  });
});

describe('localized display', () => {
  function sample() {
    const bundle = createTestBundle();
    bundle.captions = {
      kao_0001: { ja: 'ハートで感謝する猫', 'zh-hans': '微笑的猫咪比心道谢', 'zh-hant': '微笑的貓咪比心道謝' },
    };
    bundle.catalog[0]!.tags.ja.push('拍手', '現場猫');
    bundle.catalog[0]!.tags['zh-hans']!.push('开心');
    bundle.catalog[0]!.tags['zh-hant']!.push('開心');
    return bundle;
  }

  it.each([
    ['ありがとう', 'ko', 'auto', 'ja'], ['ありがとう', 'ko', 'zh-TW', 'zh-hant'],
    ['谢谢', 'ko', 'auto', 'zh-hans'], ['謝謝', 'ko', 'auto', 'zh-hant'],
    ['我好开心！', 'ko', 'auto', 'zh-hans'], ['我好開心！', 'ko', 'auto', 'zh-hant'],
    ['我好开心', 'ja', 'auto', 'zh-hans'], ['我好開心', 'ja', 'auto', 'zh-hant'],
    ['月曜日', 'zh-TW', 'auto', 'ja'], ['現場猫', 'ko', 'auto', 'ja'],
    ['拍手', 'ja-JP', 'auto', 'ja'], ['拍手', 'zh_HK', 'auto', 'zh-hant'],
    ['拍手', 'en-US', 'auto', 'en'], ['감사', 'ja', 'auto', 'ko'],
    ['猫', 'zh-CN', 'auto', 'zh-hans'], ['雨', 'ko', 'auto', 'ko'],
    ['thanks', 'ja', 'auto', 'en'], ['감사', 'en', 'ja-JP', 'ja'],
    ['💖', 'zh-TW', 'auto', 'zh-hant'], ['', 'ko_KR', 'auto', 'ko'],
  ])('resolves %s on %s with %s to %s without mixing tags', async (q, locale, lang, expected) => {
    const app = createApp(sample());
    const params = new URLSearchParams({ display: 'localized', q, lang, locale, limit: '1' });
    const res = await app.request('/v1/search?' + params, {}, { AI: { run: async () => [makeBasisVector(0)] } });
    const result = SearchResponseSchema.parse(await res.json());
    expect(result.display_lang).toBe(expected);
    const top = result.results[0]!;
    expect(top.tags).toEqual(sample().catalog[0]!.tags[expected]);
    expect(top.category).toBe('grateful');
    expect(top.category_label).toBeTruthy();
    expect(top.caption).toBeTruthy();
  });

  it('shares one ranking and isolates translated and legacy responses, including missing translations', async () => {
    const app = createApp(sample());
    const run = vi.fn(async () => [makeBasisVector(0)]);
    async function search(params: string) {
      const res = await app.request('/v1/search?q=ありがとう&limit=2&' + params, {}, { AI: { run } });
      return SearchResponseSchema.parse(await res.json());
    }
    const legacy = await search('lang=auto');
    const localized = await search('display=localized');
    const tw = await search('lang=zh-TW&display=localized');
    expect(run).toHaveBeenCalledTimes(1);
    expect(legacy).not.toHaveProperty('display_lang');
    expect(legacy.results[0]!.tags).toEqual(['감사', '고마워', 'thanks', 'grateful']);
    expect(localized.results[0]).toMatchObject({ category_label: '感謝', caption: 'ハートで感謝する猫' });
    expect(tw.results[0]).toMatchObject({ tags: ['謝謝', '感恩', '開心'], caption: '微笑的貓咪比心道謝' });
    expect(localized.results[1]).not.toHaveProperty('caption');
    const scores = (rows: typeof localized.results) => rows.map(r => [r.id, r.score]);
    expect(scores(tw.results)).toEqual(scores(legacy.results));
    expect(scores(localized.results)).toEqual(scores(legacy.results));
  });

  it('features only named phrases from the matching release and locale on the empty home request', async () => {
    const bundle = sample();
    bundle.latestMemes = {
      bundle_version: bundle.manifest.bundle_version,
      memes: [
        { locale: 'ko', term: '화이팅', ids: ['stale'] },
        { locale: 'ko', term: '피곤', ids: ['kao_0005', 'kao_0001'] },
        { locale: 'ko', term: '미소', ids: ['kao_0002'] },
      ],
    };
    const app = createApp(bundle);
    const search = async (query: string) => SearchResponseSchema.parse(
      await (await app.request('/v1/search?limit=3&' + query)).json(),
    );
    const home = await search('lang=ko&display=localized&home=1');
    expect(home.results.map(r => r.id)).toEqual(['kao_0005', 'kao_0002', 'kao_0001']);
    expect(home.results.map(r => r.meme)).toEqual(['피곤', '미소', undefined]);
    for (const params of ['lang=ja&display=localized&home=1', 'lang=ko&home=1', 'display=localized&lang=ko']) {
      expect((await search(params)).results[0]!.id).toBe('kao_0001');
    }
    const hit = await search('q=피곤&display=localized&home=1');
    expect(hit.mode).toBe('lexical-fallback');
    expect(hit.results[0]).not.toHaveProperty('meme');
    expect(hit.results[0]!.tags).toEqual(['피곤', '지침', '퇴근']);
    bundle.latestMemes.memes.push(
      { locale: 'ko', term: '신남', ids: ['kao_0003'] }, { locale: 'ko', term: '승인', ids: ['kao_0004'] },
    );
    const raycast = RaycastResponseSchema.parse(await (await app.fetch(raycastRequest('lang=ko'), {})).json());
    expect(raycast.sections.map(({ title, items }) => [title, ...items.map(r => r.id)])).toEqual([
      ['Recently Added Memes', 'kao_0005', 'kao_0002', 'kao_0003'],
      ['Curated', 'kao_0001', 'kao_0004', 'custom-cozy-6'],
    ]);
    bundle.latestMemes.bundle_version = '2020.01.01';
    expect((await search('lang=ko&display=localized&home=1')).results[0]!.id).toBe('kao_0001');
  });
});
