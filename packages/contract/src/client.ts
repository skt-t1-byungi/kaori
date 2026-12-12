import type { CopyEvent, SearchMode, SearchResultItem } from './schemas.js';
import { scrubTelemetryQuery } from './text.js';

// Keep the browser and Raycast clients independent of Zod. Older Workers may omit scores/captions.
export type DisplayItem = Pick<SearchResultItem, 'id' | 'text' | 'category' | 'tags'> & {
  caption: string;
  score?: number;
};

const isMode = (v: unknown): v is SearchMode =>
  v === 'semantic' || v === 'lexical-fallback' || v === 'default';

export async function requestSearch(
  query: string, lang: string, limit: number,
  { baseUrl = '', signal, fetchImpl = fetch }: { baseUrl?: string; signal?: AbortSignal; fetchImpl?: typeof fetch },
) {
  const params = new URLSearchParams({ q: query, limit: String(limit), lang });
  const res = await fetchImpl(`${baseUrl}/v1/search?${params}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { results, mode: bodyMode } = await res.json() as { results?: unknown; mode?: unknown };
  const header = res.headers.get('X-Kaori-Mode');
  const mode: SearchMode = isMode(header) ? header : isMode(bodyMode) ? bodyMode : query ? 'semantic' : 'default';
  const items: DisplayItem[] = [];
  if (Array.isArray(results)) {
    for (const row of results) {
      if (!row || typeof row.id !== 'string' || !row.id || typeof row.text !== 'string' || !row.text) continue;
      items.push({
        id: row.id,
        text: row.text,
        category: typeof row.category === 'string' ? row.category : '',
        tags: Array.isArray(row.tags) ? row.tags.filter((t: unknown) => typeof t === 'string' && t) : [],
        caption: typeof row.caption === 'string' ? row.caption : '',
        score: typeof row.score === 'number' ? row.score : undefined,
      });
    }
  }
  const cacheable = mode !== 'lexical-fallback' && !res.headers.get('Cache-Control')?.toLowerCase().includes('no-store');
  return { mode, items, cacheable };
}

export function copyEventBody({ query, id, rank, mode }: CopyEvent): string {
  return JSON.stringify({
    query: scrubTelemetryQuery(query) ?? '',
    id,
    rank: Math.min(50, Math.max(1, Math.trunc(rank))),
    mode,
  } satisfies CopyEvent);
}
