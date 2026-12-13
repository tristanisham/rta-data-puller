-- Reservations are made atomically before writes to the dedicated R2 bucket.
CREATE TABLE IF NOT EXISTS archive_budget (
  id INTEGER PRIMARY KEY CHECK(id=1),
  bytes INTEGER NOT NULL DEFAULT 0 CHECK(bytes>=0)
);
INSERT OR IGNORE INTO archive_budget(id,bytes) VALUES(1,0);
CREATE TABLE IF NOT EXISTS archive_reservations (
  feed TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  raw_key TEXT NOT NULL,
  display_key TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes>0),
  PRIMARY KEY(feed,scheduled_at)
);
CREATE INDEX IF NOT EXISTS archive_reservations_expiry ON archive_reservations(expires_at);
CREATE TABLE IF NOT EXISTS archive_read_budget (
  id INTEGER PRIMARY KEY CHECK(id=1),
  day INTEGER NOT NULL,
  used INTEGER NOT NULL CHECK(used BETWEEN 1 AND 10000)
);
