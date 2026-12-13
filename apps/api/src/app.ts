import {
  CopyEventSchema,
  HealthResponseSchema,
  normalizeQuery,
  scrubTelemetryQuery,
  type SearchResponse,
} from '@kaori/contract';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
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
  resultLocale,
  present,
  semanticMatches,
  searchIndex,
  type KaoriBundle,
  type SearchLang,
} from './search.js';
import { recordCopyEvent, recordSearchEvent, type TelemetryEnv } from './telemetry.js';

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
const MAX_RESULTS = 20;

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
  const catalogIds = new Set(bundle.catalog.map((item) => item.id));

  // Share only the computed ranking in an isolate. Headers, locale, result
  // count and telemetry are per request. No Response or stream is reused.
  const lru = new LruCache<Promise<ReturnType<typeof semanticMatches>>>(
    opts.lruMaxEntries ?? DEFAULT_LRU_MAX_ENTRIES, lruTtlMs, now,
  );
  const compute = async (ai: AiBinding, q: string) => {
    const { model, input_field: field = 'text', query_instruction: inst } = bundle.manifest.embedding;
    const response = await ai.run(model, { [field]: [inst + q] });
    return semanticMatches(bundle, extractEmbeddingVector(response), MAX_RESULTS, q);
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

  const executeSearch = async (
    c: AppContext,
    rawQuery: string,
    limit: number,
  ): Promise<{ payload: SearchResponse; cacheHit: boolean; cacheable: boolean }> => {
    const startedAt = now();
    const q = normalizeQuery(rawQuery);
    const requested = c.req.query('lang');
    const localized = c.req.query('display') === 'localized'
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
          results: pickDefaultResults(bundle, limit, display, c.req.query('home') === '1'),
        },
        cacheHit: true,
        cacheable: true,
      };
    }

    // Skip shared caching, telemetry and Workers AI when the input filter flags a query.
    const cacheable = scrubTelemetryQuery(rawQuery) !== null;
    const cacheLang = localized ? `localized:${localized}` : lang;
    const edgeReq = cacheable ? buildEdgeCacheRequest(c.req.url, bundleVersion, cacheLang, limit, q) : null;

    let ranking = cacheable ? lru.get(q) : undefined;
    if (edgeReq && !ranking) {
      const hit = await matchEdgeCache(edgeReq);
      if (hit) {
        logSearch(c, rawQuery, lang, hit, true, startedAt);
        return { payload: hit, cacheHit: true, cacheable: true };
      }
      // Another request may have started the same calculation during the edge lookup.
      ranking = lru.get(q);
    }

    const cacheHit = !!ranking;
    if (!ranking && cacheable && hasAiBinding(c.env) && missLimiter.consume(getClientIp(c.req.raw.headers))) {
      ranking = compute(c.env.AI, q);
      lru.set(q, ranking);
    }
    if (ranking) {
      try {
        const payload: SearchResponse = {
          ...base,
          mode: 'semantic',
          results: present(await within(ranking, opts.aiTimeoutMs ?? 5000), limit, display),
        };
        if (edgeReq && !cacheHit) safeWaitUntil(c, putEdgeCache(edgeReq, payload, edgeCacheMaxAgeSec));
        logSearch(c, rawQuery, lang, payload, cacheHit, startedAt);
        return { payload, cacheHit, cacheable: true };
      } catch {
        lru.deleteIfSame(q, ranking);
      }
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

  app.get('/v1/search', async (c) => {
    const { payload, cacheHit, cacheable } = await executeSearch(
      c, c.req.query('q') ?? '', clampInt(c.req.query('limit'), 10, 1, MAX_RESULTS),
    );
    c.header('X-Cache', cacheHit ? 'HIT' : 'MISS');
    c.header('X-Kaori-Mode', payload.mode);
    c.header('X-Kaori-Bundle', bundleVersion);
    c.header('Cache-Control', payload.mode === 'lexical-fallback' || !cacheable ? 'no-store' : 'public, max-age=300');
    return c.json(payload, 200);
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

    const parsed = CopyEventSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid copy event payload', issues: parsed.error.issues }, 400);
    }
    if (!catalogIds.has(parsed.data.id)) {
      return c.json({ error: `Unknown kaomoji id "${parsed.data.id}"` }, 400);
    }

    if (allowsTelemetry(c)) safeWaitUntil(c, recordCopyEvent(c.env, { ...parsed.data, bundleVersion }));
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
