CREATE TABLE IF NOT EXISTS observations (
  feed TEXT NOT NULL CHECK(feed IN ('vehicles','trips','modifications','alerts')),
  collected_at INTEGER NOT NULL,
  scheduled_at INTEGER NOT NULL,
  producer_at INTEGER,
  raw_key TEXT NOT NULL,
  display_key TEXT NOT NULL,
  entity_count INTEGER NOT NULL,
  PRIMARY KEY(feed, collected_at),
  UNIQUE(feed, scheduled_at)
);
CREATE TABLE IF NOT EXISTS poll_state (
  feed TEXT PRIMARY KEY,
  next_at INTEGER NOT NULL,
  last_status INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS schedules (
  service_from TEXT PRIMARY KEY,
  service_through TEXT NOT NULL,
  object_key TEXT NOT NULL
);
