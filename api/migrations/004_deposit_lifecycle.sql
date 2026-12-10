ALTER TABLE payments ADD COLUMN deposit_commitment TEXT;
ALTER TABLE payments ADD COLUMN deposit_merchant_key_ciphertext TEXT;
ALTER TABLE payments ADD COLUMN deposit_merchant_key_iv TEXT;
ALTER TABLE payments ADD COLUMN deposit_hold_extended_at INTEGER;

CREATE TABLE booking_payment_review_events (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES payments(id),
  actor_id TEXT NOT NULL REFERENCES owners(id),
  action TEXT NOT NULL CHECK (action IN ('request_refund','record_refund','record_settlement')),
  amount_minor INTEGER,
  evidence TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (payment_id, action)
);

CREATE INDEX booking_payment_review_events_payment ON booking_payment_review_events(payment_id, created_at);
