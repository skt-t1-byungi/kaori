-- 'entry' is the first view on opening browse. Later page and filter changes are 'view'.
-- No free-text queries or cursors. Browse copies never enter copy_events.
CREATE TABLE IF NOT EXISTS browse_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('entry', 'view', 'copy')),
  bundle_version TEXT NOT NULL,
  mode TEXT NOT NULL,
  lang TEXT,
  category TEXT,
  topic TEXT,
  styles TEXT,
  kaomoji_id TEXT,
  page INTEGER NOT NULL CHECK (page >= 1),
  total INTEGER,
  position INTEGER,
  created_at TEXT NOT NULL,
  CHECK (
    (kind = 'copy' AND kaomoji_id IS NOT NULL AND position IS NOT NULL AND position BETWEEN 1 AND 12 AND total IS NULL)
    OR (kind != 'copy' AND kaomoji_id IS NULL AND position IS NULL AND total IS NOT NULL AND total >= 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_browse_events_created ON browse_events (created_at, kind);
