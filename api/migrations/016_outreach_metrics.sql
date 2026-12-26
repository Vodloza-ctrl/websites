-- One record per site. No tokens, message bodies or recipient identifiers.
CREATE TABLE IF NOT EXISTS outreach_metrics (
 site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
 first_open INTEGER, last_open INTEGER, opens INTEGER NOT NULL DEFAULT 0,
 copied INTEGER, claim_started INTEGER, changes_requested INTEGER
);
CREATE INDEX IF NOT EXISTS outreach_by_site ON outreach_sends(site_id,sent_at);
