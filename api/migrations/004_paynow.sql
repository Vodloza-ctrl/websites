
-- A checkout default is separate from login identity and application receipts.
CREATE TABLE IF NOT EXISTS paynow_preferences (
  owner_id TEXT PRIMARY KEY REFERENCES owners(id) ON DELETE CASCADE,
  payer_email TEXT NOT NULL
);
-- Only classifications. Never store raw forms, payer contact data, keys or hashes.
CREATE TABLE IF NOT EXISTS paynow_diagnostics (
  reference TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  http_status INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
