import type { CopyEvent, SearchMode, SearchResponse } from '@kaori/contract';
import { MAX_QUERY_LENGTH, normalizeQuery, scrubTelemetryQuery } from '@kaori/contract/text';

export const DEBOUNCE_MS = 350;
// Default and search share one size so the 4×3 grid never grows or shrinks between states.
export const DEFAULT_LIMIT = 12;
export const SEARCH_LIMIT = 12;

const MAX_CACHE_ENTRIES = 120;

export interface DisplayItem {
  id: string;
  text: string;
  category: string;
  tags: string[];
  caption: string;
}

export interface SearchViewState {
  query: string;
  normalizedQuery: string;
  mode: SearchMode;
  items: DisplayItem[];
  isPending: boolean;
  /** A request is actually on the wire (not just waiting out the input debounce). */
  inFlight: boolean;
  offline: boolean;
}

const isSearchMode = (v: string | null | undefined): v is SearchMode =>
  v === 'semantic' || v === 'lexical-fallback' || v === 'default';
const isAbort = (err: unknown): boolean => err instanceof DOMException && err.name === 'AbortError';
// Preserve sensitivity (e.g. >64 chars, control/format chars, secrets beyond index 64) before forwarding to Worker.
const clampWire = (raw: string): string =>
  scrubTelemetryQuery(raw) === null ? [...raw].slice(0, MAX_QUERY_LENGTH + 1).join('') : normalizeQuery(raw);

function parseItems(raw: unknown): DisplayItem[] {
  if (!Array.isArray(raw)) return [];
  const out: DisplayItem[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || typeof r.text !== 'string' || !r.text) continue;
    out.push({
      id: r.id,
      text: r.text,
      category: typeof r.category === 'string' ? r.category : '',
      tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string' && t.length > 0) : [],
      caption: typeof r.caption === 'string' ? r.caption : '',
    });
  }
  return out;
}

/** Zero-PII fire-and-forget copy telemetry (`POST /v1/events/copy`). */
export function sendCopyTelemetry(params: {
  query: string;
  item: DisplayItem;
  rank: number;
  mode: SearchMode;
}): void {
  if (!params.item.id) return;
  const payload: CopyEvent = {
    query: scrubTelemetryQuery(params.query) ?? '',
    id: params.item.id,
    rank: Math.min(50, Math.max(1, Math.trunc(params.rank))),
    mode: params.mode,
  };
  try {
    const body = JSON.stringify(payload);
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
  private readonly cache = new Map<string, { mode: SearchMode; items: DisplayItem[] }>();
  private debounceTimer: number | null = null;
  private activeAbort: AbortController | null = null;
  private isComposing = false;
  private compositionText = '';
  /** Normalized query that is scheduled (debounce) or on the wire, so a repeat of it is not restarted. */
  private pendingQ: string | null = null;
  private requestSeq = 0;
  private lang: string;
  private currentQuery = '';
  private currentMode: SearchMode = 'default';
  private lastItems: DisplayItem[] = [];

  constructor(
    private readonly onState: (state: SearchViewState) => void,
    initialLang = 'ko',
  ) {
    this.lang = initialLang;
  }

  get composing(): boolean {
    return this.isComposing;
  }

  setLang(nextLang: string): void {
    if (this.lang === nextLang) return;
    this.lang = nextLang;
    if (this.currentQuery.trim()) this.searchImmediate(this.currentQuery);
    else this.resetToDefault();
  }

  async boot(): Promise<void> {
    await this.fetchDefault();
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
    if (this.isComposing && this.lang.startsWith('zh') && !SEARCHABLE_COMPOSITION.test(this.compositionText)) return;
    this.currentQuery = rawValue;
    const q = normalizeQuery(rawValue);
    // Same text already scheduled or on the wire (e.g. compositionend right after a pause): keep it.
    if (q && q === this.pendingQ) return;
    this.cancelPending();
    if (!q) return this.resetToDefault();

    if (scrubTelemetryQuery(rawValue) !== null) {
      const hit = this.getCached(q, SEARCH_LIMIT);
      if (hit) return this.emit({ query: rawValue, normalizedQuery: q, mode: hit.mode, items: hit.items });
    }

    this.emit({ query: rawValue, normalizedQuery: q, mode: this.currentMode, items: this.lastItems, isPending: true });
    this.pendingQ = q;
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.executeRemoteSearch(this.currentQuery, q, SEARCH_LIMIT);
    }, DEBOUNCE_MS);
  }

  onCompositionEnd(rawValue: string): void {
    this.isComposing = false;
    this.onInput(rawValue);
  }

  searchImmediate(rawValue: string, limit = SEARCH_LIMIT): void {
    this.isComposing = false;
    this.currentQuery = rawValue;
    const q = normalizeQuery(rawValue);
    if (q && q === this.pendingQ && this.activeAbort && limit === SEARCH_LIMIT) return; // already on the wire
    this.cancelPending();
    if (!q) return this.resetToDefault();

    if (scrubTelemetryQuery(rawValue) !== null) {
      const hit = this.getCached(q, limit);
      if (hit) return this.emit({ query: rawValue, normalizedQuery: q, mode: hit.mode, items: hit.items });
    }
    this.emit({ query: rawValue, normalizedQuery: q, mode: this.currentMode, items: this.lastItems, isPending: true });
    this.pendingQ = q;
    void this.executeRemoteSearch(rawValue, q, limit);
  }

  resetToDefault(): void {
    this.isComposing = false;
    this.cancelPending();
    this.currentQuery = '';
    const cached = this.getCached('', DEFAULT_LIMIT);
    if (cached) return this.emit({ mode: 'default', items: cached.items });
    this.emit({ mode: 'default', items: this.lastItems, isPending: true });
    void this.fetchDefault();
  }

  private async fetchDefault(): Promise<void> {
    const lang = this.lang;
    const { seq, controller } = this.beginRequest();
    try {
      const res = await fetch(`/v1/search?q=&limit=${DEFAULT_LIMIT}&lang=${encodeURIComponent(lang)}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Partial<SearchResponse>;
      const items = parseItems(data.results);
      this.setCached('', DEFAULT_LIMIT, { mode: 'default', items }, lang);
      if (seq === this.requestSeq && this.currentQuery === '') this.emit({ mode: 'default', items });
    } catch (err) {
      if (isAbort(err) || seq !== this.requestSeq) return;
      if (this.currentQuery === '') this.emit({ mode: 'default', items: this.lastItems, offline: true });
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null;
    }
  }

  private async executeRemoteSearch(rawQuery: string, q: string, limit: number): Promise<void> {
    this.activeAbort?.abort();
    const lang = this.lang;
    const { seq, controller } = this.beginRequest();
    this.emit({ query: rawQuery, normalizedQuery: q, mode: this.currentMode, items: this.lastItems, isPending: true, inFlight: true });
    try {
      const params = new URLSearchParams({ q: clampWire(rawQuery), limit: String(limit), lang });
      const res = await fetch(`/v1/search?${params}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Partial<SearchResponse>;
      if (seq !== this.requestSeq) return;

      const headerMode = res.headers.get('X-Kaori-Mode');
      const mode: SearchMode = isSearchMode(headerMode) ? headerMode : isSearchMode(data.mode) ? data.mode : 'semantic';
      const items = parseItems(data.results);
      const noStore = res.headers.get('Cache-Control')?.toLowerCase().includes('no-store') ?? false;
      if (mode !== 'lexical-fallback' && !noStore && scrubTelemetryQuery(rawQuery) !== null) {
        this.setCached(q, limit, { mode, items }, lang);
      }
      this.emit({ query: rawQuery, normalizedQuery: q, mode, items });
    } catch (err) {
      if (isAbort(err) || seq !== this.requestSeq) return;
      this.emit({ query: rawQuery, normalizedQuery: q, mode: this.currentMode, items: this.lastItems, offline: true });
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = null;
        this.pendingQ = null;
      }
    }
  }

  private beginRequest() {
    const controller = new AbortController();
    this.activeAbort = controller;
    return { seq: ++this.requestSeq, controller };
  }

  private getCached(q: string, limit: number, lang = this.lang) {
    const key = `${lang}::${q}::${limit}`;
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit;
  }

  private setCached(q: string, limit: number, entry: { mode: SearchMode; items: DisplayItem[] }, lang = this.lang): void {
    const key = `${lang}::${q}::${limit}`;
    if (this.cache.has(key)) this.cache.delete(key);
    else if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, entry);
  }

  private cancelPending(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.activeAbort?.abort();
    this.activeAbort = null;
    this.pendingQ = null;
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
      ...patch,
    });
  }
}
