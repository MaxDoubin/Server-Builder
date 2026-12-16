-- South CTA CTF  ·  Cloudflare D1 schema
--
-- You do not have to run this. The Function creates every table and column below by
-- itself the first time it handles a request, and adds new ones when a release needs
-- them, so a deploy is never paired with a manual SQL step. This file is the same shape
-- written out for people to read, and it still works if you would rather create the
-- database by hand (D1, the sctactf database, Console, paste, Execute).
-- Safe to run more than once. A check in the test suite keeps this file and the
-- Function identical.
--
-- The config table also holds three rows the Function writes: one named secret, made at
-- random the first time someone gets in and never sent anywhere, one named schema, the
-- version of this shape, and one named rev, a counter that goes up with every change so
-- that screens with nothing new to show do not make the database rebuild the board.

CREATE TABLE IF NOT EXISTS config (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  renamed_at INTEGER NOT NULL DEFAULT 0,
  -- A running count of this team's wrong flag submissions, for the accuracy figure on its
  -- own score card. It only goes up, and a correct guess never changes it.
  wrong      INTEGER NOT NULL DEFAULT 0
);

-- A view-only code for a projector or an observer. It can read the board and nothing else.
-- A code is unique across teams, dashboards and admins, the Function checks all three
-- tables before it assigns one.
CREATE TABLE IF NOT EXISTS dashboards (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- Extra admin codes, for people running the event alongside the owner. The owner code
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
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'Misc',
  points       INTEGER NOT NULL DEFAULT 0,
  description  TEXT NOT NULL DEFAULT '',
  -- Every accepted answer, one per line. A line that starts with re: is a pattern.
  flag         TEXT NOT NULL,
  ignore_case  INTEGER NOT NULL DEFAULT 1,
  visible      INTEGER NOT NULL DEFAULT 1,
  -- 1 = no flag: the team presses a button and gets the points. flag is empty for these.
  click        INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  -- 1 = the inside of a wrapper such as flag{...} is accepted without the wrapper.
  lenient      INTEGER NOT NULL DEFAULT 0,
  difficulty   TEXT NOT NULL DEFAULT '',
  author       TEXT NOT NULL DEFAULT '',
  -- Order within a category, lowest first. Ties fall back to points, then title.
  sort         INTEGER NOT NULL DEFAULT 0,
  -- When it appears on the board, in milliseconds. 0 = straight away.
  opens_at     INTEGER NOT NULL DEFAULT 0,
  -- The id of a challenge a team must solve before this one opens for them. Empty = none.
  requires     TEXT NOT NULL DEFAULT '',
  -- How many wrong guesses a team gets in total. 0 = no limit.
  max_attempts INTEGER NOT NULL DEFAULT 0,
  -- A JSON list of label and url pairs. Only https addresses are kept.
  links        TEXT NOT NULL DEFAULT '[]',
  -- Decaying value: worth points to the first solver, falling to min_points once this many
  -- teams have solved it. 0 = a fixed value.
  decay        INTEGER NOT NULL DEFAULT 0,
  min_points   INTEGER NOT NULL DEFAULT 0,
  -- 1 = no flag: the team writes an answer and the organiser accepts it or turns it down.
  review       INTEGER NOT NULL DEFAULT 0
);

-- points is the value of the challenge when it was solved. bonus is the first-blood
-- bonus, kept by the first team to solve it.
CREATE TABLE IF NOT EXISTS solves (
  team_id      TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  points       INTEGER NOT NULL,
  at           INTEGER NOT NULL,
  bonus        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (team_id, challenge_id)
);

-- Wrong guesses only. A right answer is taken back out as it is recorded as a solve.
CREATE TABLE IF NOT EXISTS attempts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id      TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  value        TEXT NOT NULL,
  at           INTEGER NOT NULL
);

-- Supports the per-team, per-challenge rate limit without scanning the table.
CREATE INDEX IF NOT EXISTS idx_attempts_recent ON attempts(team_id, challenge_id, at);

-- A hint a team can open. Opening it the first time takes this many points off what
-- that challenge is worth to the team.
CREATE TABLE IF NOT EXISTS hints (
  id           TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL,
  body         TEXT NOT NULL,
  cost         INTEGER NOT NULL DEFAULT 0,
  sort         INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hints_challenge ON hints(challenge_id, sort);

-- Which team opened which hint, and what it cost them at the time.
CREATE TABLE IF NOT EXISTS hint_unlocks (
  team_id      TEXT NOT NULL,
  hint_id      TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  cost         INTEGER NOT NULL DEFAULT 0,
  at           INTEGER NOT NULL,
  PRIMARY KEY (team_id, hint_id)
);

-- Attachments, stored as base64 text and only ever sent to someone with a code.
-- One file is at most 1 MB.
CREATE TABLE IF NOT EXISTS files (
  id           TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL,
  name         TEXT NOT NULL,
  size         INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  -- Last on purpose: listing files by name and size then never has to read past the content.
  data         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_challenge ON files(challenge_id);

-- Short messages from the organiser that every team and dashboard shows.
CREATE TABLE IF NOT EXISTS notes (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  body TEXT NOT NULL,
  at   INTEGER NOT NULL
);

-- What a team wrote for a challenge the organiser marks by hand. One per team per
-- challenge: a new one replaces one that is waiting or was turned down. status is pending,
-- accepted or rejected. An accepted answer also has a row in solves.
CREATE TABLE IF NOT EXISTS answers (
  team_id      TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  body         TEXT NOT NULL,
  at           INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending',
  comment      TEXT NOT NULL DEFAULT '',
  decided_at   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (team_id, challenge_id)
);

-- Points the organiser gave a team or took away by hand, with the reason. points can be
-- negative.
CREATE TABLE IF NOT EXISTS adjustments (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id TEXT NOT NULL,
  points  INTEGER NOT NULL,
  reason  TEXT NOT NULL DEFAULT '',
  at      INTEGER NOT NULL
);

-- Which browsers have a team or dashboard code open, so the admin page can show how many
-- are online on each code. device is a random id the browser keeps; kind is team or
-- dashboard; owner is that team's or dashboard's id; seen is the last check-in, in ms.
CREATE TABLE IF NOT EXISTS presence (
  device TEXT PRIMARY KEY,
  kind   TEXT NOT NULL,
  owner  TEXT NOT NULL,
  seen   INTEGER NOT NULL
);

-- Walkthroughs for the organizers: how each challenge is solved. online says whether it can
-- be solved with free online tools alone; tools is a JSON list. Only ever sent to admins.
CREATE TABLE IF NOT EXISTS guides (
  challenge_id TEXT PRIMARY KEY,
  online       INTEGER NOT NULL DEFAULT 1,
  tools        TEXT NOT NULL DEFAULT '[]',
  summary      TEXT NOT NULL DEFAULT '',
  stuck        TEXT NOT NULL DEFAULT '',
  updated_at   INTEGER NOT NULL
);

-- The steps of a walkthrough, in order, each with an optional screenshot (base64).
CREATE TABLE IF NOT EXISTS guide_steps (
  id           TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL,
  sort         INTEGER NOT NULL,
  body         TEXT NOT NULL DEFAULT '',
  image_type   TEXT NOT NULL DEFAULT '',
  image_size   INTEGER NOT NULL DEFAULT 0,
  image        TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_guide_steps ON guide_steps(challenge_id, sort);

-- Every written answer a team sends (kind sent, with its body) and every marking (kind
-- marked, with its status and comment), kept for the game log. answers holds only the
-- latest one per team and challenge.
CREATE TABLE IF NOT EXISTS answer_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id      TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  kind         TEXT NOT NULL,
  body         TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT '',
  comment      TEXT NOT NULL DEFAULT '',
  at           INTEGER NOT NULL
);

INSERT OR IGNORE INTO config (k, v) VALUES ('event',
  '{"name":"The Final Cut","subtitle":"","open":1,"renames":1,"freeze":0,"frozenAt":0,"startsAt":0,"endsAt":0,"firstBlood":0}');

-- A placeholder so the board has something to score before the real challenges go in:
-- one button, one point. Delete it, hide it or edit it from the Admin tab.
INSERT OR IGNORE INTO challenges (id, title, category, points, description, flag, ignore_case, visible, click, created_at) VALUES
  ('warmup', 'Click here for a point', 'Warm-up', 1,
   'A placeholder until the real challenges arrive. Press the button and your team gets one point.',
   '', 1, 1, 1, 0);
