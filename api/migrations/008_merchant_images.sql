CREATE TABLE IF NOT EXISTS merchant_images (
 owner_id TEXT PRIMARY KEY REFERENCES merchant_links(owner_id) ON DELETE CASCADE,
 link_id TEXT NOT NULL UNIQUE,
 enabled INTEGER NOT NULL DEFAULT (unixepoch()),
 code TEXT,
 preview TEXT,
 deadline INTEGER
);
