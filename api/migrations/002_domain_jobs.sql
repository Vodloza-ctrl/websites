CREATE TABLE IF NOT EXISTS domain_jobs (
  wish_id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  payment_ref TEXT NOT NULL,
  hostname TEXT NOT NULL,
  tld TEXT NOT NULL,
  state TEXT NOT NULL,
  attempt_at INTEGER,
  cost_cents INTEGER,
  detail TEXT,
  updated INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(site_id,tld)
);
CREATE INDEX IF NOT EXISTS domain_jobs_due ON domain_jobs(state,updated);
