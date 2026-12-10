CREATE TABLE booking_intake_windows (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  client_key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  requests INTEGER NOT NULL,
  PRIMARY KEY (site_id, client_key, window_start)
);

CREATE INDEX booking_intake_windows_expiry ON booking_intake_windows(window_start);
