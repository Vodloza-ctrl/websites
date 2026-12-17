
CREATE TABLE IF NOT EXISTS merchant_links(
 owner_id TEXT PRIMARY KEY REFERENCES owners(id) ON DELETE CASCADE,
 site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
 link_id TEXT UNIQUE NOT NULL,
 phone_hash TEXT NOT NULL,
 ending TEXT NOT NULL,
 token_hash TEXT UNIQUE,
 verified INTEGER,
 activated INTEGER,
 expires INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS merchant_active_number ON merchant_links(phone_hash) WHERE activated IS NOT NULL;
CREATE INDEX IF NOT EXISTS merchant_expiry ON merchant_links(expires);

CREATE INDEX IF NOT EXISTS merchant_phone ON merchant_links(phone_hash);
