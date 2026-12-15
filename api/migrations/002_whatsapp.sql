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
