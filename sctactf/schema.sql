-- South CTA CTF  ·  Cloudflare D1 schema
-- Apply with:  wrangler d1 execute sctactf --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS config (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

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

INSERT OR IGNORE INTO config (k, v) VALUES ('event', json_object(
  'name',     'South CTA CTF',
  'subtitle', '',
  'open',     1,
  'freeze',   0,
  'frozenAt', 0,
  'endsAt',   0
));
