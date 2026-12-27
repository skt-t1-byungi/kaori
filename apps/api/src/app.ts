import {
  BROWSE_PAGE_SIZE,
  BrowseCopyEventSchema,
  CopyEventSchema,
  HealthResponseSchema,
  TAXONOMY_VERSION,
  normalizeQuery,
  quantizeInt8,
  scrubTelemetryQuery,
  type RaycastResponse,
  type SearchMode,
  type SearchResponse,
} from '@kaori/contract';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { createBrowse } from './browse.js';
import {
  DEFAULT_LRU_MAX_ENTRIES,
  DEFAULT_LRU_TTL_MS,
  DEFAULT_MISS_LIMIT_PER_MIN,
  DEFAULT_MISS_WINDOW_MS,
  DEFAULT_RATE_LIMIT_MAX_KEYS,
  LruCache,
  SlidingWindowRateLimiter,
  buildEdgeCacheRequest,
  getClientIp,
  matchEdgeCache,
  putEdgeCache,
} from './cache.js';
import {
  clampInt,
  extractEmbeddingVector,
  parseSearchLang,
  pickDefaultResults,
  rankLexicalFallback,
  rankPacked,
  resultLocale,
  searchIndex,
  type KaoriBundle,
  type SearchLang,
} from './search.js';
import { recordBrowseEvent, recordCopyEvent, recordSearchEvent, type TelemetryEnv } from './telemetry.js';

export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface KaoriEnv extends TelemetryEnv {
  AI?: AiBinding;
  ASSETS?: AssetsBinding;
}

export interface CreateAppOptions {
  aiTimeoutMs?: number;
  missLimitPerMin?: number;
  missWindowMs?: number;
  rateLimitMaxKeys?: number;
  lruMaxEntries?: number;
  lruTtlMs?: number;
  now?: () => number;
}

type AppContext = Context<{ Bindings: KaoriEnv }>;
const MAX_COPY_BODY_BYTES = 4 * 1024;
const MAX_RESULTS = 40;
const RAYCAST_MEMES = 3;
/** Matches past this point are mostly off topic. The opening list has no ranking to run out of, so it keeps going. */
const RAYCAST_MATCHES = 200;
const RAYCAST_TITLES: Record<SearchMode, string> = {
  default: 'Curated', semantic: 'Semantic', 'lexical-fallback': 'Lexical Fallback',
};
const RAYCAST_CURSOR = /^(default|semantic|lexical-fallback):(\d{1,5})$/;

/** Stream-read a request body as UTF-8, returning `null` if byte length exceeds `maxBytes`. */
async function readBodyLimit(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > maxBytes) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return out + decoder.decode();
      if ((total += value.byteLength) > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      out += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function safeWaitUntil(c: AppContext, task: Promise<unknown>): void {
  const guarded = task.catch(() => undefined);
  try {
    c.executionCtx.waitUntil(guarded);
  } catch {
    void guarded;
  }
}

const hasAiBinding = (env: KaoriEnv | undefined): env is KaoriEnv & { AI: AiBinding } =>
  typeof env?.AI?.run === 'function';

const allowsTelemetry = (c: AppContext) =>
  !c.req.queries('dnt')?.includes('1') &&
  !['DNT', 'Sec-GPC'].some(name => c.req.header(name)?.split(',').some(value => value.trim() === '1'));

async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Search timed out')), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export function createApp(
  bundle: KaoriBundle,
  opts: CreateAppOptions = {},
): Hono<{ Bindings: KaoriEnv }> {
  const now = opts.now ?? Date.now;
  const lruTtlMs = opts.lruTtlMs ?? DEFAULT_LRU_TTL_MS;
  const edgeCacheMaxAgeSec = Math.max(1, Math.floor(lruTtlMs / 1000));
  const bundleVersion = bundle.manifest.bundle_version;
  searchIndex(bundle.catalog);
  const browse = bundle.manifest.taxonomy_version === TAXONOMY_VERSION ? createBrowse(bundle) : undefined;
  const catalogIds = new Set(bundle.catalog.map((item) => item.id));

  // Share only the query vector. Ranking it is cheap, so headers, locale, result
  // count, page and telemetry stay per request. No Response or stream is reused.
  const lru = new LruCache<Promise<Int8Array>>(
    opts.lruMaxEntries ?? DEFAULT_LRU_MAX_ENTRIES, lruTtlMs, now,
  );
  const { dims } = bundle.manifest.embedding;
  const embed = async (ai: AiBinding, q: string) => {
    const { model, input_field: field = 'text', query_instruction: inst, quantization } = bundle.manifest.embedding;
    const response = await ai.run(model, { [field]: [inst + q] });
    return quantizeInt8(extractEmbeddingVector(response), dims, quantization.scale);
  };
  const missLimiter = new SlidingWindowRateLimiter(
    opts.missLimitPerMin ?? DEFAULT_MISS_LIMIT_PER_MIN,
    opts.missWindowMs ?? DEFAULT_MISS_WINDOW_MS,
    opts.rateLimitMaxKeys ?? DEFAULT_RATE_LIMIT_MAX_KEYS,
    now,
  );

  const logSearch = (
    c: AppContext,
    rawQuery: string,
    lang: SearchLang,
    payload: SearchResponse,
    cacheHit: boolean,
    startedAt: number,
  ) =>
    allowsTelemetry(c) && safeWaitUntil(
      c,
      recordSearchEvent(c.env, {
        query: rawQuery,
        mode: payload.mode,
        lang,
        bundleVersion,
        cacheHit,
        resultCount: payload.results.length,
        topScore: payload.results[0]?.score ?? 0,
        latencyMs: Math.max(0, now() - startedAt),
        thresholds: payload.mode === 'semantic' ? bundle.manifest.embedding.score_thresholds : undefined,
      }),
    );

  const withVector = async <T>(c: AppContext, rawQuery: string, q: string, rank: (packed: Int8Array) => T) => {
    if (!q || scrubTelemetryQuery(rawQuery) === null) return;
    const edgeReq = buildEdgeCacheRequest(c.req.url, bundleVersion, q);

    let vector = lru.get(q);
    if (!vector) {
      const hit = await matchEdgeCache(edgeReq, dims);
      // Another request may have started the same calculation during the edge lookup.
      vector = lru.get(q);
      if (hit && !vector) {
        vector = Promise.resolve(hit);
        lru.set(q, vector);
      }
    }

    const cacheHit = !!vector;
    if (!vector && hasAiBinding(c.env) && missLimiter.consume(getClientIp(c.req.raw.headers))) {
      vector = embed(c.env.AI, q);
      lru.set(q, vector);
    }
    if (vector) {
      try {
        const packed = await within(vector, opts.aiTimeoutMs ?? 5000);
        const value = rank(packed);
        if (!cacheHit) safeWaitUntil(c, putEdgeCache(edgeReq, packed, edgeCacheMaxAgeSec));
        return { value, cacheHit };
      } catch {
        lru.deleteIfSame(q, vector);
      }
    }
  };

  const executeSearch = async (
    c: AppContext,
    rawQuery: string,
    limit: number,
    { localize, home, lexicalOnly = false }: { localize: boolean; home: boolean; lexicalOnly?: boolean },
  ): Promise<{ payload: SearchResponse; cacheHit: boolean; cacheable: boolean }> => {
    const startedAt = now();
    const q = normalizeQuery(rawQuery);
    const requested = c.req.query('lang');
    const localized = localize
      ? resultLocale(bundle.catalog, q, requested, c.req.query('locale'))
      : undefined;
    const lang = localized ?? parseSearchLang(requested);
    const display = localized ? { lang: localized, captions: bundle.captions } : lang;
    const base = { query: q, bundle_version: bundleVersion, display_lang: localized };
    if (!q) {
      return {
        payload: {
          ...base,
          mode: 'default',
          results: pickDefaultResults(bundle, limit, display, home),
        },
        cacheHit: true,
        cacheable: true,
      };
    }

    const ranked = lexicalOnly ? undefined : await withVector(c, rawQuery, q, packed => rankPacked(bundle, packed, limit, display, q));
    if (ranked) {
      const { value: results, cacheHit } = ranked;
      const payload: SearchResponse = { ...base, mode: 'semantic', results };
      logSearch(c, rawQuery, lang, payload, cacheHit, startedAt);
      return { payload, cacheHit, cacheable: true };
    }

    const fallback: SearchResponse = {
      ...base,
      mode: 'lexical-fallback',
      results: rankLexicalFallback(bundle, q, limit, display),
    };
    logSearch(c, rawQuery, lang, fallback, false, startedAt);
    return { payload: fallback, cacheHit: false, cacheable: false };
  };

  const app = new Hono<{ Bindings: KaoriEnv }>();
  const publicCors = cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Accept', 'DNT', 'Sec-GPC'],
    exposeHeaders: ['X-Cache', 'X-Kaori-Mode', 'X-Kaori-Bundle'],
    maxAge: 86400,
  });

  for (const path of ['/v1', '/v1/*']) {
    app.use(path, async (c, next) => {
      await next();
      c.header('X-Content-Type-Options', 'nosniff');
    });
    app.use(path, publicCors);
  }

  const setSearchHeaders = (
    c: AppContext, { payload, cacheHit, cacheable }: Awaited<ReturnType<typeof executeSearch>>,
  ) => {
    c.header('X-Cache', cacheHit ? 'HIT' : 'MISS');
    c.header('X-Kaori-Mode', payload.mode);
    c.header('X-Kaori-Bundle', bundleVersion);
    c.header('Cache-Control', payload.mode === 'lexical-fallback' || !cacheable ? 'no-store' : 'public, max-age=300');
  };

  app.get('/v1/search', async (c) => {
    const search = await executeSearch(
      c, c.req.query('q') ?? '', clampInt(c.req.query('limit'), 10, 1, MAX_RESULTS),
      { localize: c.req.query('display') === 'localized', home: c.req.query('home') === '1' },
    );
    setSearchHeaders(c, search);
    return c.json(search.payload, 200);
  });

  for (const path of ['/v1/categories', '/v1/browse']) {
    app.get(path, async c => {
      // Only the vector is shared. A response carries language, filters and version-specific cursors.
      c.header('Cache-Control', 'no-store');
      c.header('X-Kaori-Bundle', bundleVersion);
      if (!browse) return c.json({ error: 'Catalog does not support browsing' }, 503);
      const params = new URL(c.req.url).searchParams;
      const result = await browse(params, path === '/v1/categories', (raw, q, rank) => withVector(c, raw, q, rank));
      if (result.status !== 200) return c.json({ error: result.error }, result.status);
      c.header('X-Cache', result.cacheHit ? 'HIT' : 'MISS');
      c.header('X-Kaori-Mode', result.mode);
      if (c.req.method === 'GET' && 'event' in result && result.event && allowsTelemetry(c)) {
        safeWaitUntil(c, recordBrowseEvent(c.env, result.event));
      }
      return c.json(result.payload, 200);
    });
  }

  // Extension updates wait for Store review, so page size, grouping, titles and the end of the list are decided here.
  // The header is not a secret. Leaving it out of the CORS list keeps other sites' pages from using this route.
  app.get('/v1/raycast', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.header('X-Kaori-Client') !== 'raycast') {
      return c.json({ error: 'Reserved for the Kaori Raycast extension. Use /v1/search instead.' }, 403);
    }
    const cursor = c.req.query('cursor');
    const [, startedAs, start = '0'] = RAYCAST_CURSOR.exec(cursor ?? '') ?? [];
    if (cursor && !startedAs) return c.json({ error: 'Invalid cursor' }, 400);

    const offset = Number(start);
    const end = offset + MAX_RESULTS;
    const find = (limit: number, home: boolean) => executeSearch(c, c.req.query('q') ?? '', limit, {
      localize: true, home, lexicalOnly: startedAs === 'lexical-fallback',
    });
    // One extra row shows whether another page follows. The memes are taken out of the picks below.
    const search = await find(end + RAYCAST_MEMES + 1, false);
    const { mode, results } = search.payload;
    // Semantic and keyword results have different orders, so a list must finish the way it started.
    if (startedAs && startedAs !== mode) return c.json({ error: 'Could not continue this list' }, 503);

    const memes = mode === 'default'
      ? (await find(RAYCAST_MEMES, true)).payload.results.filter((row) => row.meme)
      : [];
    const rows = results.filter((row) => !memes.some((meme) => meme.id === row.id))
      .slice(0, mode === 'default' ? undefined : RAYCAST_MATCHES);
    const sections = [
      { title: 'Recently Added Memes', items: offset ? [] : memes },
      { title: RAYCAST_TITLES[mode], items: rows.slice(offset, end) },
    ].filter(({ items }) => items.length);
    setSearchHeaders(c, search);
    return c.json({
      mode, bundle_version: bundleVersion, sections, next: rows.length > end ? `${mode}:${end}` : undefined,
    } satisfies RaycastResponse, 200);
  });

  app.get('/v1/health', (c) => {
    c.header('X-Kaori-Bundle', bundleVersion);
    c.header('Cache-Control', 'no-store');
    return c.json(
      HealthResponseSchema.parse({
        status: 'ok',
        bundle_version: bundleVersion,
        count: bundle.catalog.length,
        model: bundle.manifest.embedding.model,
        dims: bundle.manifest.embedding.dims,
        ai_binding: hasAiBinding(c.env),
      }),
      200,
    );
  });

  app.post('/v1/events/copy', async (c) => {
    let rawBody: unknown;
    try {
      const text = await readBodyLimit(c.req.raw, MAX_COPY_BODY_BYTES);
      if (text === null) return c.json({ error: `Payload Too Large (max ${MAX_COPY_BODY_BYTES} bytes)` }, 413);
      rawBody = JSON.parse(text);
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const schema = rawBody && typeof rawBody === 'object' && 'surface' in rawBody
      ? BrowseCopyEventSchema : CopyEventSchema;
    const parsed = schema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid copy event payload', issues: parsed.error.issues }, 400);
    }
    if (!catalogIds.has(parsed.data.id)) {
      return c.json({ error: `Unknown kaomoji id "${parsed.data.id}"` }, 400);
    }

    if ('surface' in parsed.data) {
      if (!browse) return c.json({ error: 'Catalog does not support browsing' }, 503);
      const { page, position } = parsed.data;
      if ((page - 1) * BROWSE_PAGE_SIZE + position > bundle.catalog.length) {
        return c.json({ error: 'Invalid browse position' }, 400);
      }
      if (allowsTelemetry(c)) safeWaitUntil(c, recordBrowseEvent(c.env, { ...parsed.data, bundleVersion }));
    } else if (allowsTelemetry(c)) {
      safeWaitUntil(c, recordCopyEvent(c.env, { ...parsed.data, bundleVersion }));
    }
    c.header('X-Kaori-Bundle', bundleVersion);
    return c.body(null, 204);
  });

  app.notFound((c) => {
    const pathname = new URL(c.req.url).pathname;
    if (!pathname.startsWith('/v1/') && pathname !== '/v1') {
      if (typeof c.env?.ASSETS?.fetch === 'function') return c.env.ASSETS.fetch(c.req.raw);
    }
    c.header('X-Content-Type-Options', 'nosniff');
    return c.json({ error: 'Not Found' }, 404);
  });

  return app;
}
