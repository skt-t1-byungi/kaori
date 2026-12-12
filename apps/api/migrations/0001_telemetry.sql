-- Zero-PII telemetry tables for Cloudflare D1 Free (matches apps/api/src/telemetry.ts).
-- Apply with:
--   pnpm --filter @kaori/api exec wrangler d1 migrations apply kaori-telemetry --remote

CREATE TABLE IF NOT EXISTS search_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  query TEXT NOT NULL,
  mode TEXT NOT NULL,
  lang TEXT NOT NULL,
  status_bucket TEXT NOT NULL,
  result_count INTEGER NOT NULL,
  top_score REAL NOT NULL,
  cache_hit INTEGER NOT NULL,
  bundle_version TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_search_events_bucket_created
  ON search_events (status_bucket, created_at);

CREATE INDEX IF NOT EXISTS idx_search_events_query
  ON search_events (query, status_bucket);

CREATE TABLE IF NOT EXISTS copy_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kaomoji_id TEXT NOT NULL,
  rank INTEGER NOT NULL,
  query TEXT NOT NULL,
  mode TEXT NOT NULL,
  bundle_version TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_copy_events_created
  ON copy_events (created_at);

CREATE INDEX IF NOT EXISTS idx_copy_events_kaomoji
  ON copy_events (kaomoji_id, created_at);
