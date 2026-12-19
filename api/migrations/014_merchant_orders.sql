CREATE TABLE IF NOT EXISTS merchant_order_access (
 owner_id TEXT PRIMARY KEY REFERENCES merchant_links(owner_id) ON DELETE CASCADE,
 link_id TEXT UNIQUE NOT NULL,
 enabled_at INTEGER NOT NULL DEFAULT (unixepoch())
);
