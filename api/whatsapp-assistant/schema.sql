CREATE TABLE IF NOT EXISTS control (key TEXT PRIMARY KEY,value TEXT NOT NULL);
INSERT OR IGNORE INTO control VALUES ('mode','off'),('probe','pending');
CREATE TABLE IF NOT EXISTS staff (digest TEXT PRIMARY KEY,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chats (
 phone TEXT PRIMARY KEY, last_in INTEGER DEFAULT 0, lang TEXT DEFAULT 'en',
 category TEXT DEFAULT '', step TEXT DEFAULT '', brand TEXT DEFAULT '',
 state TEXT DEFAULT 'bot', lease TEXT DEFAULT '', until_at INTEGER DEFAULT 0,
 last_agent INTEGER DEFAULT 0, revision INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS turns (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, mid TEXT UNIQUE NOT NULL, phone TEXT NOT NULL, ts INTEGER NOT NULL,
 input TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
 output TEXT, graph_id TEXT, error TEXT, finish INTEGER, source TEXT DEFAULT 'customer', model TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS turns_work ON turns(status,phone,seq);
CREATE INDEX IF NOT EXISTS turns_history ON turns(phone,seq);
CREATE INDEX IF NOT EXISTS turns_graph ON turns(graph_id);
CREATE INDEX IF NOT EXISTS turns_age ON turns(ts);
CREATE INDEX IF NOT EXISTS chats_recent ON chats(last_in);
CREATE TABLE IF NOT EXISTS receipts (
 graph_id TEXT PRIMARY KEY, ts INTEGER NOT NULL, status TEXT NOT NULL, code INTEGER DEFAULT 0, rank INTEGER
);
CREATE TABLE IF NOT EXISTS wa_media (
 mid TEXT PRIMARY KEY,phone TEXT NOT NULL,media TEXT NOT NULL,digest TEXT NOT NULL,ts INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'new'
);
CREATE INDEX IF NOT EXISTS wa_media_phone ON wa_media(phone,state,ts);
CREATE TABLE IF NOT EXISTS wa_demos (
 id TEXT PRIMARY KEY,phone TEXT NOT NULL,brand TEXT NOT NULL,template TEXT NOT NULL,
 n INTEGER NOT NULL DEFAULT 0,expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS wa_demo_owner ON wa_demos(phone,expires);
CREATE TABLE IF NOT EXISTS wa_demo_options(
 id TEXT PRIMARY KEY,logo INTEGER DEFAULT -1,cover INTEGER DEFAULT -1,accent TEXT DEFAULT '',
 next_render INTEGER DEFAULT 0,render_result TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS wa_demo_metrics(
 day TEXT NOT NULL,template TEXT NOT NULL,photos INTEGER NOT NULL,
 opens INTEGER DEFAULT 0,trial_clicks INTEGER DEFAULT 0,
 PRIMARY KEY(day,template,photos)
);
