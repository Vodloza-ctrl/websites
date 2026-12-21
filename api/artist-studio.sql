CREATE TABLE IF NOT EXISTS artist_enquiries (
 id INTEGER PRIMARY KEY, site TEXT NOT NULL, created INTEGER DEFAULT (unixepoch()),
 sender TEXT NOT NULL, details TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS artist_recent ON artist_enquiries(site, sender, created);
CREATE TABLE IF NOT EXISTS artist_counts (
 site TEXT NOT NULL, metric TEXT NOT NULL, hits INTEGER DEFAULT 1, PRIMARY KEY(site,metric)
);
CREATE TABLE IF NOT EXISTS artist_managers (
 site TEXT PRIMARY KEY, owner TEXT NOT NULL, manager TEXT NOT NULL,
 expires INTEGER NOT NULL
);
