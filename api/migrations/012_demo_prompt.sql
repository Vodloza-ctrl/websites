CREATE TABLE IF NOT EXISTS demo_prompt (
 reference TEXT PRIMARY KEY, site_id TEXT NOT NULL, sender TEXT NOT NULL,
 ticket TEXT UNIQUE, issued INTEGER NOT NULL DEFAULT (unixepoch()),
 status TEXT NOT NULL DEFAULT 'authorised', poll_url TEXT,
 provider_ref TEXT, verified INTEGER
);
CREATE TABLE IF NOT EXISTS demo_prompt_access (
 site_id TEXT PRIMARY KEY, expires INTEGER NOT NULL
);
