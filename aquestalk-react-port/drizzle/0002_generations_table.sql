DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE generations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  voice TEXT NOT NULL,
  speed_percent INTEGER NOT NULL,
  volume INTEGER NOT NULL,
  flat INTEGER NOT NULL,
  lead_silence INTEGER NOT NULL,
  split_by_line INTEGER NOT NULL,
  filters_json TEXT NOT NULL,
  blob_key TEXT NOT NULL,
  duration_sec REAL NOT NULL,
  segment_count INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
