-- Additive, compatible with the existing Workers. No existing records modified.
CREATE TABLE IF NOT EXISTS wa_cancelled_sources (
 site_id TEXT PRIMARY KEY, created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS site_lifecycle_jobs (
 site_id TEXT PRIMARY KEY, reason TEXT NOT NULL, actor TEXT NOT NULL,
 status TEXT NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch()),
 updated INTEGER NOT NULL DEFAULT (unixepoch()), next_attempt INTEGER NOT NULL DEFAULT (unixepoch()),
 attempts INTEGER NOT NULL DEFAULT 0, assets_deleted INTEGER NOT NULL DEFAULT 0,
 shared_assets INTEGER NOT NULL DEFAULT 0, error TEXT, cursor TEXT
);
CREATE INDEX IF NOT EXISTS site_lifecycle_due ON site_lifecycle_jobs(status,next_attempt);
CREATE TABLE IF NOT EXISTS site_lifecycle_assets (
 site_id TEXT NOT NULL, key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
 PRIMARY KEY(site_id,key)
);
CREATE INDEX IF NOT EXISTS site_lifecycle_assets_pending ON site_lifecycle_assets(site_id,status);
CREATE INDEX IF NOT EXISTS preview_tokens_lifecycle ON preview_tokens(site_id,purpose,expires_at);
CREATE TABLE IF NOT EXISTS site_lifecycle_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,site_id TEXT NOT NULL,actor TEXT NOT NULL,
 action TEXT NOT NULL,detail TEXT,created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS lifecycle_requests (
 id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,site_id TEXT,kind TEXT NOT NULL,
 status TEXT NOT NULL,created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS lifecycle_requests_owner ON lifecycle_requests(owner_id,status);
-- The deletion fence is irreversible by a stale update, and payment initiation
-- must never create a financial record for a site being cleaned up.
CREATE TRIGGER IF NOT EXISTS lifecycle_site_fence
BEFORE UPDATE OF status,owner_id ON sites
WHEN OLD.status='deletion_pending' AND (NEW.status!='deletion_pending' OR NEW.owner_id!=OLD.owner_id)
BEGIN SELECT RAISE(ABORT,'website deletion pending'); END;
CREATE TRIGGER IF NOT EXISTS lifecycle_payment_fence
BEFORE INSERT ON payments
WHEN EXISTS(SELECT 1 FROM sites WHERE id=NEW.site_id AND status='deletion_pending')
BEGIN SELECT RAISE(ABORT,'website deletion pending'); END;
CREATE TRIGGER IF NOT EXISTS lifecycle_token_fence
BEFORE INSERT ON preview_tokens
WHEN EXISTS(SELECT 1 FROM sites WHERE id=NEW.site_id AND status='deletion_pending')
BEGIN SELECT RAISE(ABORT,'website deletion pending'); END;
