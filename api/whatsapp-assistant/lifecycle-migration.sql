CREATE TABLE IF NOT EXISTS wa_preview_deletion (
 id TEXT PRIMARY KEY,n INTEGER NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL,
 created INTEGER NOT NULL,updated INTEGER NOT NULL,next_attempt INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0,error TEXT
);
CREATE INDEX IF NOT EXISTS wa_preview_deletion_due ON wa_preview_deletion(status,next_attempt);
CREATE INDEX IF NOT EXISTS wa_demos_expiry ON wa_demos(expires);

CREATE TABLE IF NOT EXISTS wa_preview_events (
 id TEXT PRIMARY KEY,first_open INTEGER NOT NULL,last_open INTEGER NOT NULL,opens INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS wa_project_turns (
 seq INTEGER PRIMARY KEY,project TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS wa_project_turns_project ON wa_project_turns(project);
