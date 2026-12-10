CREATE TABLE booking_notification_jobs (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  kind TEXT NOT NULL CHECK (kind IN ('customer_receipt','owner_paid_booking')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed')),
  due_at INTEGER NOT NULL DEFAULT (unixepoch()),
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_id TEXT,
  lease_until INTEGER,
  sent_at INTEGER,
  UNIQUE(payment_id,kind)
);

CREATE INDEX booking_notification_due ON booking_notification_jobs(status,due_at,lease_until);
