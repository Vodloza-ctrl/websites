CREATE TABLE IF NOT EXISTS wa_orders(
 site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
 owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
 sender TEXT NOT NULL, ending TEXT NOT NULL, consent INTEGER NOT NULL,
 expires INTEGER NOT NULL, stamp TEXT NOT NULL, intent TEXT, deadline INTEGER,
 linked INTEGER, revoked INTEGER, started INTEGER
);
CREATE INDEX IF NOT EXISTS wa_orders_sender ON wa_orders(sender,expires);
