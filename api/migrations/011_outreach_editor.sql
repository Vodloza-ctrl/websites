CREATE TABLE IF NOT EXISTS outreach_editor_grants (
  digest TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL, expires INTEGER NOT NULL
);
