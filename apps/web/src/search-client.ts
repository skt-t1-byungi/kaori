import {
  BROWSE_PAGE_SIZE, copyEventBody, isSearchMode, parseDisplayItems,
  type BrowseCopyEvent, type BrowseResponse, type CopyEvent, type DisplayItem, type SearchMode,
} from '@kaori/contract/client';
import { boundedUncacheableQuery, normalizeQuery, scrubTelemetryQuery } from '@kaori/contract/text';
import { browsePath, optedOut, requestBrowse, type BrowseRoute } from './browse.js';

export const DEBOUNCE_MS = 350;
// Default and search share one size so the 4×3 grid never grows or shrinks between states.
export const PREVIEW_COUNT = BROWSE_PAGE_SIZE;
/** Fetched up front so showing the rest needs no second request. */
export const RESULT_LIMIT = 40;

const MAX_CACHE_ENTRIES = 120;

async function requestSearch(
  query: string, lang: string, limit: number,
  { signal, locale, home }: { signal: AbortSignal; locale: string; home: boolean },
) {
  const params = new URLSearchParams({ q: query, limit: String(limit), lang, display: 'localized', locale });
  if (home) params.set('home', '1');
  if (optedOut()) params.set('dnt', '1');
  const res = await fetch(`/v1/search?${params}`, { signal, redirect: 'error' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { results, mode: bodyMode, display_lang } = await res.json() as {
    results?: unknown; mode?: unknown; display_lang?: unknown;
  };
  const mode = res.headers.get('X-Kaori-Mode') ?? bodyMode ?? (query ? 'semantic' : 'default');
  if (!isSearchMode(mode)) throw new Error('Invalid search mode');
  const items = parseDisplayItems(results);
  const cacheable = mode !== 'lexical-fallback' && !res.headers.get('Cache-Control')?.toLowerCase().includes('no-store');
  return { mode, items, cacheable, displayLang: typeof display_lang === 'string' ? display_lang : undefined };
}

export interface SearchViewState {
  query: string;
  normalizedQuery: string;
  mode: SearchMode;
  items: DisplayItem[];
  displayLang?: string;
  route?: BrowseRoute;
  browse?: BrowseResponse;
  restarted?: boolean;
  isPending: boolean;
  /** A request is actually on the wire (not just waiting out the input debounce). */
  inFlight: boolean;
  offline: boolean;
}

export function sendCopyTelemetry(event: CopyEvent | BrowseCopyEvent): void {
  try {
    if (optedOut()) return;
    const body = copyEventBody(event);
    if (navigator.sendBeacon?.('/v1/events/copy', new Blob([body], { type: 'application/json' }))) return;
    void fetch('/v1/events/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Telemetry must never disrupt UX.
  }
}

/** Composition text worth searching mid-IME on Chinese pages: Hangul or kana, not pinyin letters or Zhuyin. */
const SEARCHABLE_COMPOSITION = /[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export class KaoriSearchClient {
  private readonly cache = new Map<string, Pick<SearchViewState, 'items' | 'mode' | 'displayLang'>>();
  private debounceTimer: number | null = null;
  private activeAbort: AbortController | null = null;
  private isComposing = false;
  private compositionText = '';
  private pendingKey: string | null = null;
  private lang = 'auto';
  private currentQuery = '';
  private currentMode: SearchMode = 'default';
  private lastItems: DisplayItem[] = [];
  private route?: BrowseRoute;
  private cursor?: string;
  private entering = false;

  constructor(
    private readonly onState: (state: SearchViewState) => void,
    private readonly locale = 'ko',
  ) {}

  get composing(): boolean {
    return this.isComposing;
  }

  setLang(nextLang: string): void {
    if (this.lang === nextLang) return;
    this.lang = nextLang;
    this.cursor = undefined;
    this.searchImmediate(this.currentQuery);
  }

  navigate(route: BrowseRoute | undefined, raw: string, cursor?: string, lang = this.lang): void {
    if (route || this.route) this.lastItems = [];
    this.lang = lang;
    this.entering = Boolean(route && !this.route);
    this.route = route;
    this.cursor = cursor;
    this.currentQuery = raw;
    this.searchImmediate(raw);
  }

  setComposing(composing: boolean, text = ''): void {
    this.isComposing = composing;
    this.compositionText = text;
  }

  /**
   * Debounce on every input, composition included: a Korean IME keeps the last syllable open until
   * another key, so waiting for `compositionend` would stall the search after the user stops typing.
   * Whatever is on screen is searched once typing pauses for DEBOUNCE_MS. On Chinese pages a pinyin or
   * Zhuyin composition waits for `compositionend` instead: until a candidate is picked it is not the query.
   * (Other pages keep searching it, since Android keyboards compose plain Latin words too.)
   */
  onInput(rawValue: string): void {
    if (this.isComposing && this.locale.startsWith('zh') && !SEARCHABLE_COMPOSITION.test(this.compositionText)) return;
    this.search(rawValue, true);
  }

  onCompositionEnd(rawValue: string): void {
    this.isComposing = false;
    this.onInput(rawValue);
  }

  searchImmediate(rawValue: string): void {
    this.isComposing = false;
    this.search(rawValue, false);
  }

  resetToDefault(): void {
    this.searchImmediate('');
  }

  private search(raw: string, debounce: boolean): void {
    const q = normalizeQuery(raw);
    if (this.route && raw !== this.currentQuery) {
      if (this.route.page !== 1) this.route = { filters: this.route.filters, page: 1 };
      this.cursor = undefined;
    }
    this.currentQuery = q ? raw : '';
    if (!q) this.isComposing = false;
    const safe = !q || scrubTelemetryQuery(raw) !== null;
    const key = safe ? JSON.stringify([q ? this.lang : this.locale, q, browsePath('', this.route)]) : null;
    // Enter flushes a debounce but never restarts the same in-flight request.
    if (key && key === this.pendingKey && (debounce || this.activeAbort)) return;
    this.cancelPending();

    const hit = key && !this.route && this.cache.get(key);
    if (key && hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return this.emit({ query: this.currentQuery, normalizedQuery: q, ...hit });
    }

    this.pendingKey = key;
    if (!q || !debounce) return void this.load(q, key);
    this.emit({ query: raw, normalizedQuery: q, mode: this.currentMode, items: this.lastItems, isPending: true });
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.load(q, key);
    }, DEBOUNCE_MS);
  }

  private async load(q: string, key: string | null): Promise<void> {
    const controller = new AbortController();
    this.activeAbort = controller;
    const query = this.currentQuery;
    const pending = { query, normalizedQuery: q, mode: q ? this.currentMode : 'default' as const, items: this.route ? [] : this.lastItems };
    this.emit({ ...pending, isPending: true, inFlight: true });
    try {
      // Preserve the Worker's sensitive-query short circuit, including overlong input.
      const wire = key ? q : boundedUncacheableQuery(query);
      if (this.route) {
        const entry = this.entering;
        this.entering = false;
        const result = await requestBrowse(this.route, {
          signal: controller.signal, locale: this.locale, query: wire, lang: q ? this.lang : this.locale,
        }, this.cursor, entry);
        if (controller.signal.aborted) return;
        if (result.restarted) {
          this.route = { filters: this.route.filters, page: 1 };
          this.cursor = undefined;
        }
        return this.emit({ query, normalizedQuery: q, ...result });
      }
      const { items, mode, displayLang, cacheable } = await requestSearch(wire, q ? this.lang : this.locale, RESULT_LIMIT, {
        signal: controller.signal, locale: this.locale, home: !q,
      });
      if (controller.signal.aborted) return;
      if (key && cacheable) {
        this.cache.set(key, { mode, items, displayLang });
        if (this.cache.size > MAX_CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
      }
      this.emit({ query, normalizedQuery: q, mode, items, displayLang });
    } catch {
      if (!controller.signal.aborted) this.emit({ ...pending, offline: true });
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = null;
        this.pendingKey = null;
      }
    }
  }

  private cancelPending(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.activeAbort?.abort();
    this.activeAbort = null;
    this.pendingKey = null;
  }

  private emit(patch: Partial<SearchViewState> & Pick<SearchViewState, 'mode' | 'items'>): void {
    this.currentMode = patch.mode;
    this.lastItems = patch.items;
    this.onState({
      query: '',
      normalizedQuery: '',
      isPending: false,
      inFlight: false,
      offline: false,
      route: this.route,
      ...patch,
    });
  }
}
