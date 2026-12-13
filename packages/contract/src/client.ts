import type { CopyEvent } from './schemas.js';
import { scrubTelemetryQuery } from './query.js';

export * from './display.js';
export * from './search-client.js';

export function copyEventBody({ query, id, rank, mode }: CopyEvent): string {
  return JSON.stringify({
    query: scrubTelemetryQuery(query) ?? '',
    id,
    rank: Math.min(50, Math.max(1, Math.trunc(rank))),
    mode,
  } satisfies CopyEvent);
}
