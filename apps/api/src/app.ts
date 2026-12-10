import {
  CopyEventSchema,
  HealthResponseSchema,
  normalizeQuery,
  scrubTelemetryQuery,
  type RandomResponse,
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
import { handleMcpRequest, readBodyLimit } from './mcp.js';
import {
  clampInt,
  extractEmbeddingVector,
  parseSearchLang,
  pickDefaultResults,
  pickRandomResults,
  rankLexicalFallback,
  rankSemantic,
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
  missLimitPerMin?: number;
  missWindowMs?: number;
  rateLimitMaxKeys?: number;
  lruMaxEntries?: number;
  lruTtlMs?: number;
  now?: () => number;
  rng?: () => number;
}

type AppContext = Context<{ Bindings: KaoriEnv }>;
const MAX_COPY_BODY_BYTES = 4 * 1024;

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

export function createApp(
  bundle: KaoriBundle,
  opts: CreateAppOptions = {},
): Hono<{ Bindings: KaoriEnv }> {
  const now = opts.now ?? Date.now;
  const rng = opts.rng ?? Math.random;
  const lruTtlMs = opts.lruTtlMs ?? DEFAULT_LRU_TTL_MS;
  const edgeCacheMaxAgeSec = Math.max(1, Math.floor(lruTtlMs / 1000));
  const bundleVersion = bundle.manifest.bundle_version;
  const catalogIds = new Set(bundle.catalog.map((item) => item.id));
  const categories = [...new Set(bundle.catalog.map((item) => item.category.toLowerCase()))].sort();
  const categorySet = new Set(categories);

  const lru = new LruCache<SearchResponse>(opts.lruMaxEntries ?? DEFAULT_LRU_MAX_ENTRIES, lruTtlMs, now);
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
    safeWaitUntil(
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
    { rawQuery, limit, lang }: { rawQuery: string; limit: number; lang: SearchLang },
  ): Promise<{ payload: SearchResponse; cacheHit: boolean; cacheable: boolean }> => {
    const startedAt = now();
    const q = normalizeQuery(rawQuery);
    if (!q) {
      return {
        payload: {
          query: '',
          mode: 'default',
          bundle_version: bundleVersion,
          results: pickDefaultResults(bundle, limit, lang),
        },
        cacheHit: true,
        cacheable: true,
      };
    }

    // Queries containing PII/secrets, control-char obfuscation, or >64 chars never touch shared cache, telemetry, or Workers AI.
    const cacheable = scrubTelemetryQuery(rawQuery) !== null;
    const cacheKey = `search:${lang}:${limit}:${q}`;
    const edgeReq = cacheable ? buildEdgeCacheRequest(bundleVersion, lang, limit, q) : null;

    if (cacheable) {
      const lruHit = lru.get(cacheKey);
      const hit = lruHit ?? (edgeReq ? await matchEdgeCache(edgeReq) : null);
      if (hit) {
        if (!lruHit) lru.set(cacheKey, hit);
        logSearch(c, rawQuery, lang, hit, true, startedAt);
        return { payload: hit, cacheHit: true, cacheable: true };
      }
    }

    if (cacheable && hasAiBinding(c.env) && missLimiter.consume(getClientIp(c.req.raw.headers))) {
      try {
        const { model, input_field: field = 'text', query_instruction: inst } = bundle.manifest.embedding;
        const aiResp = await c.env.AI.run(model, { [field]: [inst ? `${inst}${q}` : q] });
        const payload: SearchResponse = {
          query: q,
          mode: 'semantic',
          bundle_version: bundleVersion,
          results: rankSemantic(bundle, extractEmbeddingVector(aiResp), limit, lang, q),
        };
        lru.set(cacheKey, payload);
        if (edgeReq) safeWaitUntil(c, putEdgeCache(edgeReq, payload, edgeCacheMaxAgeSec));
        logSearch(c, rawQuery, lang, payload, false, startedAt);
        return { payload, cacheHit: false, cacheable: true };
      } catch {
        // Degrade gracefully to lexical fallback on Workers AI or vector errors.
      }
    }

    const fallback: SearchResponse = {
      query: q,
      mode: 'lexical-fallback',
      bundle_version: bundleVersion,
      results: rankLexicalFallback(bundle, q, limit, lang),
    };
    logSearch(c, rawQuery, lang, fallback, false, startedAt);
    return { payload: fallback, cacheHit: false, cacheable: false };
  };

  const executeRandom = (params: { category: string | null; limit: number; lang: SearchLang }): RandomResponse => ({
    category: params.category,
    bundle_version: bundleVersion,
    results: pickRandomResults(bundle, params.category, params.limit, params.lang, rng),
  });

  const app = new Hono<{ Bindings: KaoriEnv }>();
  const publicCors = cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Accept', 'Mcp-Session-Id', 'MCP-Protocol-Version'],
    exposeHeaders: ['X-Cache', 'X-Kaori-Mode', 'X-Kaori-Bundle', 'Allow'],
    maxAge: 86400,
  });

  for (const path of ['/v1', '/v1/*', '/mcp', '/mcp/*']) {
    app.use(path, async (c, next) => {
      await next();
      c.header('X-Content-Type-Options', 'nosniff');
    });
    app.use(path, publicCors);
  }

  app.get('/v1/search', async (c) => {
    const { payload, cacheHit, cacheable } = await executeSearch(c, {
      rawQuery: c.req.query('q') ?? '',
      limit: clampInt(c.req.query('limit'), 10, 1, 20),
      lang: parseSearchLang(c.req.query('lang')),
    });
    c.header('X-Cache', cacheHit ? 'HIT' : 'MISS');
    c.header('X-Kaori-Mode', payload.mode);
    c.header('X-Kaori-Bundle', bundleVersion);
    c.header('Cache-Control', payload.mode === 'lexical-fallback' || !cacheable ? 'no-store' : 'public, max-age=300');
    return c.json(payload, 200);
  });

  app.get('/v1/random', (c) => {
    const rawCat = c.req.query('category')?.trim() ?? '';
    const category = rawCat ? rawCat.toLowerCase() : null;
    c.header('X-Kaori-Bundle', bundleVersion);
    c.header('Cache-Control', 'no-store');
    if (category && !categorySet.has(category)) {
      return c.json({ error: `Unknown category "${rawCat}"`, allowed: categories }, 400);
    }
    return c.json(
      executeRandom({
        category,
        limit: clampInt(c.req.query('limit'), 5, 1, 20),
        lang: parseSearchLang(c.req.query('lang')),
      }),
      200,
    );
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

    safeWaitUntil(c, recordCopyEvent(c.env, { ...parsed.data, bundleVersion }));
    c.header('X-Kaori-Bundle', bundleVersion);
    return c.body(null, 204);
  });

  app.all('/mcp', (c) =>
    handleMcpRequest(c.req.raw, {
      bundle,
      categories,
      categorySet,
      executeSearch: (params) => executeSearch(c, params),
      executeRandom,
    }),
  );

  app.notFound((c) => {
    const pathname = new URL(c.req.url).pathname;
    if (!pathname.startsWith('/v1/') && pathname !== '/v1' && !pathname.startsWith('/mcp/')) {
      if (typeof c.env?.ASSETS?.fetch === 'function') return c.env.ASSETS.fetch(c.req.raw);
    }
    c.header('X-Content-Type-Options', 'nosniff');
    return c.json({ error: 'Not Found' }, 404);
  });

  return app;
}
