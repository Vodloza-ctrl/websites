-- Channel state only. Never import or infer links from owners.phone.
CREATE TABLE IF NOT EXISTS wa_threads (
 sender TEXT PRIMARY KEY, owner_id TEXT UNIQUE REFERENCES owners(id) ON DELETE SET NULL,
 valid_until INTEGER, state TEXT NOT NULL DEFAULT '{}', paused INTEGER DEFAULT 0,
 reason TEXT, busy TEXT, updated INTEGER DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS wa_events (
 id TEXT PRIMARY KEY, sender TEXT NOT NULL, received INTEGER DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS wa_received ON wa_events(received);

-- Race protection across checkout channels. Resolve old pending duplicates
-- by provider reconciliation before migrating. Never delete financial rows.
CREATE UNIQUE INDEX IF NOT EXISTS wa_one_pending_plan ON payments(site_id)
 WHERE kind='site_plan' AND status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS wa_one_pending_booking ON payments(site_id)
 WHERE kind='addon' AND addon_type='bookings' AND status='pending';

-- Lock only the confirmed site's public fields. A crash before checkout
-- insertion fails closed until staff reconcile the orphaned lock.
CREATE TABLE IF NOT EXISTS wa_checkout (
 site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
 plan TEXT NOT NULL, amount REAL NOT NULL, created_at INTEGER DEFAULT (unixepoch())
);
CREATE TRIGGER IF NOT EXISTS wa_freeze_version BEFORE UPDATE ON sites
WHEN EXISTS (SELECT 1 FROM wa_checkout WHERE site_id=OLD.id AND
 (NEW.plan IS NOT plan OR NEW.content IS NOT OLD.content OR
  NEW.site_name IS NOT OLD.site_name OR NEW.owner_id IS NOT OLD.owner_id OR
  NEW.template_id IS NOT OLD.template_id OR NEW.custom_domain IS NOT OLD.custom_domain OR
  NEW.draft_subdomain IS NOT OLD.draft_subdomain))
BEGIN
 SELECT RAISE(ABORT,'WhatsApp checkout pending');
END;
CREATE TRIGGER IF NOT EXISTS wa_check_quote BEFORE INSERT ON payments
WHEN NEW.kind='site_plan' AND EXISTS (
 SELECT 1 FROM wa_checkout c JOIN sites s ON s.id=c.site_id WHERE c.site_id=NEW.site_id
 AND (NEW.currency!='USD' OR NEW.amount!=c.amount OR s.plan IS NOT c.plan))
BEGIN
 SELECT RAISE(ABORT,'WhatsApp quote changed');
END;
CREATE TRIGGER IF NOT EXISTS wa_release_version AFTER UPDATE OF status ON payments
WHEN OLD.kind='site_plan' AND OLD.status='pending' AND NEW.status!='pending'
BEGIN
 DELETE FROM wa_checkout WHERE site_id=OLD.site_id;
END;
