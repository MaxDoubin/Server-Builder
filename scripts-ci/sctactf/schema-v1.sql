-- South CTA CTF  ·  Cloudflare D1 schema
-- Apply in the Cloudflare dashboard: D1, the sctactf database, Console, paste, Execute.
-- Or:  wrangler d1 execute sctactf --remote --file=schema.sql
-- Safe to run more than once. (The config table also holds a "secret" row: the Function
-- creates it at random the first time someone gets in, and it never leaves the database.)

CREATE TABLE IF NOT EXISTS config (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  renamed_at INTEGER NOT NULL DEFAULT 0
);

-- A view-only code for a projector or an observer. It can read the board and nothing else.
-- A code is unique across teams AND dashboards, the Function checks both tables before it
-- assigns one.
CREATE TABLE IF NOT EXISTS dashboards (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- Extra admin codes, for people running the event alongside the owner. The owner"s own code
-- is the ADMIN_KEY secret and is never stored here. super = 1 is a super admin, who can add
-- and remove ordinary admins. Only the owner can create or change a super admin.
CREATE TABLE IF NOT EXISTS admins (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  super      INTEGER NOT NULL DEFAULT 0
);

-- Wrong codes, per network (a salted hash of the IP, never the address). This is what stops
-- someone walking through the code space. Rows older than ten minutes are deleted as new
-- ones arrive, so the table stays tiny.
CREATE TABLE IF NOT EXISTS entry_failures (
  ip TEXT    NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entry_failures_ip ON entry_failures(ip, at);

-- flag is only ever read inside the Function. It is never part of a public response.
CREATE TABLE IF NOT EXISTS challenges (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'Misc',
  points      INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  flag        TEXT NOT NULL,
  ignore_case INTEGER NOT NULL DEFAULT 1,
  visible     INTEGER NOT NULL DEFAULT 1,
  -- 1 = no flag: the team presses a button and gets the points. flag is "" for these.
  click       INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS solves (
  team_id      TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  points       INTEGER NOT NULL,
  at           INTEGER NOT NULL,
  PRIMARY KEY (team_id, challenge_id)
);

CREATE TABLE IF NOT EXISTS attempts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id      TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  value        TEXT NOT NULL,
  at           INTEGER NOT NULL
);

-- Supports the per-team, per-challenge rate limit without scanning the table.
CREATE INDEX IF NOT EXISTS idx_attempts_recent ON attempts(team_id, challenge_id, at);

INSERT OR IGNORE INTO config (k, v) VALUES ('event',
  '{"name":"South CTA CTF","subtitle":"","open":1,"renames":1,"freeze":0,"frozenAt":0,"endsAt":0}');

-- A placeholder so the board has something to score before the real challenges go in:
-- one button, one point. Delete it, hide it or edit it from the Admin tab.
INSERT OR IGNORE INTO challenges (id, title, category, points, description, flag, ignore_case, visible, click, created_at) VALUES
  ('warmup', 'Click here for a point', 'Warm-up', 1,
   'A placeholder until the real challenges arrive. Press the button and your team gets one point.',
   '', 1, 1, 1, 0);
