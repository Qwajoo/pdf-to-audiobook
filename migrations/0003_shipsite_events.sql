-- First-party product event log read by Shipsite (contract shape).
-- Legacy tables (shipsite_funnel_events, site_events) are left untouched with their rows and tags.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  sid TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred_at
  ON shipsite_events (occurred_at);

CREATE INDEX IF NOT EXISTS idx_shipsite_events_sid_occurred
  ON shipsite_events (sid, occurred_at);
