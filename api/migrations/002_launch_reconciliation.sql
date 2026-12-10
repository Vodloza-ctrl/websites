ALTER TABLE payments ADD COLUMN last_reconcile_attempt_at INTEGER;

CREATE INDEX payments_pending_reconciliation ON payments(last_reconcile_attempt_at, created_at, id)
 WHERE status='pending' AND poll_url IS NOT NULL;

ALTER TABLE payments ADD COLUMN reconciliation_issue TEXT;

CREATE INDEX payments_site_reconciliation_issues ON payments(site_id, created_at)
 WHERE reconciliation_issue IS NOT NULL;
