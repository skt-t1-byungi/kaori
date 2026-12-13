import {
  chineseScript,
  compareCatalogIds,
  createSearchIndex,
  quantizeInt8,
  scoreAllInt8,
  splitCaption,
  type CatalogItem,
  type Manifest,
  type SearchResultItem,
} from '@kaori/contract';

export type SearchLang = string;

/** Caption half shown as the web tooltip: Korean for `ko`/`auto`, English for every other locale. */
export function localizedCaption(item: CatalogItem, lang: SearchLang): string {
  const { ko, en } = splitCaption(item.caption);
  return lang === 'ko' || lang === 'auto' ? ko : en.replace(/^[a-z]/, initial => initial.toUpperCase());
}

export interface KaoriBundle {
  manifest: Manifest;
  catalog: CatalogItem[];
  vectors: Int8Array;
  scorePacked?: (query: Int8Array) => Float32Array;
}

const DEFAULT_LANG_FALLBACK = ['ko', 'en', 'ja'] as const;

export const parseSearchLang = (raw: string | undefined | null): SearchLang => {
  const clean = raw?.trim().toLowerCase();
  if (!clean) return 'auto';
  return chineseScript(clean) ?? (/^[a-z]{2,8}$/.test(clean) ? clean : 'auto');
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

const indexes = new WeakMap<CatalogItem[], ReturnType<typeof createSearchIndex>>();

/** The Worker loads one immutable catalog per isolate. Evaluation may load several. */
export function searchIndex(catalog: CatalogItem[]) {
  let index = indexes.get(catalog);
  if (index?.count !== catalog.length) {
    index = createSearchIndex(catalog);
    indexes.set(catalog, index);
  }
  return index;
}

type Scored = { item: CatalogItem; score: number };
const byScore = (a: Scored, b: Scored) => b.score - a.score || compareCatalogIds(a.item.id, b.item.id);

export function present(
  scored: readonly Scored[],
  limit: number,
  lang: SearchLang,
): SearchResultItem[] {
  return scored.slice(0, limit).map(({ item, score }) => ({
    id: item.id,
    text: item.text,
    score: roundScore(score),
    category: item.category,
    tags: selectLocalizedTags(item, lang),
    caption: localizedCaption(item, lang),
  }));
}

/** Scoring is independent of the language used to display tags and tooltips. */
export function semanticMatches(
  bundle: KaoriBundle,
  queryFloatVec: ArrayLike<number>,
  limit: number,
  normalizedQuery: string,
): Scored[] {
  if (!bundle.catalog.length || limit <= 0) return [];
  const { dims, quantization } = bundle.manifest.embedding;
  return bestMatches(bundle, quantizeInt8(queryFloatVec, dims, quantization.scale), limit, normalizedQuery);
}

export function rankSemantic(
  bundle: KaoriBundle,
  queryFloatVec: ArrayLike<number>,
  limit: number,
  lang: SearchLang = 'auto',
  normalizedQuery = '',
): SearchResultItem[] {
  return present(semanticMatches(bundle, queryFloatVec, limit, normalizedQuery), limit, lang);
}

/** Reuse the same scorer for already quantized evaluation queries. */
export function rankPacked(
  bundle: KaoriBundle,
  query: Int8Array,
  limit: number,
  lang: SearchLang,
  normalizedQuery: string,
): SearchResultItem[] {
  return present(bestMatches(bundle, query, limit, normalizedQuery), limit, lang);
}

function bestMatches(bundle: KaoriBundle, query: Int8Array, limit: number, normalizedQuery: string): Scored[] {
  const count = bundle.catalog.length;
  const { dims, exact_tag_boost = 0 } = bundle.manifest.embedding;
  if (query.length !== dims) throw new Error('Query dimensions do not match the bundle');
  if (count === 0 || limit <= 0) return [];
  if (bundle.vectors.length < count * dims) {
    throw new Error(`Vector matrix too short: expected ${count * dims} bytes, got ${bundle.vectors.length}`);
  }
  const rawScores = bundle.scorePacked?.(query) ?? scoreAllInt8(query, bundle.vectors, count, dims);
  const boosted = normalizedQuery && exact_tag_boost > 0 ? searchIndex(bundle.catalog).exact.get(normalizedQuery) : undefined;
  const scored: Scored[] = [];
  let match = 0;
  let floor = -Infinity;
  for (let i = 0; i < count; i++) {
    let score = rawScores[i]!;
    if (boosted?.[match] === i) {
      score += exact_tag_boost;
      match++;
    }
    if (score < floor) continue;
    scored.push({ item: bundle.catalog[i]!, score });
    if (scored.length >= 2 * limit) {
      scored.sort(byScore);
      scored.length = limit;
      floor = scored[limit - 1]!.score;
    }
  }
  return scored.sort(byScore).slice(0, limit);
}

/** Language-agnostic lexical fallback when Workers AI is throttled, absent, errors, or skipped for PII. */
export function rankLexicalFallback(
  bundle: KaoriBundle,
  normalizedQuery: string,
  limit: number,
  lang: SearchLang = 'auto',
): SearchResultItem[] {
  if (!normalizedQuery || limit <= 0) return [];
  const scored = searchIndex(bundle.catalog).lexical(normalizedQuery)
    .map(({ index, score }) => ({ item: bundle.catalog[index]!, score }));
  return present(scored.sort(byScore), limit, lang);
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
    caption: localizedCaption(item, lang),
  }));
}
