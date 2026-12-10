CREATE TABLE named_administrators (
  owner_id TEXT PRIMARY KEY REFERENCES owners(id),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  granted_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE administrator_impersonations (
  session_token_digest TEXT PRIMARY KEY,
  administrator_id TEXT NOT NULL REFERENCES owners(id),
  owner_id TEXT NOT NULL REFERENCES owners(id),
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
