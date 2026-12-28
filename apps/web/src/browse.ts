import {
  BROWSE_PAGE_SIZE, CATEGORY_LABELS, TOPIC_LABELS, STYLE_LABELS, TAXONOMY_VERSION, isSearchMode, parseDisplayItems,
  type BrowseCategory, type BrowseOption, type BrowseTopic, type BrowseStyle, type BrowseResponse, type CategoriesResponse,
} from '@kaori/contract/client';

export const groups = { category: CATEGORY_LABELS, topic: TOPIC_LABELS, style: STYLE_LABELS };
/** Category → card tone: the shadow and label dot say the mood family at a glance. */
export const CATEGORY_TONE: Record<string, string> = {
  happy: 'y', playful: 'y', grateful: 'm', begging: 'm', love: 'p', shy: 's', blank: 's', surprised: 'o',
  work: 'o', resolute: 'o', ironic: 'c', angry: 'c', frustrated: 'c', tired: 'l', sad: 'l', conflicted: 'l',
  celebration: 'y', encouragement: 'm', comfort: 'p', greeting: 's', apology: 'l', fear: 'l', proud: 'o', embarrassed: 'c',
};
export type Group = keyof typeof groups;
export type Filter = BrowseCategory | BrowseTopic | BrowseStyle;
export interface BrowseRoute {
  /** Keep the order these were added in, so empty results can undo the last choice. */
  filters: Filter[];
  page: number;
}

export function groupOf(key: Filter): Group {
  if (Object.hasOwn(CATEGORY_LABELS.ko, key)) return 'category';
  if (Object.hasOwn(TOPIC_LABELS.ko, key)) return 'topic';
  return 'style';
}

export const toneOf = (key: Filter) => CATEGORY_TONE[key] ?? (groupOf(key) === 'topic' ? 'm' : 'l');

export function toggleFilter(filters: Filter[], key: Filter): Filter[] {
  if (filters.includes(key)) return filters.filter(k => k !== key);
  const group = groupOf(key);
  const keep = (k: Filter) => group !== 'style' ? groupOf(k) !== group
    : !((key === 'emoji' && k === 'plain') || (key === 'plain' && k === 'emoji'));
  return [...filters.filter(keep), key];
}

export function readBrowse(search: string): BrowseRoute | undefined {
  const params = new URLSearchParams(search);
  let filters: Filter[] = [];
  for (const [name, value] of params) {
    if (!Object.hasOwn(groups, name)) continue;
    for (const key of (name === 'style' ? value.split(',') : [value]) as Filter[]) {
      if (Object.hasOwn(groups[name as Group].ko, key) && !filters.includes(key)) {
        filters = toggleFilter(filters, key);
      }
    }
  }
  if (!filters.length && params.get('browse') !== '1') return;
  const page = Number(params.get('page'));
  return { filters, page: Number.isSafeInteger(page) && page > 0 ? page : 1 };
}

function filterParams(filters: Filter[]) {
  const params = new URLSearchParams();
  for (const key of filters) params.append(groupOf(key), key);
  return params;
}

/** Only share whitelisted choices and a page number, never the query or pagination cursor. */
export function browsePath(path: string, route?: BrowseRoute): string {
  if (!route) return path;
  const params = filterParams(route.filters);
  if (!route.filters.length) params.set('browse', '1');
  if (route.page > 1) params.set('page', String(route.page));
  return `${path}?${params}`;
}

export interface BrowseRequest {
  lang: string;
  locale: string;
  query: string;
  signal: AbortSignal;
  /** Peeking from the picker is not a page view, so keep it out of the browse statistics. */
  preview?: boolean;
}

function requestParams(filters: Filter[], { lang, locale, query, preview }: BrowseRequest) {
  const params = filterParams(filters);
  params.set('lang', lang);
  params.set('locale', locale);
  if (query) params.set('q', query);
  if (preview || optedOut()) params.set('dnt', '1');
  return params;
}

export function optedOut(): boolean {
  return navigator.doNotTrack === '1' || ('globalPrivacyControl' in navigator && Boolean(navigator.globalPrivacyControl));
}

function checkCounts(data: CategoriesResponse) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const valid = (options: BrowseOption[], labels: Record<string, string>) =>
    Array.isArray(options) && options.length === Object.keys(labels).length &&
    new Set(options.map(item => item.key)).size === options.length &&
    options.every(option => Object.hasOwn(labels, option.key) && count(option.count));
  if (data.taxonomy_version !== TAXONOMY_VERSION || ![data.total, data.category_total, data.topic_total, data.style_total].every(count) ||
      !valid(data.categories, CATEGORY_LABELS.ko) || !valid(data.topics, TOPIC_LABELS.ko) || !valid(data.styles, STYLE_LABELS.ko)) {
    throw new Error('Invalid browse counts');
  }
}

export async function requestBrowse(route: BrowseRoute, request: BrowseRequest, cursor?: string, entry = false) {
  const params = requestParams(route.filters, request);
  if (entry && !params.has('dnt')) params.set('entry', '1');
  if (cursor) params.set('cursor', cursor);
  else if (route.page > 1) params.set('page', String(route.page));
  const load = () => fetch(`/v1/browse?${params}`, { signal: request.signal, redirect: 'error' });
  let res = await load();
  // Bookmarked pages can disappear after a bundle update. Retain all choices on recovery.
  const restarted = res.status === 409 || (res.status === 400 && (!!cursor || route.page > 1));
  if (restarted) {
    request.signal.throwIfAborted();
    params.delete('cursor');
    params.delete('page');
    res = await load();
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const browse: BrowseResponse = await res.json();
  checkCounts(browse);
  const items = parseDisplayItems(browse.results);
  if (!isSearchMode(browse.mode) || browse.page !== (restarted ? 1 : route.page) ||
      Boolean(browse.prev) !== (browse.page > 1) || Boolean(browse.next) !== (browse.page * BROWSE_PAGE_SIZE < browse.total) ||
      browse.page_size !== BROWSE_PAGE_SIZE || items.length !== Math.min(BROWSE_PAGE_SIZE, browse.total - (browse.page - 1) * BROWSE_PAGE_SIZE)) {
    throw new Error('Invalid browse page');
  }
  return { mode: browse.mode, items, displayLang: browse.display_lang, browse, restarted };
}
