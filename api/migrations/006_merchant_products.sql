CREATE TABLE IF NOT EXISTS merchant_products (
 owner_id TEXT PRIMARY KEY REFERENCES merchant_links(owner_id) ON DELETE CASCADE,
 link_id TEXT NOT NULL UNIQUE,
 enabled_at INTEGER NOT NULL DEFAULT (unixepoch()),
 code TEXT,
 draft TEXT,
 deadline INTEGER
);
