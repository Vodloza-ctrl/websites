CREATE TABLE IF NOT EXISTS partner_invites(
 site TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
 previous_owner TEXT NOT NULL, original_slug TEXT NOT NULL, original_status TEXT NOT NULL,
 template TEXT NOT NULL, target TEXT NOT NULL, recipient TEXT NOT NULL, person TEXT NOT NULL,
 phone_hash TEXT NOT NULL, ending TEXT NOT NULL, reason TEXT NOT NULL,
 months INTEGER NOT NULL CHECK(months IN (0,6,12,24)),
 digest TEXT UNIQUE, deadline INTEGER NOT NULL, accepted INTEGER, partner TEXT, sponsored_until INTEGER
);
