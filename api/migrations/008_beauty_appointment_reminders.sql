CREATE TABLE appointment_reminder_jobs (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  appointment_start INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed','superseded')),
  due_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_id TEXT,
  lease_until INTEGER,
  PRIMARY KEY (booking_id,appointment_start)
);

CREATE INDEX appointment_reminders_due ON appointment_reminder_jobs(status,due_at);
CREATE INDEX bookings_reminder_window ON bookings(start_ts)
 WHERE booking_type='slot' AND status='confirmed';
