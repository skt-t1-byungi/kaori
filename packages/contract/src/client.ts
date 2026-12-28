import type { BrowseCopyEvent, CopyEvent } from './schemas.js';
import { scrubTelemetryQuery } from './query.js';

export * from './display.js';
export * from './search-client.js';
export type { BrowseCopyEvent, BrowseOption, BrowseResponse, CategoriesResponse, CopyEvent } from './schemas.js';

export function copyEventBody(event: CopyEvent | BrowseCopyEvent): string {
  if ('surface' in event) {
    const { surface, id, mode, page, position } = event;
    return JSON.stringify({ surface, id, mode, page, position } satisfies BrowseCopyEvent);
  }
  const { query, id, rank, mode } = event;
  return JSON.stringify({
    query: scrubTelemetryQuery(query) ?? '',
    id,
    rank: Math.min(50, Math.max(1, Math.trunc(rank))),
    mode,
  } satisfies CopyEvent);
}
