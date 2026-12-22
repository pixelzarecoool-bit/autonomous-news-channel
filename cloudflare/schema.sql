CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guid TEXT UNIQUE NOT NULL,
  data TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_items_status ON items (json_extract(data, '$.status'));
