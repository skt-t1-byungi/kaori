import {
  computeLexicalFallbackScore,
  hasExactTag,
  quantizeInt8,
  scoreAllInt8,
  type CatalogItem,
  type Manifest,
  type RandomResponse,
  type SearchResultItem,
} from '@kaori/contract';

export type SearchLang = string;
export type RandomResultItem = RandomResponse['results'][number];

export interface KaoriBundle {
  manifest: Manifest;
  catalog: CatalogItem[];
  vectors: Int8Array;
}

const DEFAULT_LANG_FALLBACK = ['ko', 'en', 'ja'] as const;

export const parseSearchLang = (raw: string | undefined | null): SearchLang => {
  const clean = raw?.trim().toLowerCase();
  return clean && /^[a-z]{2,8}$/.test(clean) ? clean : 'auto';
};

export function clampInt(
  raw: string | undefined | null,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = raw?.trim() ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

const roundScore = (value: number): number => Math.round(value * 10000) / 10000 || 0;

/** Select compact localized tags (`auto`: 2 KO + 2 EN then backfill; explicit locale first). */
export function selectLocalizedTags(item: CatalogItem, lang: SearchLang, maxTags = 4): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (tags: readonly string[] | undefined, cap: number) => {
    if (!tags) return;
    let added = 0;
    for (const tag of tags) {
      if (out.length >= maxTags || added >= cap) return;
      const key = tag.toLowerCase();
      if (!tag || seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
      added += 1;
    }
  };

  const extraLocales = Object.keys(item.tags);
  if (lang === 'auto') {
    push(item.tags.ko, 2);
    push(item.tags.en, 2);
    for (const k of [...DEFAULT_LANG_FALLBACK, ...extraLocales]) push(item.tags[k], maxTags);
  } else {
    push(item.tags[lang], maxTags);
    for (const k of ['en', 'ko', 'ja', ...extraLocales]) push(item.tags[k], maxTags);
  }
  return out;
}

function asFiniteVec(value: unknown): number[] | null {
  if (value instanceof Float32Array || value instanceof Float64Array) {
    const arr = Array.from(value);
    return arr.length > 0 && arr.every(Number.isFinite) ? arr : null;
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && 'embedding' in value) {
    return asFiniteVec((value as { embedding: unknown }).embedding);
  }
  if (!Array.isArray(value) || value.length === 0) return null;
  if (value.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) return value;
  return asFiniteVec(value[0]);
}

/**
 * Extract a single embedding vector across Workers AI & OpenAI-compatible response shapes:
 * `{ data: number[][] }`, `{ data: [{ embedding }] }`, `{ result: { data } }`, `number[][]`, or `number[]`.
 */
export function extractEmbeddingVector(aiResp: unknown): number[] {
  const rec = typeof aiResp === 'object' && aiResp !== null ? (aiResp as Record<string, unknown>) : null;
  const inner =
    rec && typeof rec.result === 'object' && rec.result !== null
      ? (rec.result as Record<string, unknown>)
      : null;
  const vec = asFiniteVec(aiResp) ?? asFiniteVec(rec?.data) ?? asFiniteVec(inner?.data);
  if (!vec) throw new Error('Unexpected Workers AI embedding response shape');
  return vec;
}

function topK(
  scored: Array<{ item: CatalogItem; score: number }>,
  limit: number,
  lang: SearchLang,
): SearchResultItem[] {
  scored.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
  return scored.slice(0, limit).map(({ item, score }) => ({
    id: item.id,
    text: item.text,
    score: roundScore(score),
    category: item.category,
    tags: selectLocalizedTags(item, lang),
  }));
}

/** `int8` cosine semantic ranking with optional manifest-configured literal exact-tag tie-breaker. */
export function rankSemantic(
  bundle: KaoriBundle,
  queryFloatVec: ArrayLike<number>,
  limit: number,
  lang: SearchLang = 'auto',
  normalizedQuery = '',
): SearchResultItem[] {
  const count = bundle.catalog.length;
  const { dims, quantization, exact_tag_boost = 0 } = bundle.manifest.embedding;
  if (count === 0 || limit <= 0) return [];
  if (bundle.vectors.length < count * dims) {
    throw new Error(`Vector matrix too short: expected ${count * dims} bytes, got ${bundle.vectors.length}`);
  }
  const rawScores = scoreAllInt8(
    quantizeInt8(queryFloatVec, dims, quantization.scale),
    bundle.vectors,
    count,
    dims,
  );
  const boost = normalizedQuery && exact_tag_boost > 0 ? exact_tag_boost : 0;
  return topK(
    bundle.catalog.map((item, i) => ({
      item,
      score: (rawScores[i] ?? 0) + (boost > 0 && hasExactTag(normalizedQuery, item.tags) ? boost : 0),
    })),
    limit,
    lang,
  );
}

/** Language-agnostic lexical fallback when Workers AI is throttled, absent, errors, or skipped for PII. */
export function rankLexicalFallback(
  bundle: KaoriBundle,
  normalizedQuery: string,
  limit: number,
  lang: SearchLang = 'auto',
): SearchResultItem[] {
  if (!normalizedQuery || limit <= 0) return [];
  const scored: Array<{ item: CatalogItem; score: number }> = [];
  for (const item of bundle.catalog) {
    const score = computeLexicalFallbackScore(normalizedQuery, item);
    if (score > 0) scored.push({ item, score: roundScore(score) });
  }
  return topK(scored, limit, lang);
}

function collectRoundRobin(items: readonly CatalogItem[], target: CatalogItem[], limit: number): void {
  const byCat = new Map<string, CatalogItem[]>();
  for (const item of items) {
    const list = byCat.get(item.category);
    if (list) list.push(item);
    else byCat.set(item.category, [item]);
  }
  const buckets = [...byCat.values()];
  for (let depth = 0, added = true; target.length < limit && added; depth++) {
    added = false;
    for (const bucket of buckets) {
      const item = bucket[depth];
      if (!item) continue;
      target.push(item);
      added = true;
      if (target.length >= limit) break;
    }
  }
}

/** Deterministic curated slice for empty queries (`0` AI calls; `wave0a_keep` round-robin first). */
export function pickDefaultResults(
  bundle: KaoriBundle,
  limit: number,
  lang: SearchLang = 'auto',
): SearchResultItem[] {
  if (limit <= 0 || bundle.catalog.length === 0) return [];
  const kept = bundle.catalog.filter((it) => it.source === 'wave0a_keep');
  const rest = bundle.catalog.filter((it) => it.source !== 'wave0a_keep');
  const picked: CatalogItem[] = [];
  collectRoundRobin(kept, picked, limit);
  collectRoundRobin(rest, picked, limit);
  return picked.map((item) => ({
    id: item.id,
    text: item.text,
    score: 1,
    category: item.category,
    tags: selectLocalizedTags(item, lang),
  }));
}

/** Filtered partial Fisher-Yates random sample (`0` AI calls). */
export function pickRandomResults(
  bundle: KaoriBundle,
  category: string | null | undefined,
  limit: number,
  lang: SearchLang = 'auto',
  rng: () => number = Math.random,
): RandomResultItem[] {
  if (limit <= 0 || bundle.catalog.length === 0) return [];
  const targetCat = category?.toLowerCase() ?? null;
  const pool = targetCat ? bundle.catalog.filter((it) => it.category.toLowerCase() === targetCat) : [...bundle.catalog];
  const take = Math.min(limit, pool.length);
  for (let i = 0; i < take; i++) {
    const r = Math.min(0.999999999, Math.max(0, rng()));
    const j = i + Math.floor(r * (pool.length - i));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, take).map((item) => ({
    id: item.id,
    text: item.text,
    category: item.category,
    tags: selectLocalizedTags(item, lang),
  }));
}
