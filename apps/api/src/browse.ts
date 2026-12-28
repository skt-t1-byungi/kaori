import {
  BROWSE_PAGE_SIZE, CATEGORY_DESCRIPTIONS, CATEGORY_LABELS, STYLE_DESCRIPTIONS, STYLE_LABELS,
  TAXONOMY_VERSION, TOPIC_DESCRIPTIONS, TOPIC_LABELS, normalizeQuery, scrubTelemetryQuery,
  type BrowseCategory, type BrowseOption, type BrowseResponse, type BrowseStyle, type BrowseTopic,
  type CatalogItem, type CategoriesResponse, type DisplayLocale, type SearchMode,
} from '@kaori/contract';
import { bestMatches, byScore, collectRoundRobin, present, resultLocale, searchIndex, type KaoriBundle } from './search.js';

interface Filters {
  category?: BrowseCategory;
  topic?: BrowseTopic;
  styles: BrowseStyle[];
}

const styleBits = { plain: 1, emoji: 2, short: 4, multi: 8, decorated: 16 } satisfies Record<BrowseStyle, number>;
const mask = (styles: BrowseStyle[]) => styles.reduce((bits, key) => bits | styleBits[key], 0);
const scalarParams = new Set(['category', 'topic', 'lang', 'locale', 'q', 'page', 'cursor', 'entry', 'dnt']);

function parseFilters(params: URLSearchParams): Filters | undefined {
  for (const [key, value] of params) {
    if (key === 'style') continue;
    if (!scalarParams.has(key) || params.getAll(key).length > 1) return;
    if ((key === 'entry' || key === 'dnt') && value !== '0' && value !== '1') return;
  }
  const category = params.get('category') ?? undefined;
  const topic = params.get('topic') ?? undefined;
  const styles = [...new Set(params.getAll('style').flatMap(value => value.split(',')))].sort();
  if (category !== undefined && !Object.hasOwn(CATEGORY_LABELS.ko, category)) return;
  if (topic !== undefined && !Object.hasOwn(TOPIC_LABELS.ko, topic)) return;
  if (styles.some(key => !Object.hasOwn(STYLE_LABELS.ko, key))) return;
  if (styles.includes('plain') && styles.includes('emoji')) return;
  return { category, topic, styles } as Filters;
}

// Prefer recognizable, distinct illustrations to the first item in publication order.
// An example can only be used while the item still belongs to that option.
const examplesByKey: Readonly<Record<string, string>> = {
  begging: 'kao_0314', love: 'kao_2596', work: 'kao_0321', resolute: 'kao_0801', ironic: 'kao_0128',
  conflicted: 'kao_2205', celebration: 'kao_0214', encouragement: 'kao_0333', apology: 'kao_0171',
  fear: 'kao_3880', proud: 'kao_1857', embarrassed: 'kao_0280',
  animal: 'kao_4814', sleep: 'kao_0036', daily: 'kao_0553', study: 'kao_0884', game: 'kao_3647',
  weather: 'kao_0729', holiday: 'kao_0737', interaction: 'kao_0986',
  plain: 'kao_0496', emoji: 'kao_2650', short: 'kao_0240', multi: 'kao_3237', decorated: 'kao_3454',
} satisfies Partial<Record<BrowseCategory | BrowseTopic | BrowseStyle, string>>;

/** Each item contributes one row no matter how many topics and styles it carries. */
function createIndex(catalog: CatalogItem[]) {
  const examples = new Map<string, string>();
  const source = catalog.map(({ id, category, text, topics = [], styles = [], traits }, index) => {
    const emoji = traits.has_emoji ? 'emoji' : 'plain';
    const other: BrowseStyle[] = [...styles];
    if (traits.display_cells <= 12) other.push('short');
    for (const key of [category, ...topics, emoji, ...other]) {
      if (!examples.has(key) || examplesByKey[key] === id) examples.set(key, text);
    }
    return { index, category, topics, emoji, other, flags: mask(other) | styleBits[emoji] } as const;
  });

  // Rotate shapes and subjects within each category, then rotate between categories.
  const varied: typeof source = [];
  const order: typeof source = [];
  collectRoundRobin(source, varied, source.length, row => [row.category, row.topics[0], row.flags].join(':'));
  collectRoundRobin(varied, order, source.length, row => row.category);

  function options<K extends string>(labels: Record<K, string>, descriptions: Record<K, string>) {
    const list = new Map<string, BrowseOption<K>>();
    for (const key of Object.keys(labels) as K[]) {
      list.set(key, { key, label: labels[key], description: descriptions[key], example: examples.get(key), count: 0 });
    }
    return list;
  }

  return (filters: Filters, lang: DisplayLocale, lexical?: ReadonlyMap<number, number>) => {
    const categories = options(CATEGORY_LABELS[lang], CATEGORY_DESCRIPTIONS[lang]);
    const topics = options(TOPIC_LABELS[lang], TOPIC_DESCRIPTIONS[lang]);
    const styles = options(STYLE_LABELS[lang], STYLE_DESCRIPTIONS[lang]);
    const required = mask(filters.styles);
    const withoutEmoji = required & ~(styleBits.plain | styleBits.emoji);
    const matches: number[] = [];
    let category_total = 0;
    let topic_total = 0;
    let style_total = 0;

    for (const row of order) {
      if (lexical && !lexical.has(row.index)) continue;
      const category = !filters.category || row.category === filters.category;
      const topic = !filters.topic || row.topics.includes(filters.topic);
      const style = (row.flags & required) === required;

      // A category or topic replaces the current value on that axis.
      if (topic && style) {
        category_total++;
        const option = categories.get(row.category);
        if (option) option.count++;
      }
      if (category && style) {
        topic_total++;
        for (const key of row.topics) topics.get(key)!.count++;
      }
      if (!category || !topic) continue;
      style_total++;
      // Plain and emoji replace each other. All other styles narrow the selection.
      if ((row.flags & withoutEmoji) === withoutEmoji) styles.get(row.emoji)!.count++;
      if (!style) continue;
      for (const key of row.other) styles.get(key)!.count++;
      matches.push(row.index);
    }
    return {
      matches, category_total, topic_total, style_total,
      categories: [...categories.values()], topics: [...topics.values()], styles: [...styles.values()],
    };
  };
}

const cursorPattern = /^([\d.]+):(\d+):(default|semantic|lexical-fallback):([1-9]\d{0,6}):(-|[a-f0-9]{32}):([a-f0-9]{32})$/;
const encoder = new TextEncoder();
async function fingerprint(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes), 0, 16);
  return [...hash].map(n => n.toString(16).padStart(2, '0')).join('');
}

type VectorLookup = <T>(
  rawQuery: string, q: string, rank: (packed: Int8Array) => T,
) => Promise<{ value: T; cacheHit: boolean } | undefined>;

export function createBrowse(bundle: KaoriBundle) {
  const { catalog, manifest } = bundle;
  const version = manifest.bundle_version;
  let index: ReturnType<typeof createIndex> | undefined;

  return async (params: URLSearchParams, countsOnly: boolean, lookup: VectorLookup) => {
    const filters = parseFilters(params);
    if (!filters) return { status: 400, error: 'Invalid filters' } as const;
    const token = params.get('cursor');
    const direct = params.get('page');
    if ((countsOnly && (token !== null || direct !== null)) ||
        (direct !== null && (token !== null || !/^[1-9]\d{0,6}$/.test(direct)))) {
      return { status: 400, error: 'Invalid page' } as const;
    }

    const raw = params.get('q') ?? '';
    const q = normalizeQuery(raw);
    const lang = resultLocale(catalog, q, params.get('lang') ?? undefined, params.get('locale') ?? undefined);
    // The checksum binds the position to the ranking inputs without carrying the search text in the cursor.
    const cursor = async (page: number, mode: string, vectorId: string) => {
      const prefix = [version, TAXONOMY_VERSION, mode, page, vectorId].join(':');
      const key = [prefix, manifest.artifacts.catalog_sha256, manifest.artifacts.vectors_sha256, lang, q, filters];
      return prefix + ':' + await fingerprint(encoder.encode(JSON.stringify(key)));
    };
    const previous = token === null ? null : cursorPattern.exec(token);
    if (token !== null && !previous) return { status: 400, error: 'Invalid cursor' } as const;
    if (previous && (previous[1] !== version || previous[2] !== TAXONOMY_VERSION)) {
      return { status: 409, error: 'Catalog changed' } as const;
    }
    const page = Number(previous?.[4] ?? direct ?? 1);
    const offset = (page - 1) * BROWSE_PAGE_SIZE;
    if (page > 1 && offset >= catalog.length) return { status: 400, error: 'Invalid page' } as const;
    if (previous && token !== await cursor(page, previous[3]!, previous[5]!)) {
      return { status: 400, error: 'Mismatched cursor' } as const;
    }

    const select = index ??= createIndex(catalog);
    const end = offset + BROWSE_PAGE_SIZE;
    const ranked = q && previous?.[3] !== 'lexical-fallback' ? await lookup(raw, q, packed => {
      const selection = select(filters, lang);
      const rows = countsOnly || offset >= selection.matches.length
        ? [] : bestMatches(bundle, packed, end, q, new Set(selection.matches)).slice(offset);
      return { selection, rows, packed };
    }) : undefined;
    const mode: SearchMode = !q ? 'default' : ranked ? 'semantic' : 'lexical-fallback';
    if (previous && previous[3] !== mode) return { status: 503, error: 'Could not continue this list' } as const;
    const lexical = mode === 'lexical-fallback'
      ? new Map(searchIndex(catalog).lexical(q).map(row => [row.index, row.score]))
      : undefined;

    const { matches, ...facets } = ranked?.value.selection ?? select(filters, lang, lexical);
    const counts: CategoriesResponse = {
      bundle_version: version, taxonomy_version: TAXONOMY_VERSION, display_lang: lang, total: matches.length, ...facets,
    };
    const base = { status: 200 as const, mode, cacheHit: ranked?.cacheHit ?? !q };
    if (countsOnly) return { ...base, payload: counts };
    if (page > 1 && offset >= matches.length) return { status: 400, error: 'Page out of range' } as const;

    const vectorId = ranked ? await fingerprint(new Uint8Array(ranked.value.packed)) : '-';
    // An embedding recomputed after cache expiry can change order. Restart instead of skipping or repeating rows.
    if (previous && previous[5] !== vectorId) return { status: 409, error: 'Ranking changed' } as const;
    const rows = ranked?.value.rows ?? (lexical
      ? matches.map(i => ({ item: catalog[i]!, score: lexical.get(i)! })).sort(byScore).slice(offset, end)
      : matches.slice(offset, end).map(i => ({ item: catalog[i]!, score: 1 })));
    const payload: BrowseResponse = {
      ...counts, mode, page, page_size: BROWSE_PAGE_SIZE,
      results: present(rows, BROWSE_PAGE_SIZE, { lang, captions: bundle.captions }),
      prev: page > 1 ? await cursor(page - 1, mode, vectorId) : undefined,
      next: end < matches.length ? await cursor(page + 1, mode, vectorId) : undefined,
    };
    const event = !q || scrubTelemetryQuery(raw) !== null
      ? { ...filters, lang, mode, page, total: counts.total, entry: params.get('entry') === '1', bundleVersion: version }
      : undefined;
    return { ...base, payload, event };
  };
}
