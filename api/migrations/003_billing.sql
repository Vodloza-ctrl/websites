
-- Outbound updates start after installation. Historical receipts remain pull-only.
CREATE TABLE IF NOT EXISTS billing_config(id INTEGER PRIMARY KEY, since INTEGER NOT NULL);
INSERT OR IGNORE INTO billing_config VALUES(1,unixepoch()+1);
CREATE TABLE IF NOT EXISTS billing_events(
 event TEXT NOT NULL, channel TEXT NOT NULL, owner_id TEXT NOT NULL, site_id TEXT NOT NULL,
 created INTEGER NOT NULL, snapshot TEXT NOT NULL, status TEXT DEFAULT 'queued',
 attempts INTEGER DEFAULT 0, due INTEGER DEFAULT 0, provider_id TEXT,
 PRIMARY KEY(event,channel)
);
CREATE INDEX IF NOT EXISTS billing_due ON billing_events(status,due);
CREATE INDEX IF NOT EXISTS billing_owner ON billing_events(owner_id,created);
CREATE INDEX IF NOT EXISTS billing_paid ON payments(confirmed_at);
CREATE INDEX IF NOT EXISTS billing_published ON sites(published_at);
CREATE INDEX IF NOT EXISTS billing_domain ON domain_jobs(updated);
