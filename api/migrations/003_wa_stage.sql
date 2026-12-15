CREATE TABLE IF NOT EXISTS wa_inbox (
 id TEXT PRIMARY KEY, sender TEXT NOT NULL, direction TEXT NOT NULL,
 body TEXT NOT NULL, created INTEGER DEFAULT (unixepoch()), delivery TEXT
);
CREATE INDEX IF NOT EXISTS wa_history ON wa_inbox(sender,created);
CREATE TABLE IF NOT EXISTS wa_photos (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
 role TEXT NOT NULL, label TEXT NOT NULL, created INTEGER DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS wa_by_site ON wa_photos(site_id);
CREATE TABLE IF NOT EXISTS wa_receipts (
 reference TEXT PRIMARY KEY REFERENCES payments(reference), sender TEXT NOT NULL,
 sent INTEGER, claimed INTEGER, created INTEGER DEFAULT (unixepoch())
);
