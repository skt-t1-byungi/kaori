import type { CopyEvent, HealthResponse, RandomResponse, SearchMode, SearchResponse } from '@kaori/contract';
import { MAX_QUERY_LENGTH, normalizeQuery, scrubTelemetryQuery } from '@kaori/contract/text';

export const DEBOUNCE_MS = 250;
export const SEARCH_LIMIT = 16;
export const DEFAULT_LIMIT = 20;
export const RANDOM_LIMIT = 12;

const MAX_CACHE_ENTRIES = 120;

export type DisplayMode = SearchMode | 'random';
export type CacheStatus = 'HIT' | 'MISS' | null;

// Loose client display model — never drops unknown categories, locales, or ID formats.
export interface DisplayItem {
  id: string;
  text: string;
  category: string;
  tags: string[];
  score?: number;
}

export interface SearchViewState {
  query: string;
  normalizedQuery: string;
  mode: DisplayMode;
  items: DisplayItem[];
  totalCatalogCount: number;
  bundleVersion: string | null;
  modelLabel: string | null;
  latencyMs: number | null;
  cacheStatus: CacheStatus;
  isPending: boolean;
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
      ...(typeof r.score === 'number' ? { score: r.score } : {}),
    });
  }
  return out;
}

/** Zero-PII fire-and-forget copy telemetry (`POST /v1/events/copy`). */
export function sendCopyTelemetry(params: {
  query: string;
  item: DisplayItem;
  rank: number;
  mode: DisplayMode;
}): void {
  if (!params.item.id) return;
  const payload: CopyEvent = {
    query: scrubTelemetryQuery(params.query) ?? '',
    id: params.item.id,
    rank: Math.min(50, Math.max(1, Math.trunc(params.rank))),
    mode: params.mode === 'random' ? 'default' : params.mode,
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

export class KaoriSearchClient {
  private readonly cache = new Map<string, { mode: SearchMode; items: DisplayItem[] }>();
  private debounceTimer: number | null = null;
  private activeAbort: AbortController | null = null;
  private isComposing = false;
  private requestSeq = 0;
  private totalCount = 0;
  private bundleVersion: string | null = null;
  private modelLabel: string | null = null;
  private currentQuery = '';
  private currentMode: DisplayMode = 'default';
  private lastItems: DisplayItem[] = [];
  private lastState: SearchViewState | null = null;

  constructor(private readonly onState: (state: SearchViewState) => void) {}

  get composing(): boolean {
    return this.isComposing;
  }

  async boot(): Promise<void> {
    await Promise.allSettled([this.fetchHealth(), this.fetchDefault()]);
  }

  setComposing(composing: boolean): void {
    this.isComposing = composing;
    if (composing) this.cancelPending();
  }

  onInput(rawValue: string, eventComposing = false): void {
    const query = rawValue;
    this.currentQuery = query;
    this.cancelPending();

    const composingNow = this.isComposing || eventComposing;
    const q = normalizeQuery(query);
    if (!q) return this.resetToDefault();

    if (!composingNow && scrubTelemetryQuery(query) !== null) {
      const hit = this.getCached(q, SEARCH_LIMIT);
      if (hit) {
        return this.emit({ query, normalizedQuery: q, mode: hit.mode, items: hit.items, latencyMs: 0, cacheStatus: 'HIT' });
      }
    }

    // Keep previous cards steady while typing / waiting (no jarring fake empty-state flash).
    this.emit({ query, normalizedQuery: q, mode: this.currentMode, items: this.lastItems, isPending: !composingNow });

    // Critical CJK IME guard: never call /v1/search while composing.
    if (composingNow) return;
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      if (!this.isComposing && normalizeQuery(this.currentQuery) === q) {
        void this.executeRemoteSearch(query, q, SEARCH_LIMIT);
      }
    }, DEBOUNCE_MS);
  }

  onCompositionEnd(rawValue: string): void {
    this.isComposing = false;
    this.onInput(rawValue, false);
  }

  searchImmediate(rawValue: string, limit = SEARCH_LIMIT): void {
    this.isComposing = false;
    this.cancelPending();
    const query = rawValue;
    this.currentQuery = query;
    const q = normalizeQuery(query);
    if (!q) return this.resetToDefault();

    if (scrubTelemetryQuery(query) !== null) {
      const hit = this.getCached(q, limit);
      if (hit) {
        return this.emit({ query, normalizedQuery: q, mode: hit.mode, items: hit.items, latencyMs: 0, cacheStatus: 'HIT' });
      }
    }
    this.emit({ query, normalizedQuery: q, mode: this.currentMode, items: this.lastItems, isPending: true });
    void this.executeRemoteSearch(query, q, limit);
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

  async loadRandom(limit = RANDOM_LIMIT): Promise<void> {
    this.isComposing = false;
    this.cancelPending();
    this.currentQuery = '';
    this.emit({ mode: 'random', items: this.lastItems, isPending: true });

    const { seq, controller, startedAt } = this.beginRequest();
    try {
      const res = await fetch(`/v1/random?limit=${limit}`, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Partial<RandomResponse>;
      if (seq !== this.requestSeq) return;
      this.captureVersion(res, data.bundle_version);
      this.emit({
        mode: 'random',
        items: parseItems(data.results),
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      });
    } catch (err) {
      if (isAbort(err) || seq !== this.requestSeq) return;
      this.emit({ mode: 'random', items: this.lastItems, offline: true });
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null;
    }
  }

  private async fetchHealth(): Promise<void> {
    try {
      const res = await fetch('/v1/health');
      if (!res.ok) return;
      const data = (await res.json()) as Partial<HealthResponse>;
      if (typeof data.count === 'number' && data.count > 0) this.totalCount = data.count;
      if (typeof data.bundle_version === 'string' && data.bundle_version) this.bundleVersion = data.bundle_version;
      if (typeof data.model === 'string' && typeof data.dims === 'number') {
        const shortName = data.model.split('/').at(-1) ?? data.model;
        this.modelLabel = `${shortName} ${data.dims}d int8`;
      }
      if (this.lastState) {
        this.lastState = {
          ...this.lastState,
          totalCatalogCount: this.totalCount,
          bundleVersion: this.bundleVersion,
          modelLabel: this.modelLabel,
        };
        this.onState(this.lastState);
      }
    } catch {
      // Optional metadata — ignore if unavailable.
    }
  }

  private async fetchDefault(): Promise<void> {
    const seq = this.requestSeq;
    try {
      const res = await fetch(`/v1/search?q=&limit=${DEFAULT_LIMIT}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Partial<SearchResponse>;
      this.captureVersion(res, data.bundle_version);
      const items = parseItems(data.results);
      this.setCached('', DEFAULT_LIMIT, { mode: 'default', items });
      if (seq === this.requestSeq && this.currentQuery === '' && this.currentMode === 'default') {
        this.emit({ mode: 'default', items });
      }
    } catch {
      if (seq === this.requestSeq && this.currentQuery === '') {
        this.emit({ mode: 'default', items: this.lastItems, offline: true });
      }
    }
  }

  private async executeRemoteSearch(rawQuery: string, q: string, limit: number): Promise<void> {
    if (this.isComposing) return;
    this.activeAbort?.abort();
    const { seq, controller, startedAt } = this.beginRequest();
    try {
      const res = await fetch(`/v1/search?q=${encodeURIComponent(clampWire(rawQuery))}&limit=${limit}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Partial<SearchResponse>;
      if (seq !== this.requestSeq || this.isComposing) return;

      const headerMode = res.headers.get('X-Kaori-Mode');
      const mode: SearchMode = isSearchMode(headerMode) ? headerMode : isSearchMode(data.mode) ? data.mode : 'semantic';
      const rawCache = res.headers.get('X-Cache')?.toUpperCase();
      const cacheStatus: CacheStatus = rawCache === 'HIT' || rawCache === 'MISS' ? rawCache : null;
      this.captureVersion(res, data.bundle_version);

      const items = parseItems(data.results);
      const noStore = res.headers.get('Cache-Control')?.toLowerCase().includes('no-store') ?? false;
      if (mode !== 'lexical-fallback' && !noStore) {
        this.setCached(q, limit, { mode, items });
      }
      this.emit({
        query: rawQuery,
        normalizedQuery: q,
        mode,
        items,
        latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
        cacheStatus,
      });
    } catch (err) {
      if (isAbort(err) || seq !== this.requestSeq) return;
      this.emit({ query: rawQuery, normalizedQuery: q, mode: this.currentMode, items: this.lastItems, offline: true });
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null;
    }
  }

  private beginRequest() {
    const controller = new AbortController();
    this.activeAbort = controller;
    return { seq: ++this.requestSeq, controller, startedAt: performance.now() };
  }

  private captureVersion(res: Response, bodyVersion: unknown): void {
    const v = res.headers.get('X-Kaori-Bundle') || (typeof bodyVersion === 'string' && bodyVersion ? bodyVersion : null);
    if (v) this.bundleVersion = v;
  }

  private getCached(q: string, limit: number) {
    const key = `${q}::${limit}`;
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit;
  }

  private setCached(q: string, limit: number, entry: { mode: SearchMode; items: DisplayItem[] }): void {
    const key = `${q}::${limit}`;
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
  }

  private emit(patch: Partial<SearchViewState> & Pick<SearchViewState, 'mode' | 'items'>): void {
    this.currentMode = patch.mode;
    this.lastItems = patch.items;
    this.lastState = {
      query: '',
      normalizedQuery: '',
      latencyMs: null,
      cacheStatus: null,
      isPending: false,
      offline: false,
      ...patch,
      totalCatalogCount: this.totalCount,
      bundleVersion: this.bundleVersion,
      modelLabel: this.modelLabel,
    };
    this.onState(this.lastState);
  }
}
