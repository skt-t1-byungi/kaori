-- Wave 2 telemetry summary for Cloudflare D1 Free.
-- Run with:
--   pnpm --filter @kaori/api exec wrangler d1 execute kaori-telemetry --remote --file=../../tools/factory/telemetry-report.sql

-- 1. Search traffic summary by mode and status bucket (last 7 days)
SELECT
  mode,
  status_bucket,
  COUNT(*) AS searches,
  SUM(cache_hit) AS cache_hits,
  ROUND(AVG(top_score), 3) AS avg_top_score
FROM search_events
WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')
GROUP BY mode, status_bucket
ORDER BY searches DESC;

-- 2. Candidate caption/tag gaps: zero_hit or low_score queries occurring >= 3 times (last 30 days)
SELECT
  query,
  lang,
  status_bucket,
  COUNT(*) AS hits,
  ROUND(AVG(top_score), 3) AS avg_top_score,
  MAX(created_at) AS last_seen
FROM search_events
WHERE status_bucket IN ('zero_hit', 'low_score')
  AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')
GROUP BY query, lang, status_bucket
HAVING COUNT(*) >= 3
ORDER BY hits DESC, avg_top_score ASC
LIMIT 50;

-- 3. Top copied kaomojis and average selected rank (last 30 days)
SELECT
  kaomoji_id,
  COUNT(*) AS copies,
  ROUND(AVG(rank), 2) AS avg_rank
FROM copy_events
WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')
GROUP BY kaomoji_id
ORDER BY copies DESC
LIMIT 25;
