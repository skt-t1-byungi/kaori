import {
  scrubTelemetryQuery, type BrowseCategory, type BrowseCopyEvent, type BrowseStyle, type BrowseTopic,
  type DisplayLocale, type SearchMode,
} from '@kaori/contract';

export type StatusBucket = 'zero_hit' | 'low_score' | 'ok';

export interface AnalyticsEngineDataPointLike {
  blobs?: Array<string | ArrayBuffer | null>;
  doubles?: number[];
  indexes?: Array<string | ArrayBuffer | null>;
}

export interface AnalyticsEngineBinding {
  writeDataPoint(event?: AnalyticsEngineDataPointLike): void;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  run(): Promise<unknown>;
}

export interface D1DatabaseBinding {
  prepare(query: string): D1PreparedStatementLike;
}

export interface TelemetryEnv {
  TELEMETRY?: AnalyticsEngineBinding;
  TELEMETRY_DB?: D1DatabaseBinding;
}

export interface SearchTelemetryInput {
  query: string;
  mode: SearchMode;
  lang: string;
  bundleVersion: string;
  cacheHit: boolean;
  resultCount: number;
  topScore: number;
  latencyMs?: number;
  thresholds?: { zero_hit: number; low_score: number };
}

export interface CopyTelemetryInput {
  id: string;
  rank: number;
  query: string;
  mode: SearchMode;
  bundleVersion: string;
}

interface BrowseView {
  lang: DisplayLocale;
  category?: BrowseCategory;
  topic?: BrowseTopic;
  styles: BrowseStyle[];
  mode: SearchMode;
  page: number;
  total: number;
  entry: boolean;
}

export const classifyStatusBucket = (
  resultCount: number,
  topScore: number,
  thresholds: { zero_hit: number; low_score: number } = { zero_hit: 0.28, low_score: 0.42 },
): StatusBucket =>
  resultCount <= 0 || !Number.isFinite(topScore) || topScore < thresholds.zero_hit
    ? 'zero_hit'
    : topScore < thresholds.low_score
      ? 'low_score'
      : 'ok';

async function emit(
  env: TelemetryEnv | undefined,
  point: AnalyticsEngineDataPointLike,
  sql: string,
  params: unknown[],
): Promise<void> {
  try {
    if (env?.TELEMETRY) {
      env.TELEMETRY.writeDataPoint(point);
    } else if (env?.TELEMETRY_DB) {
      await env.TELEMETRY_DB.prepare(sql).bind(...params).run();
    }
  } catch {
    // Fail-silent: telemetry must never disrupt search or copy responses.
  }
}

/** Filtered search telemetry (no IP, cookies, auth headers, or UA; scrubs secrets/URLs/>64 chars). */
export async function recordSearchEvent(
  env: TelemetryEnv | undefined,
  input: SearchTelemetryInput,
): Promise<void> {
  if (!env?.TELEMETRY && !env?.TELEMETRY_DB) return;
  const scrubbed = scrubTelemetryQuery(input.query);
  if (scrubbed === null) return;

  const topScore = Number.isFinite(input.topScore) ? input.topScore : 0;
  const latency = Number.isFinite(input.latencyMs) ? (input.latencyMs ?? 0) : 0;
  const bucket = classifyStatusBucket(input.resultCount, topScore, input.thresholds);
  const hitFlag = input.cacheHit ? 1 : 0;

  await emit(
    env,
    {
      blobs: ['search', scrubbed, input.mode, input.lang, input.bundleVersion],
      doubles: [input.resultCount, topScore, hitFlag, latency],
      indexes: [bucket],
    },
    `INSERT INTO search_events
      (query, mode, lang, status_bucket, result_count, top_score, cache_hit, bundle_version, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    [scrubbed, input.mode, input.lang, bucket, input.resultCount, topScore, hitFlag, input.bundleVersion, new Date().toISOString()],
  );
}

/** Filtered copy telemetry (`""` allowed for default-view copies; sensitive non-empty queries dropped). */
export async function recordCopyEvent(
  env: TelemetryEnv | undefined,
  input: CopyTelemetryInput,
): Promise<void> {
  if (!env?.TELEMETRY && !env?.TELEMETRY_DB) return;
  const scrubbed = input.query.trim() ? scrubTelemetryQuery(input.query) : '';
  if (scrubbed === null) return;

  await emit(
    env,
    {
      blobs: ['copy', input.id, scrubbed, input.mode, input.bundleVersion],
      doubles: [input.rank],
      indexes: ['copy'],
    },
    `INSERT INTO copy_events (kaomoji_id, rank, query, mode, bundle_version, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    [input.id, input.rank, scrubbed, input.mode, input.bundleVersion, new Date().toISOString()],
  );
}

/** Browse has no free-text field. Each copy goes to this stream or the original one, never both. */
export async function recordBrowseEvent(
  env: TelemetryEnv | undefined,
  input: (BrowseView | BrowseCopyEvent) & { bundleVersion: string },
): Promise<void> {
  if (!env?.TELEMETRY && !env?.TELEMETRY_DB) return;
  const { bundleVersion, mode, page } = input;
  const copy = 'surface' in input ? input : undefined;
  const view = 'lang' in input ? input : undefined;
  const kind = copy ? 'copy' : view?.entry ? 'entry' : 'view';
  const fields = [view?.lang, view?.category, view?.topic, view?.styles.join(','), copy?.id].map(v => v ?? null);
  await emit(
    env,
    {
      blobs: ['browse', kind, bundleVersion, mode, ...fields],
      doubles: [page, view?.total ?? 0, copy?.position ?? 0],
      indexes: ['browse_' + kind],
    },
    `INSERT INTO browse_events
      (kind, bundle_version, mode, lang, category, topic, styles, kaomoji_id, page, total, position, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    [kind, bundleVersion, mode, ...fields, page, view?.total ?? null, copy?.position ?? null, new Date().toISOString()],
  );
}
