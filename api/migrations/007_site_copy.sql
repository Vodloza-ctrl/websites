CREATE TABLE IF NOT EXISTS merchant_copy (
 owner_id TEXT PRIMARY KEY REFERENCES merchant_links(owner_id) ON DELETE CASCADE,
 link_id TEXT UNIQUE NOT NULL,
 enabled INTEGER NOT NULL DEFAULT (unixepoch()),
 code TEXT,
 preview TEXT,
 deadline INTEGER
);
CREATE TABLE IF NOT EXISTS copy_usage (
 site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
 day TEXT NOT NULL,
 used INTEGER NOT NULL
);
