/**
 * South CTA CTF API  ·  Cloudflare Pages Function
 * Serves /api/sctactf/*  on the same origin as the site, so the page needs no
 * CORS and the site's `connect-src 'self'` CSP needs no change.
 *
 * Bindings expected:
 *   CTF_DB     D1 database. The Function creates and upgrades its own tables (see SCHEMA).
 *   ADMIN_KEY  secret; the owner's admin code, typed into the same box as every other code
 *
 * Three kinds of code, all typed into one box on the landing screen:
 *   admin      Opens the organiser panel. Three levels:
 *                owner  the ADMIN_KEY secret. Not stored in the database. Can do everything.
 *                super  an admin code that can also add and remove ordinary admin codes.
 *                admin  runs the event, but cannot mint, change or remove admin codes.
 *   team       a join code for a team's devices. Sees the board, can submit flags.
 *   dashboard  a view-only code for a projector or an observer. Cannot submit.
 *
 * Nothing about the event is public. /state needs a team or dashboard code.
 */

const CACHE_SECONDS = 120;    // how long a cached board may be reused at most; see sharedState()
// A real change (a solve, an organiser edit, a challenge opening) raises the revision and drops
// the cache at once, so the board still updates the instant anything happens. This only caps how
// often an unchanged board is re-read from the database, so a higher number cuts idle reads
// without any visible delay.
const WRONG_PER_MINUTE = 5;   // wrong flags, per team per challenge
const FAIL_WINDOW_MS = 10 * 60_000;
const FAIL_LIMIT = 100;
// The master key (the owner's ADMIN_KEY), typed by a super admin to end the event alone or to
// reset it. Wrong tries are counted per admin, so a leaked super admin code cannot be used to
// guess it: this many per FAIL_WINDOW_MS, then it waits.
// Codes an admin may type in by hand per FAIL_WINDOW_MS. Plenty for setting up an event,
// far too few to use "is this code free?" as a way to guess the ADMIN_KEY.
const CUSTOM_CODE_TRIES = 20;
const MASTER_TRIES = 5;       // wrong codes per network per window; a class shares one IP, so this is generous
// What a device is told when an organizer signs everyone out. The page shows its thank-you screen.
const SIGNED_OUT = "Signed out by the organizer. Thanks for playing!";
const MAX_BODY = 16 * 1024;
const MAX_BODY_CHALLENGE = 96 * 1024;   // a long description, its answers, hints and links
const MAX_BODY_IMPORT = 1_450_000;      // a whole event's challenges in one file
const MAX_IMPORT = 500;                 // challenges in one file
const EXPORT_PART_BYTES = 1_000_000;    // an export is cut into parts no larger than this, so each fits back in
const MAX_BODY_FILE = 1_450_000;        // a 1 MB attachment as base64, plus the JSON around it
const MAX_FILE_BYTES = 1_000_000;       // D1 holds at most 2 MB in one value; base64 adds a third
const MAX_FILES_PER_CHALLENGE = 5;
const MAX_FLAG_LEN = 200;               // one typed answer
const MAX_FLAGS_LEN = 1200;             // every accepted answer of one challenge, one per line
const MAX_DESC_LEN = 8000;
const MAX_HINTS = 6;
const MAX_HINT_LEN = 1000;
const MAX_LINKS = 8;
const MAX_NOTE_LEN = 280;
const MAX_ANSWER_LEN = 2000;            // a written answer for the organiser to mark
const MAX_REASON_LEN = 120;
const ANSWER_COOLDOWN_MS = 10_000;
const MAX_NAME_LEN = 60;
const RENAME_COOLDOWN_MS = 10_000;
const MAX_POINTS = 10_000;
const CODE_ALPHABET = "ACDEFGHJKLMNPQRTUVWXY3479"; // no O/0, I/1, S/5, B/8
const CODE_LEN = 6;           // 25^6 = 244 million, against a dozen live codes
const CUSTOM_CODE = /^[A-Z0-9]{5,12}$/;
const ADMIN_CODE = /^[A-Z0-9]{8,24}$/;  // extra admin codes are longer: they open everything
const ADMIN_CODE_LEN = 10;
const LOOKUP_CODE = /^[A-Z0-9]{4,12}$/;

/* ---------- the database looks after itself ----------
 * Every table and every column this file uses is created here if it is missing, the first
 * time an isolate handles a request. A deploy therefore never has to be paired with a
 * manual SQL step, and a brand-new empty D1 database works as soon as it is bound.
 * sctactf/schema.sql describes the same shape for people; scripts-ci/check-sctactf-api.mjs
 * keeps the two identical. To change the shape: add to SCHEMA or COLUMNS, raise
 * SCHEMA_VERSION, and mirror it in schema.sql. */
const SCHEMA_VERSION = 8;
// Tables as they first shipped. Later columns are in COLUMNS, so that a table made by an
// older release and a table made today end up the same.
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, renamed_at INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS dashboards (id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS admins (id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, super INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS entry_failures (ip TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_entry_failures_ip ON entry_failures(ip, at)",
  "CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Misc', points INTEGER NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '', flag TEXT NOT NULL, ignore_case INTEGER NOT NULL DEFAULT 1, visible INTEGER NOT NULL DEFAULT 1, click INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS solves (team_id TEXT NOT NULL, challenge_id TEXT NOT NULL, points INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (team_id, challenge_id))",
  "CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, team_id TEXT NOT NULL, challenge_id TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_attempts_recent ON attempts(team_id, challenge_id, at)",
  "CREATE TABLE IF NOT EXISTS hints (id TEXT PRIMARY KEY, challenge_id TEXT NOT NULL, body TEXT NOT NULL, cost INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_hints_challenge ON hints(challenge_id, sort)",
  "CREATE TABLE IF NOT EXISTS hint_unlocks (team_id TEXT NOT NULL, hint_id TEXT NOT NULL, challenge_id TEXT NOT NULL, cost INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (team_id, hint_id))",
  // data is last on purpose: listing files by name and size then never has to walk past it.
  "CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, challenge_id TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_files_challenge ON files(challenge_id)",
  "CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS answers (team_id TEXT NOT NULL, challenge_id TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', comment TEXT NOT NULL DEFAULT '', decided_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (team_id, challenge_id))",
  "CREATE TABLE IF NOT EXISTS adjustments (id INTEGER PRIMARY KEY AUTOINCREMENT, team_id TEXT NOT NULL, points INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS presence (device TEXT PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL, seen INTEGER NOT NULL)",
  // Every written answer a team sends and every marking, kept for the game log. `answers`
  // holds only the latest one per team and challenge.
  // Walkthroughs for the organizers: how each challenge is solved, step by step, with a
  // screenshot per step. Only ever sent to admins.
  "CREATE TABLE IF NOT EXISTS guides (challenge_id TEXT PRIMARY KEY, online INTEGER NOT NULL DEFAULT 1, tools TEXT NOT NULL DEFAULT '[]', summary TEXT NOT NULL DEFAULT '', stuck TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS guide_steps (id TEXT PRIMARY KEY, challenge_id TEXT NOT NULL, sort INTEGER NOT NULL, body TEXT NOT NULL DEFAULT '', image_type TEXT NOT NULL DEFAULT '', image_size INTEGER NOT NULL DEFAULT 0, image TEXT NOT NULL DEFAULT '')",
  "CREATE INDEX IF NOT EXISTS idx_guide_steps ON guide_steps(challenge_id, sort)",
  "CREATE TABLE IF NOT EXISTS answer_log (id INTEGER PRIMARY KEY AUTOINCREMENT, team_id TEXT NOT NULL, challenge_id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL)",
];
// Columns added after a table first shipped: [the version that added it, table, column, definition].
const COLUMNS = [
  [1, "teams", "renamed_at", "INTEGER NOT NULL DEFAULT 0"],
  [1, "admins", "super", "INTEGER NOT NULL DEFAULT 0"],
  [1, "challenges", "click", "INTEGER NOT NULL DEFAULT 0"],
  [4, "challenges", "lenient", "INTEGER NOT NULL DEFAULT 0"],
  [4, "challenges", "difficulty", "TEXT NOT NULL DEFAULT ''"],
  [4, "challenges", "author", "TEXT NOT NULL DEFAULT ''"],
  [4, "challenges", "sort", "INTEGER NOT NULL DEFAULT 0"],
  [4, "challenges", "opens_at", "INTEGER NOT NULL DEFAULT 0"],
  [4, "challenges", "requires", "TEXT NOT NULL DEFAULT ''"],
  [4, "challenges", "max_attempts", "INTEGER NOT NULL DEFAULT 0"],
  [4, "challenges", "links", "TEXT NOT NULL DEFAULT '[]'"],
  [4, "challenges", "decay", "INTEGER NOT NULL DEFAULT 0"],
  [4, "challenges", "min_points", "INTEGER NOT NULL DEFAULT 0"],
  [4, "solves", "bonus", "INTEGER NOT NULL DEFAULT 0"],
  [5, "challenges", "review", "INTEGER NOT NULL DEFAULT 0"],
  // A running count of a team's wrong flag submissions, for the accuracy figure on its own
  // score card. It only ever goes up, and a correct guess never touches it.
  [6, "teams", "wrong", "INTEGER NOT NULL DEFAULT 0"],
];
const DEFAULT_EVENT = { name: "The Final Cut", subtitle: "", open: 1, renames: 1, freeze: 0, frozenAt: 0, startsAt: 0, endsAt: 0, firstBlood: 0 };
// The revision: a counter that goes up with every write that changes what anyone sees.
// A cached board is only reused while the revision it was built at is still the current one.
// What is cached is this file's own data. Raise this when its shape changes, so a new
// release never reads an entry an older one wrote.
const CACHE_SHAPE = 3;
// Who is online. A browser that has a team or dashboard code open says so as it polls, at
// most once per PRESENCE_EVERY, and counts as online for ONLINE_MS after that. A page in a
// background tab still checks in about once a minute (main.js), so a student working in
// another tab is still counted. Nothing here touches the board, so it never forces a rebuild.
const PRESENCE_EVERY = 30 * 1000;
const ONLINE_MS = 150 * 1000;
const DEVICE_ID = /^[A-Za-z0-9]{16,40}$/;
// It rides in the same round trip as the code check, and writes nothing for a code that
// matches nobody or a browser that checked in less than PRESENCE_EVERY ago.
const presenceSql = (kind, table) =>
  `INSERT INTO presence (device, kind, owner, seen) SELECT ?1, '${kind}', id, ?2 FROM ${table} WHERE code = ?3 ` +
  "ON CONFLICT(device) DO UPDATE SET kind = excluded.kind, owner = excluded.owner, seen = excluded.seen " +
  `WHERE presence.seen < ?2 - ${PRESENCE_EVERY} OR presence.owner <> excluded.owner`;
const PRESENCE_TEAM = presenceSql("team", "teams");
const PRESENCE_DASH = presenceSql("dashboard", "dashboards");
// Ending the event takes two different admins: one asks, another confirms within this long.
const END_ASK_MS = 10 * 60 * 1000;
const BUMP_SQL = "INSERT INTO config (k, v) VALUES ('rev', '2') ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)";

let schemaReady = null;   // one promise per isolate
function ensureSchema(db) {
  if (!schemaReady) schemaReady = migrate(db).catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}
/** The schema version, read with one retry: a database call can fail for a moment. */
async function schemaVersion(db) {
  for (let i = 0; ; i++) {
    try {
      const row = await db.prepare("SELECT v FROM config WHERE k = 'schema'").first();
      return row ? Number(row.v) || 0 : 0;
    } catch (e) {
      // Only a missing config table means a brand-new database. Anything else (a moment
      // when D1 cannot answer) used to be read the same way, which set off a full rebuild
      // that failed too and turned every request into a "Server error" until it passed.
      if (/no such table/i.test(String(e && e.message))) return 0;
      if (i >= 1) throw e;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}
async function migrate(db) {
  const have = await schemaVersion(db);
  if (have >= SCHEMA_VERSION) return;
  // The free plan allows 50 database calls per request and a batch counts as one, so the
  // tables go in a single batch. One at a time is only the fallback.
  try { await db.batch(SCHEMA.map((sql) => db.prepare(sql))); }
  catch { for (const sql of SCHEMA) await db.prepare(sql).run(); }
  for (const [since, table, column, ddl] of COLUMNS) {
    if (since <= have) continue;
    try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`).run(); }
    catch (e) {
      // Refused because the column is already there (an older release made it, or another
      // isolate got here first)? Then there is nothing to do. Anything else is a failure.
      try { await db.prepare(`SELECT ${column} FROM ${table} LIMIT 0`).first(); } catch { throw e; }
    }
  }
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO config (k, v) VALUES ('event', ?)").bind(JSON.stringify(DEFAULT_EVENT)),
    db.prepare("INSERT OR IGNORE INTO config (k, v) VALUES ('rev', '1')"),
    db.prepare("INSERT INTO config (k, v) VALUES ('schema', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(String(SCHEMA_VERSION)),
  ]);
}

const json = (data, status = 200, extra = {}) => raw(JSON.stringify(data), status, extra);

const raw = (text, status = 200, extra = {}) =>
  new Response(text, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
      // Function responses do not pass through client/public/_headers, so this
      // has to be set here. The body is always JSON, never something to sniff.
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });

const bad = (reason, status = 400) => json({ ok: false, reason }, status);

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function newId() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 20);
}

function newCode(len = CODE_LEN) {
  const r = new Uint8Array(len);
  crypto.getRandomValues(r);
  let s = "";
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[r[i] % CODE_ALPHABET.length];
  return s;
}

async function hashIp(ip, pepper) {
  const bytes = new TextEncoder().encode(`sctactf|${pepper}|${ip}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  let hex = "";
  for (let i = 0; i < 12; i++) hex += digest[i].toString(16).padStart(2, "0");
  return hex;
}

/** The SHA-256 of some text, as 64 lowercase hex characters. */
async function sha256Hex(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  let hex = "";
  for (const b of digest) hex += b.toString(16).padStart(2, "0");
  return hex;
}

async function hmacHex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  let hex = "";
  for (let i = 0; i < 16; i++) hex += mac[i].toString(16).padStart(2, "0");
  return hex;
}
/** Proof that this exact code already came through /enter. Only the server can make one. */
const sign = (secret, code) => hmacHex(secret, `sctactf-session|${code}`);
/** Where cached boards are kept. Derived from the secret, so the address cannot be guessed. */
let cacheTag = { secret: "", tag: "" };   // per isolate; the secret never changes once made
async function cacheTagFor(secret) {
  if (cacheTag.secret !== secret) cacheTag = { secret, tag: await hmacHex(secret, "sctactf-cache-address") };
  return cacheTag.tag;
}

// Whatever arrives in a request is text or a number, or it is nothing. An object or a list
// where a name should be is not converted (converting one can be made to throw): it reads
// as empty, and the route then says what is missing.
const text = (v) => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
const str = (v, max) => text(v).trim().slice(0, max);
// A name people will read on a projector: no control characters, no runs of whitespace.
const cleanName = (v) => text(v).replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LEN);
const num = (v, d = 0) => {
  if (typeof v !== "number" && typeof v !== "string" && typeof v !== "boolean") return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const points = (v) => Math.max(0, Math.min(MAX_POINTS, Math.round(num(v, 0))));
const whole = (v, max) => Math.max(0, Math.min(max, Math.round(num(v, 0))));
const parseJson = (text, fallback) => { try { const v = JSON.parse(text); return v == null ? fallback : v; } catch { return fallback; } };

function parseEvent(text) {
  const c = parseJson(text, null);
  return c && typeof c === "object" ? { ...DEFAULT_EVENT, ...c } : { ...DEFAULT_EVENT };
}
async function readConfig(db) {
  const row = await db.prepare("SELECT v FROM config WHERE k = 'event'").first();
  return parseEvent(row ? row.v : "");
}

/** The event is over: two admins (or the master key) ended it, or the clock ran out. From then
 * on teams are sent each challenge's category, title, points and solves, and nothing that was
 * the challenge itself: no text, hints, files, links, or written answers. Minutes added back
 * bring it all back, because this is worked out on every build, never stored. */
function eventOver(config, now) {
  // From the end time itself (>=), the same moment the cached board is set to expire.
  return Boolean(config.ended) || Boolean(config.endsAt && now >= config.endsAt);
}

/** Not started: on hold until two admins (or a super admin) press START, or a start time
 * (a START countdown, or one set in the settings) is still ahead. On hold wins over a start
 * time, so nobody can start the event early by editing the settings while it is on hold. */
function notStarted(config, now) {
  return Boolean(config.waiting) || Boolean(config.startsAt && now < config.startsAt);
}

function submissionsClosed(config, now) {
  // Over wins over everything else: once the time is up, it is ended, never "not started".
  if (config.ended) return "The event has ended.";
  if (config.endsAt && now >= config.endsAt) return "The event has ended.";
  if (config.waiting) return "The event has not started yet.";
  if (!config.open) return "Submissions are closed.";
  if (config.startsAt && now < config.startsAt) return "The event has not started yet.";
  return null;
}

/* The event settings with the text they were stored as, so a write can say "only if nobody
 * changed them since" (putEventIf). */
async function readEventRaw(db) {
  const row = await db.prepare("SELECT v FROM config WHERE k = 'event'").first();
  const raw = row ? String(row.v) : null;
  return { raw, cfg: parseEvent(raw || "") };
}
/* Write the event settings only if they are still exactly what this request read (`raw`), so
 * two admins pressing things at the same moment cannot quietly undo each other: the second
 * write changes nothing, and the route says to look again. Check it with eventWritten(). */
function putEventIf(db, raw, cfg, extraWhere = "", extraBinds = []) {
  const v = JSON.stringify(cfg);
  return raw == null
    ? db.prepare(`INSERT INTO config (k, v) SELECT 'event', ? WHERE NOT EXISTS (SELECT 1 FROM config WHERE k = 'event')${extraWhere}`).bind(v, ...extraBinds)
    : db.prepare(`UPDATE config SET v = ? WHERE k = 'event' AND v = ?${extraWhere}`).bind(v, raw, ...extraBinds);
}
const eventWritten = (res) => Boolean(res && res.meta && res.meta.changes === 1);
/* Used up with an event write in the same batch: the ask (`k`, startask or endask) goes only
 * if that write went in, that is, if the event now reads exactly `cfg`. A write that lost a
 * race leaves the ask where it was, so it can still be confirmed. `askRaw`, when given, also
 * has to be the ask this request read. */
function dropAskIf(db, k, cfg, askRaw = null) {
  return askRaw == null
    ? db.prepare("DELETE FROM config WHERE k = ? AND EXISTS (SELECT 1 FROM config WHERE k = 'event' AND v = ?)").bind(k, JSON.stringify(cfg))
    : db.prepare("DELETE FROM config WHERE k = ? AND v = ? AND EXISTS (SELECT 1 FROM config WHERE k = 'event' AND v = ?)").bind(k, askRaw, JSON.stringify(cfg));
}
const RACED = "Someone changed the event at the same moment. Look again, then try once more.";
const TIME_UP = "Time is up. Add minutes on the clock first, then you can hold or start it again.";

/* ---------- patterns ----------
 * An answer line that starts with "re:" is a pattern. It is NOT handed to JavaScript's own
 * regular expressions: that engine backtracks, and a harmless-looking pattern such as
 * (a|aa)+ can take minutes on forty characters of the wrong input, with a student's guess
 * as the input. Patterns are compiled here into a small state machine that reads the guess
 * once, left to right, keeping the set of places it could be. The work is bounded by
 * (length of the guess) x (size of the pattern), whatever the pattern is.
 *
 * Supported, with the meaning they have in JavaScript: literals, . , [classes] and
 * [^classes] with ranges, \d \w \s and \D \W \S, groups ( ) and (?: ), | , and the repeats
 * * + ? {n} {n,} {n,m}. A brace that is not a repeat is just a brace, so flag{[0-9]+} works
 * as written. Refused when the challenge is saved: backreferences, lookahead and
 * lookbehind, \b, and ^ or $ anywhere but the two ends (the whole answer always has to
 * match, so they are never needed). */
/* pattern-engine:start */
const PATTERN_MAX_STATES = 2000;
const PATTERN_MAX_WORK = 20000;   // steps the compiler may take, whether or not they produce a state
const PATTERN_MAX_LEN = 200;
const patternCache = new Map();   // per isolate: source -> compiled, or the Error it raised

function parsePattern(source) {
  let src = source;
  if (src.startsWith("^")) src = src.slice(1);
  if (src.endsWith("$")) {
    let slashes = 0;
    for (let k = src.length - 2; k >= 0 && src[k] === "\\"; k--) slashes++;
    if (slashes % 2 === 0) src = src.slice(0, -1);   // an anchor, not an escaped dollar sign
  }
  let i = 0;
  const fail = (why) => { throw new Error(why); };
  const more = () => i < src.length;
  const lit = (c) => ({ t: "char", c });
  const REPEAT = /^\{(\d{1,3})(?:(,)(\d{1,3})?)?\}/;
  const repeatAt = (at) => REPEAT.exec(src.slice(at, at + 12));

  function parseAlt() {
    const options = [parseCat()];
    while (more() && src[i] === "|") { i++; options.push(parseCat()); }
    return options.length === 1 ? options[0] : { t: "alt", list: options };
  }
  function parseCat() {
    const list = [];
    while (more() && src[i] !== "|" && src[i] !== ")") list.push(parseRepeat());
    return list.length === 1 ? list[0] : { t: "cat", list };
  }
  function parseRepeat() {
    const node = parseAtom();
    if (!more()) return node;
    const c = src[i];
    let min, max;
    if (c === "*") { min = 0; max = Infinity; i++; }
    else if (c === "+") { min = 1; max = Infinity; i++; }
    else if (c === "?") { min = 0; max = 1; i++; }
    else if (c === "{") {
      const m = repeatAt(i);
      if (!m) return node;   // a brace that is not a repeat is just a brace
      min = Number(m[1]);
      max = m[2] ? (m[3] !== undefined ? Number(m[3]) : Infinity) : min;
      if (max < min) fail("A repeat such as {5,2} has its numbers the wrong way round.");
      if (min > 200 || (max !== Infinity && max > 200)) fail("A repeat count is at most 200.");
      i += m[0].length;
    } else return node;
    if (more() && src[i] === "?") i++;   // "as few as possible": the same set of answers
    if (more() && (src[i] === "*" || src[i] === "+" || src[i] === "?" || (src[i] === "{" && repeatAt(i)))) {
      fail("Two repeats in a row (such as a+*) mean nothing. Remove one.");
    }
    return { t: "rep", node, min, max };
  }
  function parseAtom() {
    const c = src[i++];
    if (c === "(") {
      if (src[i] === "?") {
        if (src[i + 1] === ":") i += 2;
        else {
          const named = /^\?<[A-Za-z_]\w*>/.exec(src.slice(i, i + 40));
          if (!named) fail("Lookahead and lookbehind are not supported in patterns.");
          i += named[0].length;
        }
      }
      const inner = parseAlt();
      if (src[i] !== ")") fail("A ( in the pattern is never closed.");
      i++;
      return inner;
    }
    if (c === "[") return parseSet();
    if (c === ".") return { t: "any" };
    if (c === "*" || c === "+" || c === "?" || (c === "{" && repeatAt(i - 1))) fail("A repeat (* + ? or {n}) in the pattern has nothing in front of it to repeat.");
    if (c === "^" || c === "$") fail("Leave ^ and $ out: the whole answer always has to match.");
    if (c === "\\") return parseEscape();
    return lit(c);
  }
  function parseEscape() {
    if (!more()) fail("The pattern ends with a lone backslash.");
    const e = src[i++];
    if ("dDwWsS".includes(e)) return { t: "class", k: e };
    if (e === "n") return lit("\n");
    if (e === "t") return lit("\t");
    if (e === "r") return lit("\r");
    if (e === "f") return lit("\f");
    if (e === "v") return lit("\v");
    if (e === "x" || e === "u") {
      const len = e === "x" ? 2 : 4;
      const hex = src.slice(i, i + len);
      if (hex.length !== len || /[^0-9A-Fa-f]/.test(hex)) fail(`\\${e} in the pattern needs ${len} hex digits after it.`);
      i += len;
      return lit(String.fromCharCode(parseInt(hex, 16)));
    }
    if (e >= "0" && e <= "9") fail("Backreferences such as \\1 are not supported in patterns.");
    if ((e >= "a" && e <= "z") || (e >= "A" && e <= "Z")) fail(`\\${e} is not supported in patterns.`);
    return lit(e);   // an escaped symbol is that symbol
  }
  function parseSet() {
    let neg = false;
    if (src[i] === "^") { neg = true; i++; }
    const items = [];
    for (;;) {
      if (!more()) fail("A [ in the pattern is never closed.");
      const c = src[i++];
      if (c === "]") break;
      let lo = c;
      if (c === "\\") {
        const n = parseEscape();
        if (n.t === "class") { items.push(n); continue; }
        lo = n.c;
      }
      if (src[i] === "-" && i + 1 < src.length && src[i + 1] !== "]") {
        i++;
        let hi = src[i++];
        if (hi === "\\") {
          const n = parseEscape();
          if (n.t === "class") fail("A range in [ ] cannot end in a class such as \\d.");
          hi = n.c;
        }
        if (hi < lo) fail("A range in [ ] is back to front.");
        items.push({ lo: lo.charCodeAt(0), hi: hi.charCodeAt(0) });
      } else items.push({ lo: lo.charCodeAt(0), hi: lo.charCodeAt(0) });
    }
    return { t: "set", neg, items };
  }

  const tree = parseAlt();
  if (more()) fail("A ) in the pattern has no ( to close.");
  return tree;
}

/** Compiles a pattern into states. Throws an Error whose message can be shown to the organiser. */
function compilePattern(source) {
  if (source.length > PATTERN_MAX_LEN) throw new Error(`A pattern is at most ${PATTERN_MAX_LEN} characters.`);
  const tree = parsePattern(source);
  // k: 0 one character, 1 any character, 2 a [set], 3 a class such as \d, 4 a fork, 5 matched
  const states = [];
  const add = (st) => {
    if (states.length >= PATTERN_MAX_STATES) throw new Error("That pattern is too large. Simplify it, or list the answers one per line.");
    states.push(st);
    return states.length - 1;
  };
  const repeatStep = () => { if (++work > PATTERN_MAX_WORK) throw tooLarge(); };
  // Built back to front: `next` is where to go once this piece has matched.
  // Repeats are written out, so a repeat of a repeat multiplies the work even when what is
  // repeated matches nothing and adds no state: ((a{0}){200}){200} is forty thousand steps
  // for an empty machine. The steps are counted for that reason, not only the states.
  let work = 0;
  const tooLarge = () => new Error("That pattern is too large. Simplify it, or list the answers one per line.");
  const build = (node, next) => {
    if (++work > PATTERN_MAX_WORK) throw tooLarge();
    switch (node.t) {
      case "char": return add({ k: 0, c: node.c, n: next });
      case "any": return add({ k: 1, n: next });
      case "set": return add({ k: 2, neg: node.neg, items: node.items, n: next });
      case "class": return add({ k: 3, cls: node.k, n: next });
      case "cat": {
        let n = next;
        for (let j = node.list.length - 1; j >= 0; j--) n = build(node.list[j], n);
        return n;
      }
      case "alt": {
        let n = build(node.list[node.list.length - 1], next);
        for (let j = node.list.length - 2; j >= 0; j--) { const a = build(node.list[j], next); n = add({ k: 4, a, b: n }); }
        return n;
      }
      default: {   // "rep"
        let n = next;
        if (node.max === Infinity) {
          const fork = add({ k: 4, a: -1, b: n });
          states[fork].a = build(node.node, fork);
          n = fork;
        } else {
          for (let j = node.min; j < node.max; j++) { repeatStep(); const after = n; const a = build(node.node, after); n = add({ k: 4, a, b: after }); }
        }
        for (let j = 0; j < node.min; j++) { repeatStep(); n = build(node.node, n); }
        return n;
      }
    }
  };
  const match = add({ k: 5 });
  const start = build(tree, match);
  return { states, start, match };
}

// How JavaScript folds case when a pattern ignores it.
function patternFold(c) {
  const u = c.toUpperCase();
  if (u.length !== 1) return c;
  if (c.charCodeAt(0) >= 128 && u.charCodeAt(0) < 128) return c;
  return u;
}
function patternClass(k, ch) {
  const code = ch.charCodeAt(0);
  let hit;
  if (k === "d" || k === "D") hit = code >= 48 && code <= 57;
  else if (k === "w" || k === "W") hit = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
  else hit = /\s/.test(ch);   // one character: nothing to backtrack over
  return k === "d" || k === "w" || k === "s" ? hit : !hit;
}
function patternTakes(st, ch, ic) {
  if (st.k === 0) return ic ? patternFold(ch) === patternFold(st.c) : ch === st.c;
  if (st.k === 1) return ch !== "\n" && ch !== "\r" && ch !== " " && ch !== " ";
  if (st.k === 3) return patternClass(st.cls, ch);
  const code = ch.charCodeAt(0);
  let up = code, low = code;
  if (ic) {
    up = patternFold(ch).charCodeAt(0);
    const l = ch.toLowerCase();
    if (l.length === 1) low = l.charCodeAt(0);
  }
  let hit = false;
  for (const it of st.items) {
    if (it.t === "class") { if (patternClass(it.k, ch)) { hit = true; break; } }
    else if ((code >= it.lo && code <= it.hi) || (ic && ((up >= it.lo && up <= it.hi) || (low >= it.lo && low <= it.hi)))) { hit = true; break; }
  }
  return st.neg ? !hit : hit;
}
/** Does the whole of `input` fit the compiled pattern? One pass, no backtracking. */
function patternMatches(prog, input, ic) {
  const { states, start, match } = prog;
  const seen = new Int32Array(states.length).fill(-1);
  const stack = [];
  const reach = (list, from, step) => {
    stack.length = 0;
    stack.push(from);
    while (stack.length) {
      const s = stack.pop();
      if (seen[s] === step) continue;
      seen[s] = step;
      const st = states[s];
      if (st.k === 4) { stack.push(st.a); stack.push(st.b); } else list.push(s);
    }
  };
  let cur = [], next = [];
  reach(cur, start, 0);
  for (let p = 0; p < input.length; p++) {
    const ch = input[p];
    next.length = 0;
    for (let j = 0; j < cur.length; j++) {
      const st = states[cur[j]];
      if (st.k !== 5 && patternTakes(st, ch, ic)) reach(next, st.n, p + 1);
    }
    if (!next.length) return false;
    const swap = cur; cur = next; next = swap;
  }
  return cur.includes(match);
}
/** The compiled pattern, from the cache when there. Throws the Error the compile raised. */
function patternFor(source) {
  let got = patternCache.get(source);
  if (got === undefined) {
    try { got = compilePattern(source); } catch (e) { got = e instanceof Error ? e : new Error("That pattern is not valid."); }
    if (patternCache.size > 300) patternCache.clear();
    patternCache.set(source, got);
  }
  if (got instanceof Error) throw got;
  return got;
}
/* pattern-engine:end */

/* ---------- answers ----------
 * A challenge's `flag` holds every accepted answer, one per line. A line that starts with
 * "re:" is a pattern the whole answer must match. A line that starts with "sha256:" holds
 * only the SHA-256 (hex) of the answer, for a flag the organizer was given as a hash and
 * never in plain text: it matches when the hash of exactly what was typed, trimmed at the
 * two ends, is that one (case always counts). With `lenient` on, the inside of a
 * wrapper such as flag{...} is accepted on its own, and so is a wrapped answer when the
 * stored one is bare, because students forget the wrapper far more often than they guess. */
const SHA256_LINE = /^sha256:/i;
/** Whether any accepted answer is stored as a hash, so the guess has to be hashed first. */
function hasHashedFlag(flag) {
  return String(flag || "").split("\n").some((line) => SHA256_LINE.test(line.trim()));
}
function unwrap(s) {
  const t = String(s).trim();
  const open = t.indexOf("{");
  if (open < 1 || open > 24 || !t.endsWith("}")) return null;
  for (let k = 0; k < open; k++) {
    const code = t.charCodeAt(k);
    const ok = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 45;
    if (!ok) return null;
  }
  return t.slice(open + 1, -1).trim();
}
function flagMatches(chal, guess, guessSha = "") {
  const ic = Number(chal.ignoreCase) === 1;
  const lenient = Number(chal.lenient) === 1;
  const norm = (s) => (ic ? String(s).trim().toLowerCase() : String(s).trim());
  const typed = String(guess).trim();
  const g = norm(typed);
  const gInner = lenient ? unwrap(typed) : null;
  let hit = false;   // no early exit: every answer is compared, so timing says nothing about which
  for (const line of String(chal.flag || "").split("\n")) {
    const want = line.trim();
    if (!want) continue;
    if (/^re:/i.test(want)) {
      try { if (patternMatches(patternFor(want.slice(3).trim()), typed, ic)) hit = true; }
      catch { /* a pattern that does not compile accepts nothing */ }
      continue;
    }
    if (SHA256_LINE.test(want)) {
      if (guessSha && timingSafeEqual(guessSha, want.slice(7).trim().toLowerCase())) hit = true;
      continue;
    }
    const w = norm(want);
    if (timingSafeEqual(g, w)) hit = true;
    if (lenient) {
      const wInner = unwrap(want);
      if (wInner !== null && timingSafeEqual(g, norm(wInner))) hit = true;
      if (gInner !== null && timingSafeEqual(norm(gInner), w)) hit = true;
    }
  }
  return hit;
}
/** Why a stored answer list is not acceptable, or null. */
function flagProblem(flag) {
  for (const line of String(flag).split("\n")) {
    const want = line.trim();
    if (SHA256_LINE.test(want) && !/^[0-9a-f]{64}$/i.test(want.slice(7).trim())) {
      return "After sha256: put the 64-character hex SHA-256 of the flag, and nothing else.";
    }
    if (!/^re:/i.test(want)) continue;
    const src = want.slice(3).trim();
    if (!src) return "A pattern needs something after re:";
    try { patternFor(src); } catch (e) { return e.message; }
  }
  return null;
}

/* ---------- scoring ----------
 * A solve is worth the challenge's value, less what the team spent on hints for that
 * challenge (never below zero), plus the first-blood bonus if it was the first.
 *
 * A challenge with `decay` set is worth less the more teams solve it. The first team to
 * solve it sees the full `points`, the value falls along a curve, and it sits at
 * `min_points` from the moment `decay` teams have it. Everyone who solved it holds the
 * current value, so an early solve is not worth more than a late one, only sooner. */
function dynamicValue(c, solves) {
  const initial = Number(c.points) || 0;
  const decay = Number(c.decay) || 0;
  if (decay <= 0) return initial;
  const min = Math.min(initial, Number(c.minPoints) || 0);
  const span = Math.max(1, decay - 1);        // solves after the first until the floor
  const n = Math.min(span, Math.max(0, solves - 1));
  return Math.max(min, Math.ceil(((min - initial) / (span * span)) * (n * n) + initial));
}
/** unlocks: rows of { teamId, chalId, cost }. Returns "team:challenge" -> points spent on hints. */
function hintSpending(unlocks) {
  const spent = new Map();
  for (const u of unlocks) {
    const cost = Number(u.cost) || 0;
    if (cost > 0) spent.set(`${u.teamId}:${u.chalId}`, (spent.get(`${u.teamId}:${u.chalId}`) || 0) + cost);
  }
  return spent;
}
function scoreSolves(solves, chalById, spent) {
  const counts = new Map();
  for (const s of solves) counts.set(s.chalId, (counts.get(s.chalId) || 0) + 1);
  return solves.map((s) => {
    const c = chalById.get(s.chalId);
    const base = c && Number(c.decay) > 0 ? dynamicValue(c, counts.get(s.chalId) || 0) : Number(s.points) || 0;
    const paid = spent.get(`${s.teamId}:${s.chalId}`) || 0;
    const bonus = Number(s.bonus) || 0;
    const out = { teamId: s.teamId, chalId: s.chalId, points: Math.max(0, base - paid) + bonus, at: s.at };
    // Who holds the first-blood bonus is decided in the database, in the insert itself. Two
    // solves a millisecond apart can carry timestamps in the other order, so a screen that
    // wants to say who was first goes by this, not by the times.
    if (bonus > 0) out.bonus = bonus;
    return out;
  });
}

/**
 * Which challenges are on the board at `now`, and what each one really sits behind.
 * rows: every challenge, with id, visible, opensAt, requires.
 *
 * A hidden challenge is not on the board, and nothing can sit behind it: hiding the one in
 * front (because it turned out to be broken, say) opens what was behind it.
 * A challenge that sits behind one that has not opened yet has not opened either: it
 * appears when the one in front does, and is locked behind it from then on.
 *
 * Returns Map id -> { on, opensAt, requires }: `on` is whether it is on the board now,
 * `opensAt` when it comes on (0 = no waiting), `requires` the id it is locked behind or "".
 */
function boardRules(rows, now) {
  const byId = new Map(rows.map((c) => [c.id, c]));
  const shown = (c) => c && Number(c.visible) === 1;
  const out = new Map();
  for (const c of rows) {
    const gate = c.requires ? byId.get(c.requires) : null;
    const requires = shown(gate) ? gate.id : "";
    // The latest opening time along the chain in front of it.
    let opensAt = Number(c.opensAt) || 0;
    const walked = new Set([c.id]);
    for (let at = shown(gate) ? gate : null; at && !walked.has(at.id); ) {
      walked.add(at.id);
      opensAt = Math.max(opensAt, Number(at.opensAt) || 0);
      const next = at.requires ? byId.get(at.requires) : null;
      at = shown(next) ? next : null;
    }
    out.set(c.id, { on: shown(c) && !(opensAt && opensAt > now), opensAt, requires });
  }
  return out;
}

const CHALLENGE_COLUMNS =
  "id, title, category, points, description, flag, ignore_case AS ignoreCase, lenient, visible, click, review, difficulty, author, sort, " +
  "opens_at AS opensAt, requires, max_attempts AS maxAttempts, links, decay, min_points AS minPoints, created_at AS createdAt";

function cleanLinks(v) {
  const list = Array.isArray(v) ? v : parseJson(typeof v === "string" ? v : "[]", []);
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== "object") continue;
    const url = str(item.url, 500);
    if (!/^https:\/\/[^\s<>"']+$/i.test(url)) continue;   // https only: nothing scriptable, nothing local
    out.push({ label: str(item.label, 80) || url.replace(/^https:\/\//i, "").slice(0, 60), url });
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

/**
 * The shared state, built once and cached for everyone. `pub` is what any team or dashboard
 * may see. `gated` holds the text of challenges that sit behind another challenge: it stays
 * on the server and is handed to a team only once that team has solved the one in front.
 * `rev` is the revision the data was read at (same transaction), and `until` is the next
 * moment the board changes by itself with nothing written: the event starting, or a
 * challenge opening. Zero means no such moment.
 */
/** The earliest of these moments that is set, or 0 for none (never Infinity: that would
 * reach the cache as null and the board would be reused until its backstop expired). */
function nextChange(moments) {
  const set = moments.filter((x) => Number(x) > 0);
  return set.length ? Math.min(...set) : 0;
}

async function buildState(db) {
  const now = Date.now();
  const [cfgR, revR, teamsR, chalR, solvesR, hintsR, unlocksR, filesR, notesR, adjR] = await db.batch([
    db.prepare("SELECT v FROM config WHERE k = 'event'"),
    db.prepare("SELECT v FROM config WHERE k = 'rev'"),
    db.prepare("SELECT id, name FROM teams ORDER BY created_at ASC"),
    db.prepare(`SELECT ${CHALLENGE_COLUMNS} FROM challenges`),
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, points, bonus, at FROM solves"),
    db.prepare("SELECT id, challenge_id AS chalId, cost FROM hints ORDER BY sort ASC, created_at ASC"),
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, cost FROM hint_unlocks WHERE cost > 0"),
    db.prepare("SELECT id, challenge_id AS chalId, name, size FROM files ORDER BY created_at ASC"),
    db.prepare("SELECT id, body, at FROM notes ORDER BY id DESC LIMIT 5"),
    db.prepare("SELECT id, team_id AS teamId, points, reason, at FROM adjustments ORDER BY id ASC"),
  ]);

  const config = parseEvent(cfgR.results.length ? cfgR.results[0].v : "");
  // Once it is over (ended, or the time ran out) the board shows it as over, never as not
  // started, even if a start time was left behind.
  const started = eventOver(config, now) || !notStarted(config, now);
  const frozen = config.freeze && config.frozenAt ? config.frozenAt : 0;

  // `open` is what is on the board right now. Scoring looks at every challenge, shown or not,
  // so a solve keeps the same value whether or not its challenge is currently hidden.
  const open = [], chalById = new Map(), everyChal = new Map();
  const rules = boardRules(chalR.results, now);
  let waiting = 0, nextAt = 0;
  for (const c of chalR.results) {
    everyChal.set(c.id, c);
    if (Number(c.visible) !== 1) continue;
    const rule = rules.get(c.id);
    if (!rule.on) { waiting++; nextAt = nextAt ? Math.min(nextAt, rule.opensAt) : rule.opensAt; continue; }
    open.push(c); chalById.set(c.id, c);
  }

  // While the board is frozen, everyone but the organiser sees it as it stood at the freeze.
  // Hint spending needs no such cut: a hint only costs anything before the solve it reduces.
  const shown = frozen ? solvesR.results.filter((r) => r.at <= frozen) : solvesR.results;
  const solves = scoreSolves(shown, everyChal, hintSpending(unlocksR.results));

  const counts = new Map();
  for (const s of solves) counts.set(s.chalId, (counts.get(s.chalId) || 0) + 1);
  const hintsOf = new Map(), filesOf = new Map();
  for (const h of hintsR.results) { if (!hintsOf.has(h.chalId)) hintsOf.set(h.chalId, []); hintsOf.get(h.chalId).push({ id: h.id, cost: Number(h.cost) || 0 }); }
  for (const f of filesR.results) { if (!filesOf.has(f.chalId)) filesOf.set(f.chalId, []); filesOf.get(f.chalId).push({ id: f.id, name: f.name, size: f.size }); }

  // What each decaying challenge is really worth right now, by the true number of solves,
  // whatever the frozen board shows. It never leaves the server as it is: it is only used
  // to tell a team the real value of its own solves.
  const trueCounts = new Map();
  for (const s of solvesR.results) trueCounts.set(s.chalId, (trueCounts.get(s.chalId) || 0) + 1);
  const live = {};
  for (const c of chalR.results) if (Number(c.decay) > 0) live[c.id] = dynamicValue(c, trueCounts.get(c.id) || 0);

  const over = eventOver(config, now);
  const challenges = [], gated = {};
  for (const c of started ? open : []) {
    const requires = rules.get(c.id).requires;
    const body = {
      description: c.description || "",
      links: cleanLinks(c.links),
      hints: hintsOf.get(c.id) || [],
      files: filesOf.get(c.id) || [],
    };
    const head = {
      id: c.id, title: c.title, category: c.category, click: Number(c.click) === 1 ? 1 : 0, review: Number(c.review) === 1 ? 1 : 0,
      // For a decaying challenge: what it would be worth to the next team to solve it.
      points: Number(c.decay) > 0 ? dynamicValue(c, (counts.get(c.id) || 0) + 1) : Number(c.points) || 0,
      difficulty: c.difficulty || "", author: c.author || "", sort: Number(c.sort) || 0,
      maxAttempts: Number(c.maxAttempts) || 0, dynamic: Number(c.decay) > 0 ? 1 : 0, requires,
    };
    // Over: the challenge is put away. Its name, category, points and solves stay on the board.
    if (over) challenges.push({ ...head, description: "", links: [], hints: [], files: [] });
    else if (requires) { gated[c.id] = body; challenges.push({ ...head, description: "", links: [], hints: [], files: [] }); }
    else challenges.push({ ...head, ...body });
  }

  return {
    rev: revR.results.length ? Number(revR.results[0].v) || 0 : 0,
    // The next moment this board changes by itself: the start, a challenge opening, or the
    // clock running out (when the challenges are put away). A cached board is rebuilt then.
    until: nextChange([started ? nextAt : config.waiting ? 0 : config.startsAt, !over && config.endsAt > now ? config.endsAt : 0]),
    pub: {
      config,
      teams: teamsR.results,
      challenges,
      solves,
      // Points the organiser gave or took by hand, each with its reason. Frozen like solves.
      adjustments: frozen ? adjR.results.filter((x) => x.at <= frozen) : adjR.results,
      notes: notesR.results,
      upcoming: started ? { count: waiting, nextAt } : { count: 0, nextAt: 0 },
      now,
    },
    gated,
    live,
    // What the per-team part has to look up, so a poll costs nothing it does not need.
    needs: {
      hints: hintsR.results.length > 0,
      attempts: open.some((c) => Number(c.maxAttempts) > 0),
      answers: open.some((c) => Number(c.review) === 1),
    },
  };
}

/**
 * What only one team may know and the database has to be asked for: its own solves (the
 * shared list hides recent ones while the board is frozen), the hints it has opened and
 * what they cost it, and how many guesses it has used where guesses are limited.
 * It depends on nothing but the team and the revision, which is what lets it be cached.
 */
async function teamPrivate(db, state, teamId) {
  const stmts = [db.prepare("SELECT challenge_id AS chalId, points, bonus, at FROM solves WHERE team_id = ?").bind(teamId)];
  if (state.needs.hints) stmts.push(db.prepare("SELECT u.hint_id AS id, u.challenge_id AS chalId, u.cost AS cost, h.body AS body FROM hint_unlocks u JOIN hints h ON h.id = u.hint_id WHERE u.team_id = ?").bind(teamId));
  if (state.needs.attempts) stmts.push(db.prepare("SELECT challenge_id AS chalId, COUNT(*) AS n FROM attempts WHERE team_id = ? GROUP BY challenge_id").bind(teamId));
  if (state.needs.answers) stmts.push(db.prepare("SELECT challenge_id AS chalId, body, at, status, comment FROM answers WHERE team_id = ?").bind(teamId));
  const out = await db.batch(stmts);
  let at = 1;

  const priv = { mine: [] };
  const spent = {};
  if (state.needs.hints) {
    priv.hints = {};
    for (const h of out[at++].results) {
      priv.hints[h.id] = h.body;
      if (Number(h.cost) > 0) spent[h.chalId] = (spent[h.chalId] || 0) + Number(h.cost);
    }
    priv.spent = spent;
  }
  if (state.needs.attempts) {
    // Only where guesses are limited: nothing else about a wrong guess is anyone's business.
    const capped = new Set(state.pub.challenges.filter((c) => c.maxAttempts > 0).map((c) => c.id));
    priv.attempts = {};
    for (const r of out[at++].results) if (capped.has(r.chalId)) priv.attempts[r.chalId] = r.n;
  }

  if (state.needs.answers) {
    // What the team wrote for the organiser to mark, and what came of it.
    priv.answers = {};
    for (const a of out[at++].results) priv.answers[a.chalId] = { body: a.body, at: a.at, status: a.status, comment: a.comment };
  }
  // A team is always told what its own solves are really worth, by the same sum the
  // organiser sees: the challenge's value now, less this team's hints, plus its bonus. While
  // the board is frozen the shared list stands still, but a team's own score does not.
  priv.mine = out[0].results.map((s) => {
    const base = s.chalId in state.live ? state.live[s.chalId] : Number(s.points) || 0;
    const bonus = Number(s.bonus) || 0;
    const row = { teamId, chalId: s.chalId, at: s.at, points: Math.max(0, base - (spent[s.chalId] || 0)) + bonus };
    if (bonus > 0) row.bonus = bonus;
    return row;
  });
  return priv;
}

/** Everything, for the Admin tab: codes, flags, hidden challenges, hints, wrong guesses. */
/** Who an admin is, for the two-admin end of the event. The owner (ADMIN_KEY) has no row. */
const adminKey = (who) => (who.root ? "owner" : String(who.id));
const adminName = (who) => (who.root ? "Owner" : String(who.name || "An admin"));

/** The event as it is once ended: closed, freeze lifted for the true final standings, and
 * what it was before kept so the end can be undone. */
function endedConfig(prev, now, endedBy) {
  return {
    ...prev,
    ended: 1, endedAt: now, endedBy,
    endPrev: { open: prev.open ? 1 : 0, freeze: prev.freeze ? 1 : 0, frozenAt: prev.frozenAt || 0 },
    open: 0, freeze: 0, frozenAt: 0,
  };
}

async function adminState(db, who) {
  const now = Date.now();
  const [cfgR, teamsR, dashR, chalR, solvesR, attemptsR, adminsR, hintsR, unlocksR, filesR, notesR, answersR, adjR, onlineR, askR, startAskR, guidesR] = await db.batch([
    db.prepare("SELECT v FROM config WHERE k = 'event'"),
    db.prepare("SELECT id, name, code FROM teams ORDER BY created_at ASC"),
    db.prepare("SELECT id, name, code FROM dashboards ORDER BY created_at ASC"),
    db.prepare(`SELECT ${CHALLENGE_COLUMNS} FROM challenges`),
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, points, bonus, at FROM solves"),
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, value, at FROM attempts ORDER BY at DESC LIMIT 100"),
    db.prepare("SELECT id, name, code, super FROM admins ORDER BY created_at ASC"),
    db.prepare("SELECT id, challenge_id AS chalId, body, cost FROM hints ORDER BY sort ASC, created_at ASC"),
    db.prepare("SELECT team_id AS teamId, hint_id AS hintId, challenge_id AS chalId, cost, at FROM hint_unlocks ORDER BY at DESC"),
    db.prepare("SELECT id, challenge_id AS chalId, name, size FROM files ORDER BY created_at ASC"),
    db.prepare("SELECT id, body, at FROM notes ORDER BY id DESC LIMIT 20"),
    // Waiting ones first, oldest first among them: that is the order to mark them in.
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, body, at, status, comment, decided_at AS decidedAt FROM answers ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, CASE status WHEN 'pending' THEN at ELSE -decided_at END LIMIT 300"),
    db.prepare("SELECT id, team_id AS teamId, points, reason, at FROM adjustments ORDER BY id DESC"),
    db.prepare("SELECT kind, owner, COUNT(*) AS n FROM presence WHERE seen > ? GROUP BY kind, owner").bind(now - ONLINE_MS),
    db.prepare("SELECT v FROM config WHERE k = 'endask'"),
    db.prepare("SELECT v FROM config WHERE k = 'startask'"),
    db.prepare("SELECT g.challenge_id AS chalId, g.online, (SELECT COUNT(*) FROM guide_steps s WHERE s.challenge_id = g.challenge_id) AS steps FROM guides g"),
  ]);

  // How many browsers have each team's and each dashboard's code open right now.
  const online = { team: {}, dashboard: {} };
  for (const r of onlineR.results) if (online[r.kind]) online[r.kind][r.owner] = Number(r.n) || 0;
  // A request to end the event that waits for a second admin. Expired ones are not shown.
  const ask = parseJson(askR.results.length ? askR.results[0].v : "", null);
  const endReq = ask && ask.exp > now ? { name: String(ask.name || ""), at: ask.at, exp: ask.exp, mine: ask.by === adminKey(who) } : null;
  // The same for an ask to start, with the countdown it asked for (seconds).
  const sAsk = parseJson(startAskR.results.length ? startAskR.results[0].v : "", null);
  const startReq = sAsk && sAsk.exp > now ? { name: String(sAsk.name || ""), at: sAsk.at, exp: sAsk.exp, delay: Number(sAsk.delay) || 0, mine: sAsk.by === adminKey(who) } : null;

  const chalById = new Map(chalR.results.map((c) => [c.id, c]));
  const hintsOf = new Map(), filesOf = new Map();
  for (const h of hintsR.results) { if (!hintsOf.has(h.chalId)) hintsOf.set(h.chalId, []); hintsOf.get(h.chalId).push({ id: h.id, body: h.body, cost: Number(h.cost) || 0 }); }
  for (const f of filesR.results) { if (!filesOf.has(f.chalId)) filesOf.set(f.chalId, []); filesOf.get(f.chalId).push({ id: f.id, name: f.name, size: f.size }); }

  return {
    config: parseEvent(cfgR.results.length ? cfgR.results[0].v : ""),
    teams: teamsR.results,
    dashboards: dashR.results,
    // You are only shown the admin codes you are allowed to manage: the owner sees them all,
    // a super admin sees the ordinary ones, an ordinary admin sees none.
    level: who.root ? "owner" : who.super ? "super" : "admin",
    admins: who.root ? adminsR.results : who.super ? adminsR.results.filter((x) => Number(x.super) !== 1) : [],
    challenges: chalR.results.map((c) => ({ ...c, links: cleanLinks(c.links), hints: hintsOf.get(c.id) || [], files: filesOf.get(c.id) || [] })),
    solves: scoreSolves(solvesR.results, chalById, hintSpending(unlocksR.results)),
    unlocks: unlocksR.results,
    answers: answersR.results,
    adjustments: adjR.results,
    attempts: attemptsR.results,
    notes: notesR.results,
    // Which challenges have a walkthrough (the text and pictures come from admin/guide/<id>).
    guides: guidesR.results.map((g) => ({ chalId: g.chalId, online: Number(g.online) === 1 ? 1 : 0, steps: Number(g.steps) || 0 })),
    online,
    endReq,
    startReq,
    now,
  };
}

/**
 * Reads a challenge out of a request or an import, on top of what is stored (`cur`) when it
 * is an edit. Returns { row, hints } or { error }. One place, so adding, editing and
 * importing can never disagree about what a valid challenge is.
 */
function readChallenge(b, cur) {
  const has = (k) => b[k] !== undefined && b[k] !== null;
  const row = cur ? { ...cur } : {
    title: "", category: "Misc", points: 0, description: "", flag: "", ignoreCase: 1, lenient: 0, visible: 1, click: 0, review: 0,
    difficulty: "", author: "", sort: 0, opensAt: 0, requires: "", maxAttempts: 0, links: "[]", decay: 0, minPoints: 0,
  };
  if (has("title")) row.title = str(b.title, MAX_NAME_LEN);
  if (has("category")) row.category = str(b.category, 40) || "Misc";
  if (has("points")) row.points = points(b.points);
  if (has("description")) row.description = text(b.description).replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim().slice(0, MAX_DESC_LEN);
  // An edit that sends no answer keeps the one it has.
  const flagGiven = has("flag") ? text(b.flag) : has("flags") && Array.isArray(b.flags) ? b.flags.map(text).join("\n") : null;
  // A page that was loaded before answers could be a list edits them in a one-line box,
  // which drops the line breaks, and sends the result back with every save. That run-together
  // text is recognised and ignored, so an old tab cannot fuse "one" and "two" into "onetwo".
  const fused = cur && flagGiven !== null && cur.flag.includes("\n") && !/[\r\n]/.test(flagGiven) && flagGiven.trim() === cur.flag.replace(/\n/g, "");
  if (flagGiven !== null && !fused && (flagGiven.trim() !== "" || !cur)) {
    const lines = flagGiven.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
    // Refused, not trimmed: an answer cut short is an answer nobody can type.
    if (lines.some((l) => l.length > MAX_FLAG_LEN)) return { error: `An answer is at most ${MAX_FLAG_LEN} characters.` };
    row.flag = lines.join("\n");
    if (row.flag.length > MAX_FLAGS_LEN) return { error: "That is too many answers for one challenge. Use a pattern (a line starting with re:) instead." };
  }
  if (has("ignoreCase")) row.ignoreCase = b.ignoreCase ? 1 : 0;
  if (has("lenient")) row.lenient = b.lenient ? 1 : 0;
  if (has("visible")) row.visible = b.visible ? 1 : 0;
  if (has("click")) row.click = b.click ? 1 : 0;
  if (has("review")) row.review = b.review ? 1 : 0;
  if (has("difficulty")) row.difficulty = str(b.difficulty, 20);
  if (has("author")) row.author = str(b.author, 60);
  if (has("sort")) row.sort = Math.max(-9999, Math.min(9999, Math.round(num(b.sort, 0))));
  if (has("opensAt")) row.opensAt = Math.max(0, Math.round(num(b.opensAt, 0)));
  if (has("requires")) row.requires = str(b.requires, 40);
  if (has("maxAttempts")) row.maxAttempts = whole(b.maxAttempts, 1000);
  if (has("links")) row.links = JSON.stringify(cleanLinks(b.links));
  if (has("decay")) row.decay = whole(b.decay, 1000);
  if (has("minPoints")) row.minPoints = points(b.minPoints);
  if (row.minPoints > row.points) row.minPoints = row.points;

  if (!row.title) return { error: "Give it a title." };
  if (row.click && row.review) return { error: "A challenge is either one-click or marked by the organiser, not both." };
  if (!row.click && !row.review && !row.flag) return { error: "Give it a flag, or make it a one-click challenge." };
  const why = flagProblem(row.flag);
  if (why) return { error: why };

  let hints = null;
  if (has("hints")) {
    if (!Array.isArray(b.hints)) return { error: "Hints must be a list." };
    hints = [];
    for (const h of b.hints) {
      const text = str(h && h.body, MAX_HINT_LEN);
      if (!text) continue;
      hints.push({ id: str(h.id, 40), body: text, cost: points(h.cost) });
      if (hints.length > MAX_HINTS) return { error: `A challenge can have at most ${MAX_HINTS} hints.` };
    }
  }
  return { row, hints };
}
/**
 * `behind` maps a challenge id to the id it sits behind ("" for none), for the event as it
 * would be after a change. Follows the chain from `from`. Returns the id where the chain
 * comes back on itself, or null if it ends. Nobody could ever open a challenge on a loop,
 * or one that leads into a loop, so either is refused. The whole chain is followed,
 * however long it is.
 */
function loopFrom(behind, from) {
  const walked = new Set([from]);
  for (let at = behind.get(from); at; at = behind.get(at)) {
    if (walked.has(at)) return at;
    walked.add(at);
  }
  return null;
}
const CHALLENGE_WRITE =
  "title = ?, category = ?, points = ?, description = ?, flag = ?, ignore_case = ?, lenient = ?, visible = ?, click = ?, review = ?, " +
  "difficulty = ?, author = ?, sort = ?, opens_at = ?, requires = ?, max_attempts = ?, links = ?, decay = ?, min_points = ?";
const challengeValues = (r) => [
  r.title, r.category, r.points, r.description, r.flag, r.ignoreCase, r.lenient, r.visible, r.click, r.review,
  r.difficulty, r.author, r.sort, r.opensAt, r.requires, r.maxAttempts, r.links, r.decay, r.minPoints,
];
function hintStatements(db, chalId, hints, existingIds) {
  const stmts = [], keep = new Set();
  hints.forEach((h, i) => {
    if (h.id && existingIds.has(h.id)) {
      keep.add(h.id);
      stmts.push(db.prepare("UPDATE hints SET body = ?, cost = ?, sort = ? WHERE id = ? AND challenge_id = ?").bind(h.body, h.cost, i, h.id, chalId));
    } else {
      stmts.push(db.prepare("INSERT INTO hints (id, challenge_id, body, cost, sort, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(newId(), chalId, h.body, h.cost, i, Date.now()));
    }
  });
  for (const id of existingIds) {
    if (keep.has(id)) continue;
    // A hint that is taken away gives back what it cost.
    stmts.push(db.prepare("DELETE FROM hint_unlocks WHERE hint_id = ?").bind(id));
    stmts.push(db.prepare("DELETE FROM hints WHERE id = ?").bind(id));
  }
  return stmts;
}

function bodyLimit(route) {
  if (route === "admin/file/add" || route === "admin/guide/step") return MAX_BODY_FILE;
  if (route === "admin/import") return MAX_BODY_IMPORT;
  if (route === "admin/challenge/add" || route === "admin/challenge/update") return MAX_BODY_CHALLENGE;
  return MAX_BODY;
}

/** A file name that is safe to show, to save under, and to put in a header. */
function safeFileName(v) {
  const name = text(v).replace(/[^A-Za-z0-9._ -]/g, "_").replace(/^[. ]+/, "").replace(/\s+/g, " ").trim().slice(0, 80);
  return name || "file";
}

/** "2026-12-17 09:41:17 AM PST" to seconds after midnight, or null. */
function clockSeconds(v) {
  const m = /(\d{1,2}):(\d{2}):(\d{2}) (AM|PM)/.exec(text(v));
  if (!m) return null;
  return ((Number(m[1]) % 12) + (m[4] === "PM" ? 12 : 0)) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** A saved game cut down to what the DEMO replay shows. Solves are [seconds in, team, challenge, points]. */
function replayFrom(a) {
  if (!a || typeof a !== "object") return null;
  const ev = a.event && typeof a.event === "object" ? a.event : {};
  const t0 = clockSeconds(ev.started);
  const t1 = clockSeconds(ev.ended);
  if (t0 === null || t1 === null || t1 <= t0) return null;
  const rows = (Array.isArray(a.standings) ? a.standings : []).filter((r) => r && text(r.team));
  const teams = rows.map((r) => text(r.team).slice(0, 60));
  // Points given or taken by hand, per team: the replay adds them at the end, so its
  // podium matches the saved standings.
  const adjust = rows.map((r) => Math.round(Number(r.adjust) || 0));
  const challenges = (Array.isArray(a.challenges) ? a.challenges : []).map((c) => ({
    title: text(c && c.challenge).slice(0, 80),
    category: text(c && c.category).slice(0, 40),
    difficulty: text(c && c.difficulty).slice(0, 20),
    points: Math.max(0, Math.round(Number(c && c.points) || 0)),
    // The flag to show on a team's accepted line. Only a saved game that sets shownFlag on
    // a challenge has one (the right answer a team typed is never stored), and the live
    // challenges table, with its answer patterns, is never read here.
    flag: text(c && c.shownFlag).slice(0, 120),
  })).filter((c) => c.title);
  const solves = [];
  for (const s of Array.isArray(a.solves) ? a.solves : []) {
    const at = clockSeconds(s && s.at);
    const team = teams.indexOf(text(s && s.team));
    const chal = challenges.findIndex((c) => c.title === text(s && s.challenge));
    if (at === null || team < 0 || chal < 0) continue;
    solves.push([Math.max(0, at - t0), team, chal, Math.max(0, Math.round(Number(s.points) || 0))]);
  }
  solves.sort((x, y) => x[0] - y[0]);
  // Wrong guesses, exactly as typed (the owner's call: the showcase shows what teams tried).
  // A right answer is never stored, so no flag can come out here. Hints: which team, which
  // challenge, the cost. Never the hint's words.
  const wrong = [];
  for (const g of Array.isArray(a.wrongGuesses) ? a.wrongGuesses : []) {
    const at = clockSeconds(g && g.at);
    const team = teams.indexOf(text(g && g.team));
    const chal = challenges.findIndex((c) => c.title === text(g && g.challenge));
    if (at === null || team < 0 || chal < 0) continue;
    wrong.push([Math.max(0, at - t0), team, chal, text(g.value).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80)]);
  }
  wrong.sort((x, y) => x[0] - y[0]);
  const hints = [];
  for (const h of Array.isArray(a.hintsOpened) ? a.hintsOpened : []) {
    const at = clockSeconds(h && h.at);
    const team = teams.indexOf(text(h && h.team));
    const chal = challenges.findIndex((c) => c.title === text(h && h.challenge));
    if (at === null || team < 0 || chal < 0) continue;
    hints.push([Math.max(0, at - t0), team, chal, Math.max(0, Math.round(Number(h.cost) || 0))]);
  }
  hints.sort((x, y) => x[0] - y[0]);
  return {
    ok: true,
    name: text(ev.name).slice(0, 80),
    subtitle: text(ev.subtitle).slice(0, 80),
    title: text(a.archive).slice(0, 80),
    date: text(ev.started).slice(0, 10),
    startsAt: t0,
    seconds: t1 - t0,
    teams,
    challenges,
    solves,
    wrong,
    hints,
    adjust,
  };
}

export async function onRequest(context) {
  const { request, env, params, waitUntil } = context;

  if (!env.CTF_DB) {
    return json({ ok: false, reason: "The CTF_DB D1 binding is missing. See README.md." }, 500);
  }
  const db = env.CTF_DB;

  const segs = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  const route = segs.join("/");
  const method = request.method.toUpperCase();

  // This API is for the page on this origin and nothing else. A browser attaches Origin to
  // every cross-site POST, and a JSON content type forces a preflight that fails because
  // no CORS headers are ever sent. Together they stop another website from using a
  // visitor's browser to fire requests here, for example to burn a classroom's wrong-code
  // allowance. Codes travel in the request itself, never in a cookie, so there is no
  // ambient login for a forged request to borrow in the first place.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return bad("Cross-site requests are not accepted.", 403);

  let body = {};
  if (method === "POST") {
    if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) {
      return bad("Send JSON.", 415);
    }
    const limit = bodyLimit(route);
    const declared = Number(request.headers.get("content-length") || 0);
    if (declared > limit) return bad("That request is too large.", 413);
    const text = await request.text();
    if (text.length > limit) return bad("That request is too large.", 413);
    try { body = JSON.parse(text); } catch { body = {}; }
    if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
  }

  /* ---------- who is this? ----------
   * Every path that tests a code goes through resolveCode(), so guessing is throttled
   * per network no matter which route is used. Right answers are never counted.
   *
   * /enter hands back a token: an HMAC of the code under a random secret that the first
   * successful entry creates in D1, and that never leaves it.
   * A request that carries the right token for its code is not a guess, it is a device
   * that already got in, so it skips the throttle. That way one person hammering wrong
   * codes cannot freeze the classmates who share their network. A token is worthless
   * without its code and cannot be made without the secret. */

  const ipKey = () => hashIp(request.headers.get("cf-connecting-ip") || "local", env.ADMIN_KEY || "");

  /**
   * kinds: which kinds the caller is allowed to be on this route.
   * Returns { who } on success, or { deny: Response }.
   */
  async function resolveCode(input, kinds) {
    const typed = str(input, 200);
    // No code at all is not a guess. It is refused without a word to the database, so a
    // crawler that finds this address costs nothing.
    if (!typed) return { deny: invalid(kinds) };
    const norm = typed.toUpperCase();
    const token = str(request.headers.get("x-token"), 64);
    const lookup = LOOKUP_CODE.test(norm);
    const wantTeam = lookup && kinds.includes("team");
    const wantDash = lookup && kinds.includes("dashboard");
    const wantAdmin = ADMIN_CODE.test(norm) && kinds.includes("admin") && Boolean(env.ADMIN_KEY);
    const stmts = [
      db.prepare("SELECT v FROM config WHERE k = 'secret'"),
      db.prepare("SELECT v FROM config WHERE k = 'rev'"),
      db.prepare("SELECT v FROM config WHERE k = 'kick'"),
    ];
    if (wantTeam) stmts.push(db.prepare("SELECT id, name, wrong FROM teams WHERE code = ?").bind(norm));
    if (wantDash) stmts.push(db.prepare("SELECT id, name FROM dashboards WHERE code = ?").bind(norm));
    if (wantAdmin) stmts.push(db.prepare("SELECT id, name, super FROM admins WHERE code = ?").bind(norm));
    // "This browser is online", in the same round trip. Last, so the lookups above keep their places.
    const device = str(request.headers.get("x-device"), 64);
    if (DEVICE_ID.test(device)) {
      if (wantTeam) stmts.push(db.prepare(PRESENCE_TEAM).bind(device, Date.now(), norm));
      if (wantDash) stmts.push(db.prepare(PRESENCE_DASH).bind(device, Date.now(), norm));
    }
    const out = await db.batch(stmts);

    const secret = String(out[0].results[0]?.v || "");
    const rev = Number(out[1].results[0]?.v) || 0;
    const kickAt = Number(out[2].results[0]?.v) || 0;
    // A token says when it was handed out ("<when, base 36>.<HMAC of code|when>"), so that
    // "sign out everyone" can refuse every token older than that moment. A token from before
    // this existed is just the HMAC of the code, and counts as handed out at time zero.
    let trusted = false, issued = 0;
    if (secret && token && typed) {
      const dot = token.indexOf(".");
      if (dot > 0) {
        issued = parseInt(token.slice(0, dot), 36) || 0;
        trusted = timingSafeEqual(token.slice(dot + 1), await sign(secret, typed + "|" + issued));
      } else {
        trusted = timingSafeEqual(token, await sign(secret, typed));
      }
    }

    let who = null, at = 3;
    if (kinds.includes("admin") && env.ADMIN_KEY && timingSafeEqual(typed, env.ADMIN_KEY)) {
      who = { kind: "admin", code: typed, root: true, super: true };
    }
    if (wantTeam) {
      const t = out[at++].results[0];
      // wrong: the team's running count of wrong flags, for the accuracy on its score card.
      if (t && !who) who = { kind: "team", id: t.id, name: t.name, code: norm, wrong: Number(t.wrong) || 0 };
    }
    if (wantDash) {
      const d = out[at++].results[0];
      if (d && !who) who = { kind: "dashboard", id: d.id, name: d.name, code: norm };
    }
    if (wantAdmin) {
      const a = out[at++].results[0];
      if (a && !who) who = { kind: "admin", id: a.id, name: a.name, code: norm, root: false, super: Number(a.super) === 1 };
    }

    // A device that already got in is not guessing. If its code has since been replaced it
    // is simply refused, and that refusal is not counted against the network.
    if (trusted) {
      if (!who) return { deny: invalid(kinds) };
      // Everyone was signed out after this device got in: back to the start, code and all.
      if (kickAt && issued < kickAt) return { deny: bad(SIGNED_OUT, 401) };
      return { who, secret, rev };
    }

    // Anything else is a guess until proven otherwise. It takes a slot in the network's
    // allowance FIRST, in a single statement, so a burst of parallel guesses cannot all
    // read the same count and slip past the limit together. Nothing about the answer is
    // revealed unless the slot was granted.
    const ip = await ipKey();
    const now = Date.now();
    const slot = await db
      .prepare("INSERT INTO entry_failures (ip, at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM entry_failures WHERE ip = ? AND at > ?) < ?")
      .bind(ip, now, ip, now - FAIL_WINDOW_MS, FAIL_LIMIT)
      .run();
    if (!slot.meta || !slot.meta.changes) {
      return { deny: bad("Too many wrong codes from this network. Wait a few minutes and try again.", 429) };
    }
    if (who) {
      // A right answer hands its slot back: right answers are never counted.
      await db.prepare("DELETE FROM entry_failures WHERE rowid = ?").bind(slot.meta.last_row_id).run();
      return { who, secret, rev };
    }
    await db.prepare("DELETE FROM entry_failures WHERE at < ?").bind(now - FAIL_WINDOW_MS).run();
    return { deny: invalid(kinds) };
  }

  /** The signing secret, made at random the first time anyone gets in. It never leaves D1. */
  async function makeSecret() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let hex = "";
    for (const b of bytes) hex += b.toString(16).padStart(2, "0");
    // If two first entries race, one insert wins and both read the winner back.
    const out = await db.batch([
      db.prepare("INSERT OR IGNORE INTO config (k, v) VALUES ('secret', ?)").bind(hex),
      db.prepare("SELECT v FROM config WHERE k = 'secret'"),
    ]);
    return String(out[1].results[0]?.v || "");
  }

  function invalid(kinds) {
    if (kinds.length === 1 && kinds[0] === "admin") {
      if (!env.ADMIN_KEY) return bad("No ADMIN_KEY secret is set on this project. See README.md.", 503);
      return bad("Wrong admin code.", 401);
    }
    if (kinds.includes("admin") && !env.ADMIN_KEY) {
      return bad("That code is not valid. (Organisers: no ADMIN_KEY secret is set on this project, see README.md.)", 403);
    }
    return bad("That code is not valid.", 403);
  }

  /** A token for a code that just got in: when it was handed out, and an HMAC of both. */
  async function issueToken(secret, code) {
    const when = Date.now();
    return when.toString(36) + "." + (await sign(secret, code + "|" + when));
  }

  const asAdmin = async () => {
    if (!env.ADMIN_KEY) return { deny: invalid(["admin"]) };
    return resolveCode(request.headers.get("x-admin-key") || "", ["admin"]);
  };

  /** A super admin proving it is really them, with the master key. Returns a refusal, or null. */
  async function needMaster(who, typed) {
    if (!who.super) return bad("Only a super admin can do this, with the master key.", 403);
    if (!env.ADMIN_KEY) return bad("No master key is set on this project.", 503);
    const given = str(typed, 200);
    if (!given) return bad("Type the master key.", 403);   // a blank box is not a guess
    // Every try takes a slot FIRST, in one statement, the way a code guess does in
    // resolveCode(): a burst of parallel tries cannot all read the same count and slip past
    // the limit together. The right key hands its slot back.
    const key = "master:" + adminKey(who), now = Date.now();
    const slot = await db
      .prepare("INSERT INTO entry_failures (ip, at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM entry_failures WHERE ip = ? AND at > ?) < ?")
      .bind(key, now, key, now - FAIL_WINDOW_MS, MASTER_TRIES)
      .run();
    if (!slot.meta || !slot.meta.changes) return bad("Too many wrong master keys. Wait ten minutes and try again.", 429);
    if (timingSafeEqual(given, env.ADMIN_KEY)) {
      await db.prepare("DELETE FROM entry_failures WHERE rowid = ?").bind(slot.meta.last_row_id).run();
      return null;
    }
    return bad("That is not the master key.", 403);
  }

  /** A code someone wants to assign. Unique across teams, dashboards and admins, and never the ADMIN_KEY. */
  async function checkCustomCode(code, kind) {
    if (kind === "admin") {
      if (!ADMIN_CODE.test(code)) return "An admin code is 8 to 24 letters and digits, with no spaces.";
    } else if (!CUSTOM_CODE.test(code)) {
      return "A code is 5 to 12 letters and digits, with no spaces.";
    }
    // Refused in the same words as any code already in use, so the answer says nothing about
    // the ADMIN_KEY in particular (and typed-in codes are rate limited, below).
    if (env.ADMIN_KEY && String(env.ADMIN_KEY).toUpperCase() === code) return "Something else already uses that code.";
    const clash = await db
      .prepare("SELECT 1 FROM teams WHERE code = ? UNION ALL SELECT 1 FROM dashboards WHERE code = ? UNION ALL SELECT 1 FROM admins WHERE code = ? LIMIT 1")
      .bind(code, code, code)
      .first();
    return clash ? "Something else already uses that code." : null;
  }

  async function freeCode(kind) {
    for (let i = 0; i < 40; i++) {
      const code = newCode(kind === "admin" ? ADMIN_CODE_LEN : CODE_LEN);
      if (!(await checkCustomCode(code, kind))) return code;
    }
    throw new Error("could not allocate a free code");
  }

  const TABLES = { team: "teams", dashboard: "dashboards", admin: "admins" };
  const NOUN = { team: "team", dashboard: "dashboard", admin: "admin" };

  /* The board is built from the database once per change, not once per poll.
   *
   * Every write that changes what anyone sees raises a counter (the revision), and every
   * request reads that counter in the round trip that checks its code. A cached board is
   * reused only while the revision it was built at is still the current one, so a change
   * shows on the very next poll and an idle room costs the database almost nothing:
   * a projector left on overnight makes thousands of polls and not one rebuild.
   *
   * The cache always sits behind the code check, never in front of it, and its address is
   * derived from the secret in D1, so it cannot be guessed. CACHE_SECONDS is only a
   * backstop for a write that forgot to raise the revision. */
  const bump = () => db.prepare(BUMP_SQL);
  const cacheKey = async (secret, name) =>
    new Request(new URL(`/api/sctactf/__cache/${await cacheTagFor(secret)}/${name}`, request.url).toString(), { method: "GET" });
  const cachePut = (key, value) => waitUntil(caches.default.put(key, new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json", "cache-control": `public, max-age=${CACHE_SECONDS}` },
  })));

  async function sharedState(rev, secret, fresh) {
    const key = await cacheKey(secret, `board/${CACHE_SHAPE}`);
    if (!fresh) {
      const hit = await caches.default.match(key);
      if (hit) {
        const state = await hit.json();
        // Still good if nothing has been written since, and no challenge was due to open
        // (or the event to start) in the meantime.
        if (state.rev === rev && !(state.until && Date.now() >= state.until)) return state;
      }
    }
    const state = await buildState(db);
    cachePut(key, state);
    return state;
  }
  async function privateFor(state, secret, teamId, fresh) {
    const key = await cacheKey(secret, `team/${CACHE_SHAPE}/${teamId}/${state.rev}`);
    if (!fresh) {
      const hit = await caches.default.match(key);
      if (hit) return hit.json();
    }
    const priv = await teamPrivate(db, state, teamId);
    cachePut(key, priv);
    return priv;
  }
  /**
   * What one caller is sent: the shared board, plus, for a team, its own part. Dashboards
   * get the shared part only. `known` is what resolveCode() returned for this request.
   */
  async function viewFor(who, known, fresh) {
    const secret = known.secret || (await makeSecret());
    const state = await sharedState(known.rev, secret, fresh);
    // Who ended the event, and what the settings were before, are for the organizers' own
    // screen (admin/state): a team or dashboard is never sent them.
    const config = { ...state.pub.config };
    delete config.endedBy; delete config.endPrev;
    const pub = { ...state.pub, config, now: Date.now() };
    // A dashboard shows names, points and solves, never the challenges themselves, so it is
    // sent no description, links, hints, files or author either.
    if (who.kind !== "team") {
      const bare = pub.challenges.map((c) => ({ ...c, description: "", links: [], hints: [], files: [], author: "" }));
      return { me: { kind: "dashboard", name: who.name }, ...pub, challenges: bare };
    }
    const priv = await privateFor(state, secret, who.id, fresh);
    // A challenge behind another one opens for a team once it has solved the one in front.
    const have = new Set(priv.mine.map((s) => s.chalId));
    const over = eventOver(pub.config, Date.now());
    const challenges = over ? pub.challenges : pub.challenges.map((c) =>
      c.requires && state.gated[c.id] && (have.has(c.requires) || have.has(c.id)) ? { ...c, ...state.gated[c.id], open: 1 } : c);
    // The team's wrong-guess count, for its accuracy, comes from the code check, not from the
    // cached per-team part, so it is always current without a wrong guess rebuilding anything.
    const view = { me: { kind: "team", id: who.id, name: who.name }, ...pub, challenges, mine: priv.mine, myWrong: Number(who.wrong) || 0 };
    // Once it is over, and while it has not started (on hold, or counting down), the opened
    // hints' text and the written answers are put away too, like the challenges. What hints
    // cost stays, because it is part of the score.
    const away = over || notStarted(pub.config, Date.now());
    if (priv.hints) { if (!away) view.myHints = priv.hints; view.mySpent = priv.spent; }
    if (priv.attempts) view.myAttempts = priv.attempts;
    if (priv.answers && !away) view.myAnswers = priv.answers;
    return view;
  }

  /** Is this challenge on the board, open, and (when it sits behind another) unlocked for this team? */
  async function reachable(chalId, teamId, now) {
    // The same rules the board is drawn by, read fresh: this is the check that counts.
    const [chalR, linksR, mineR] = await db.batch([
      db.prepare(`SELECT ${CHALLENGE_COLUMNS} FROM challenges WHERE id = ?`).bind(chalId),
      db.prepare("SELECT id, title, visible, opens_at AS opensAt, requires FROM challenges"),
      db.prepare("SELECT challenge_id AS chalId FROM solves WHERE team_id = ?").bind(teamId),
    ]);
    const chal = chalR.results[0];
    const rule = chal ? boardRules(linksR.results, now).get(chal.id) : null;
    if (!rule || !rule.on) return { deny: bad("That challenge is not available.", 404) };
    if (rule.requires && !mineR.results.some((x) => x.chalId === rule.requires)) {
      const gate = linksR.results.find((c) => c.id === rule.requires);
      // 423, not 403: to every page this API has ever served, a 403 on a team's own request
      // means "your code is no longer valid" and signs the device out. Locked is not that.
      return { deny: bad(`Locked. Solve "${gate ? gate.title : "the one in front"}" first.`, 423) };
    }
    return { chal };
  }

  const respond = async () => {

    /* ---------- anyone: the showcase replay ----------
     * Typing DEMO in the code box plays back the most recent saved game on its own, for a
     * screen at a showcase. It needs no code, so it sends only what the projector showed:
     * team names, challenge titles and points, and when each solve landed. Never a code,
     * a flag, a wrong guess or a hint. Saved games live in their own table, which a reset
     * does not touch. */
    if (route === "demo" && method === "GET") {
      let replay = null;
      try {
        const row = await db.prepare("SELECT data FROM archives ORDER BY created_at DESC LIMIT 1").first();
        if (row) replay = replayFrom(JSON.parse(row.data));
      } catch { replay = null; }
      if (!replay) return bad("There is no saved game to replay yet.", 404);
      return json(replay);
    }

    /* ---------- anyone with a code ---------- */

    if (route === "enter" && method === "POST") {
      const r = await resolveCode(body.code, ["admin", "team", "dashboard"]);
      if (r.deny) return r.deny;
      const who = r.who;
      // code is the exact string the device should keep and send back; the token is bound to it.
      const secret = r.secret || (await makeSecret());
      const pass = { ok: true, kind: who.kind, code: who.code, token: secret ? await issueToken(secret, who.code) : "" };
      if (who.kind === "team") return json({ ...pass, teamId: who.id, teamName: who.name });
      if (who.kind === "dashboard") return json({ ...pass, name: who.name });
      return json({ ...pass, name: who.name || "" });
    }

    if (route === "state" && method === "GET") {
      const r = await resolveCode(request.headers.get("x-code") || "", ["team", "dashboard"]);
      if (r.deny) return r.deny;
      return json(await viewFor(r.who, r, false));
    }

    if (route === "team/rename" && method === "POST") {
      const name = cleanName(body.name);
      if (!str(body.code, 200)) return bad("Missing team code.");
      if (!name) return bad("Type a team name first.");
      const r = await resolveCode(body.code, ["team"]);
      if (r.deny) return r.deny;
      const config = await readConfig(db);
      if (config.renames === 0) return bad("The organiser has locked team names.", 409);
      const row = await db.prepare("SELECT renamed_at AS at FROM teams WHERE id = ?").bind(r.who.id).first();
      if (row && Date.now() - (row.at || 0) < RENAME_COOLDOWN_MS) return bad("You just renamed the team. Give it a few seconds.", 429);
      const taken = await db.prepare("SELECT 1 FROM teams WHERE lower(name) = lower(?) AND id <> ?").bind(name, r.who.id).first();
      if (taken) return bad("Another team already has that name.");
      await db.batch([
        db.prepare("UPDATE teams SET name = ?, renamed_at = ? WHERE id = ?").bind(name, Date.now(), r.who.id),
        bump(),
      ]);
      return json({ ok: true, teamName: name });
    }

    if (route === "submit" && method === "POST") {
      const chalId = str(body.challengeId, 40);
      const guess = str(body.flag, MAX_FLAG_LEN);
      if (!str(body.code, 200) || !chalId) return bad("Missing team code or challenge.");

      const r = await resolveCode(body.code, ["team"]);
      if (r.deny) return r.deny;
      const team = r.who;
      const now = Date.now();

      const config = await readConfig(db);
      const closed = submissionsClosed(config, now);
      if (closed) return bad(closed);

      const got = await reachable(chalId, team.id, now);
      if (got.deny) return got.deny;
      const chal = got.chal;

      const already = await db
        .prepare("SELECT 1 FROM solves WHERE team_id = ? AND challenge_id = ?")
        .bind(team.id, chal.id)
        .first();
      if (already) return bad("Your team already has this one.");

      // The first team to solve a challenge keeps the event's first-blood bonus. "First" is
      // decided inside the insert itself, so two teams landing together cannot both get it.
      const bonus = whole(config.firstBlood, 1000);
      const record = () => db
        .prepare(
          "INSERT OR IGNORE INTO solves (team_id, challenge_id, points, bonus, at) " +
          "SELECT ?, ?, ?, CASE WHEN EXISTS (SELECT 1 FROM solves WHERE challenge_id = ?) THEN 0 ELSE ? END, ?"
        )
        .bind(team.id, chal.id, chal.points, chal.id, bonus, Date.now());
      const scored = async () => {
        const view = await viewFor(team, r, true);
        const mine = view.mine.find((s) => s.chalId === chal.id);
        return json({ ok: true, points: mine ? mine.points : chal.points, state: view });
      };

      // A challenge the organiser marks by hand: the team writes an answer and waits. Sending
      // again replaces what is waiting (or what was turned down); an accepted answer is a
      // solve and is caught above. Nothing is scored here.
      if (Number(chal.review) === 1) {
        const answer = text(body.flag).replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim().slice(0, MAX_ANSWER_LEN);
        if (!answer) return bad("Write your answer first.");
        const last = await db.prepare("SELECT at FROM answers WHERE team_id = ? AND challenge_id = ?").bind(team.id, chal.id).first();
        if (last && now - (last.at || 0) < ANSWER_COOLDOWN_MS) return bad("You just sent an answer. Give it a few seconds before sending another.", 429);
        // An accepted answer is only left alone while its solve stands; one whose solve was
        // taken back is replaced like any other. The check is inside the write, so an accept
        // that lands a moment earlier is never overwritten.
        const [saved] = await db.batch([
          db.prepare(
            "INSERT INTO answers (team_id, challenge_id, body, at, status, comment, decided_at) VALUES (?, ?, ?, ?, 'pending', '', 0) " +
            "ON CONFLICT(team_id, challenge_id) DO UPDATE SET body = excluded.body, at = excluded.at, status = 'pending', comment = '', decided_at = 0 " +
            "WHERE answers.status <> 'accepted' OR NOT EXISTS (SELECT 1 FROM solves WHERE team_id = ? AND challenge_id = ?)"
          ).bind(team.id, chal.id, answer, now, team.id, chal.id),
          bump(),
          // Kept for the game log, only if the answer above went in.
          db.prepare(
            "INSERT INTO answer_log (team_id, challenge_id, kind, body, at) SELECT ?, ?, 'sent', ?, ? " +
            "WHERE EXISTS (SELECT 1 FROM answers WHERE team_id = ? AND challenge_id = ? AND at = ? AND status = 'pending')"
          ).bind(team.id, chal.id, answer, now, team.id, chal.id, now),
        ]);
        if (!saved.meta || !saved.meta.changes) return bad("Your team already has this one.");
        // Not `ok: true`: to a page that has never heard of marked answers, that would
        // read as "Correct". This way such a page shows the sentence and scores nothing,
        // and a page that knows looks at `pending`.
        return json({ ok: false, pending: true, reason: "Sent. Your answer is waiting for the organiser to mark it.", state: await viewFor(team, r, true) }, 202);
      }

      // A one-click challenge has no flag at all: asking for it is solving it.
      if (Number(chal.click) === 1) {
        await db.batch([record(), bump()]);
        return scored();
      }
      if (!guess) return bad("Type a flag first.");

      const cap = Number(chal.maxAttempts) || 0;
      if (cap > 0) {
        const used = await db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE team_id = ? AND challenge_id = ?").bind(team.id, chal.id).first();
        if ((used?.n || 0) >= cap) return bad(`No guesses left on this one. Your team has used all ${cap}.`, 429);
      }

      // A challenge whose flag is stored only as a hash must never have that flag written
      // down, even for a moment: its slot is taken with a placeholder, and the text typed is
      // filled in only once it has turned out to be wrong.
      const hashed = hasHashedFlag(chal.flag);
      const guessSha = hashed ? await sha256Hex(String(guess).trim()) : "";

      // Take a slot in this team's allowance for this challenge BEFORE looking at the
      // guess, in a single statement. Counting first and inserting afterwards would let a
      // burst of parallel guesses all read the same count and all get checked. The same
      // statement holds the challenge's own limit on guesses, where it has one.
      const slot = await db
        .prepare(
          "INSERT INTO attempts (team_id, challenge_id, value, at) SELECT ?, ?, ?, ? " +
          "WHERE (SELECT COUNT(*) FROM attempts WHERE team_id = ? AND challenge_id = ? AND at > ?) < ? " +
          "AND (? = 0 OR (SELECT COUNT(*) FROM attempts WHERE team_id = ? AND challenge_id = ?) < ?)"
        )
        .bind(team.id, chal.id, hashed ? "(being checked)" : guess, now, team.id, chal.id, now - 60_000, WRONG_PER_MINUTE, cap, team.id, chal.id, cap)
        .run();
      if (!slot.meta || !slot.meta.changes) {
        return bad("Too many wrong guesses on this one. Wait a minute and think it through.", 429);
      }
      // The flag never leaves the server; only a yes or no does. An answer stored only as a
      // hash is checked against the hash of exactly what was typed, trimmed at the ends.
      if (!flagMatches(chal, guess, guessSha)) {
        const reply = { ok: false, reason: "Not the flag. Try again.", wrong: true };
        if (cap > 0) {
          const used = await db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE team_id = ? AND challenge_id = ?").bind(team.id, chal.id).first();
          reply.left = Math.max(0, cap - (used?.n || 0));
          reply.reason = reply.left ? `Not the flag. ${reply.left} ${reply.left === 1 ? "guess" : "guesses"} left.` : "Not the flag. That was your last guess on this one.";
        }
        // Count the wrong guess for the team's accuracy figure. Its own screen updates at once
        // from this reply (reply.wrong), so no revision bump is needed and the shared board
        // cache stays warm. Where guesses are limited, the attempts count on its screen also
        // changed, so there we do raise the revision, as before.
        const writes = [db.prepare("UPDATE teams SET wrong = wrong + 1 WHERE id = ?").bind(team.id)];
        if (hashed) writes.push(db.prepare("UPDATE attempts SET value = ? WHERE id = ?").bind(guess, slot.meta.last_row_id));
        if (cap > 0) writes.push(bump());
        await db.batch(writes);
        return json(reply);
      }

      // Right: it was not a wrong guess after all, so it comes back out of that log.
      await db.batch([
        db.prepare("DELETE FROM attempts WHERE id = ?").bind(slot.meta.last_row_id),
        record(),
        bump(),
      ]);
      return scored();
    }

    // Open a hint. The first time, its cost comes off what this challenge will be worth to
    // the team. After that it is free to read again, and it is free to a team that has
    // already solved the challenge.
    if (route === "hint" && method === "POST") {
      const hintId = str(body.hintId, 40);
      if (!str(body.code, 200) || !hintId) return bad("Missing team code or hint.");
      const r = await resolveCode(body.code, ["team"]);
      if (r.deny) return r.deny;
      const team = r.who;
      const now = Date.now();
      const cfgH = await readConfig(db);
      if (notStarted(cfgH, now)) return bad("The event has not started yet.", 409);
      if (eventOver(cfgH, now)) return bad("The event is over. Hints are put away.", 409);
      const hint = await db.prepare("SELECT id, challenge_id AS chalId, body, cost FROM hints WHERE id = ?").bind(hintId).first();
      if (!hint) return bad("That hint is not available.", 404);
      const got = await reachable(hint.chalId, team.id, now);
      if (got.deny) return got.deny;

      const [had, solved] = await db.batch([
        db.prepare("SELECT cost FROM hint_unlocks WHERE team_id = ? AND hint_id = ?").bind(team.id, hint.id),
        db.prepare("SELECT 1 AS x FROM solves WHERE team_id = ? AND challenge_id = ?").bind(team.id, hint.chalId),
      ]);
      if (had.results.length) return json({ ok: true, id: hint.id, body: hint.body, cost: 0, state: await viewFor(team, r, false) });
      const free = solved.results.length > 0;
      if (!free) {
        const closed = submissionsClosed(await readConfig(db), now);
        if (closed) return bad(closed);
      }
      const cost = free ? 0 : Number(hint.cost) || 0;
      // The primary key makes a second, simultaneous request for the same hint a no-op.
      await db.batch([
        db.prepare("INSERT OR IGNORE INTO hint_unlocks (team_id, hint_id, challenge_id, cost, at) VALUES (?, ?, ?, ?, ?)").bind(team.id, hint.id, hint.chalId, cost, now),
        bump(),
      ]);
      return json({ ok: true, id: hint.id, body: hint.body, cost, state: await viewFor(team, r, true) });
    }

    // An attachment. It needs a code like everything else, so the page fetches it and hands
    // the bytes to the browser as a download. It travels as base64 text inside JSON, exactly
    // as it is stored: this Function never decodes it (a megabyte of decoding would not fit
    // the free plan's CPU allowance), and a browser never sees a response it could run or
    // display, whatever the file is or claims to be.
    if (segs[0] === "file" && segs.length === 2 && method === "GET") {
      const id = str(segs[1], 40);
      let teamId = null;
      if (request.headers.get("x-admin-key")) {
        const a = await asAdmin();
        if (a.deny) return a.deny;
      } else {
        const r = await resolveCode(request.headers.get("x-code") || "", ["team"]);
        if (r.deny) return r.deny;
        teamId = r.who.id;
      }
      const file = await db.prepare("SELECT id, challenge_id AS chalId, name, size, data FROM files WHERE id = ?").bind(id).first();
      if (!file) return bad("That file is not available.", 404);
      if (teamId) {
        const now = Date.now();
        const config = await readConfig(db);
        if (eventOver(config, now)) return bad("The event is over. Files are put away.", 409);
        if (notStarted(config, now)) return bad("The event has not started yet.");
        const got = await reachable(file.chalId, teamId, now);
        if (got.deny) return got.deny;
      }
      // The data was checked to be nothing but base64 characters when it was stored, so it
      // can be placed in the reply as it is, without a second pass over a megabyte of text.
      return raw(`{"ok":true,"name":${JSON.stringify(safeFileName(file.name))},"size":${Number(file.size) || 0},"data":"${file.data}"}`);
    }

    /* ---------- admin ---------- */

    /* Walkthroughs: how each challenge is solved, for the organizers answering questions.
     * Any admin can read them; only a super admin can write them. Nothing here is ever part
     * of what a team or dashboard is sent. */
    if (route.startsWith("admin/guide/image/") && method === "GET") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const row = await db.prepare("SELECT image_type AS type, image FROM guide_steps WHERE id = ?").bind(str(segs[3], 40)).first();
      if (!row || !row.image) return bad("That picture is not there.", 404);
      return raw(`{"ok":true,"type":${JSON.stringify(row.type)},"data":"${row.image}"}`);
    }
    if (route.startsWith("admin/guide/") && segs.length === 3 && method === "GET") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const chalId = str(segs[2], 40);
      const [gR, sR] = await db.batch([
        db.prepare("SELECT online, tools, summary, stuck, updated_at AS updatedAt FROM guides WHERE challenge_id = ?").bind(chalId),
        db.prepare("SELECT id, body, image_type AS imageType, image_size AS imageSize FROM guide_steps WHERE challenge_id = ? ORDER BY sort ASC").bind(chalId),
      ]);
      if (!gR.results.length) return json({ ok: true, guide: null });
      const g = gR.results[0];
      return json({ ok: true, guide: { online: Number(g.online) === 1 ? 1 : 0, tools: parseJson(g.tools, []), summary: g.summary, stuck: g.stuck, updatedAt: g.updatedAt, steps: sR.results } });
    }
    if (route === "admin/guide/set" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      if (!a.who.super) return bad("Only a super admin can change a walkthrough.", 403);
      const chalId = str(body.challengeId, 40);
      if (!(await db.prepare("SELECT 1 AS x FROM challenges WHERE id = ?").bind(chalId).first())) return bad("That challenge no longer exists.", 404);
      const tools = (Array.isArray(body.tools) ? body.tools : []).map((t) => str(t, 200)).filter(Boolean).slice(0, 12);
      // Setting a walkthrough starts it over: its steps are added one by one after this.
      await db.batch([
        db.prepare("DELETE FROM guide_steps WHERE challenge_id = ?").bind(chalId),
        db.prepare("INSERT INTO guides (challenge_id, online, tools, summary, stuck, updated_at) VALUES (?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(challenge_id) DO UPDATE SET online = excluded.online, tools = excluded.tools, summary = excluded.summary, stuck = excluded.stuck, updated_at = excluded.updated_at")
          .bind(chalId, body.online === false ? 0 : 1, JSON.stringify(tools), text(body.summary).slice(0, 4000), text(body.stuck).slice(0, 4000), Date.now()),
      ]);
      return json({ ok: true });
    }
    if (route === "admin/guide/step" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      if (!a.who.super) return bad("Only a super admin can change a walkthrough.", 403);
      const chalId = str(body.challengeId, 40);
      const data = typeof body.image === "string" ? body.image : "";
      const type = ["image/jpeg", "image/png", "image/webp"].includes(body.imageType) ? body.imageType : "";
      if (data && (!type || data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data))) return bad("That picture did not arrive intact. Send a JPEG, PNG or WebP as base64.");
      const size = data ? Math.floor(data.length * 3 / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0) : 0;
      if (size > MAX_FILE_BYTES) return bad("That picture is larger than 1 MB.", 413);
      if (!(await db.prepare("SELECT 1 AS x FROM guides WHERE challenge_id = ?").bind(chalId).first())) return bad("Set the walkthrough first.", 404);
      const id = newId();
      await db.prepare("INSERT INTO guide_steps (id, challenge_id, sort, body, image_type, image_size, image) " +
        "SELECT ?, ?, COALESCE((SELECT MAX(sort) FROM guide_steps WHERE challenge_id = ?), 0) + 1, ?, ?, ?, ?")
        .bind(id, chalId, chalId, text(body.body).slice(0, 4000), data ? type : "", size, data).run();
      return json({ ok: true, id });
    }
    if (route === "admin/guide/delete" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      if (!a.who.super) return bad("Only a super admin can change a walkthrough.", 403);
      const chalId = str(body.challengeId, 40);
      await db.batch([
        db.prepare("DELETE FROM guide_steps WHERE challenge_id = ?").bind(chalId),
        db.prepare("DELETE FROM guides WHERE challenge_id = ?").bind(chalId),
      ]);
      return json({ ok: true });
    }

    if (route === "admin/state" && method === "GET") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      return json(await adminState(db, a.who));
    }

    if (route === "admin/config" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const { raw, cfg: prev } = await readEventRaw(db);
      const has = (k) => body[k] !== undefined && body[k] !== null;
      const freeze = body.freeze ? 1 : 0;
      const next = {
        name: str(body.name, MAX_NAME_LEN) || "The Final Cut",
        subtitle: str(body.subtitle, 120),
        open: body.open ? 1 : 0,
        // Whether teams may rename themselves. On unless the organiser turns it off.
        renames: body.renames === false ? 0 : 1,
        freeze,
        // Keep the original freeze moment if it was already frozen.
        frozenAt: freeze ? (prev.freeze && prev.frozenAt ? prev.frozenAt : Date.now()) : 0,
        // Settings an older page does not send are kept as they were, not wiped.
        startsAt: has("startsAt") ? Math.max(0, num(body.startsAt, 0)) : prev.startsAt || 0,
        endsAt: Math.max(0, num(body.endsAt, 0)),
        firstBlood: has("firstBlood") ? whole(body.firstBlood, 1000) : prev.firstBlood || 0,
      };
      // On hold until START is its own step too (admin/start/*): saving the settings, a start
      // time included, never lifts it.
      if (prev.waiting) next.waiting = 1;
      // Ending the event is its own two-admin step (admin/end/*), never a side effect of saving.
      if (prev.ended) Object.assign(next, { ended: 1, endedAt: prev.endedAt || 0, endedBy: prev.endedBy || [], endPrev: prev.endPrev || null });
      if (next.startsAt && next.endsAt && next.endsAt <= next.startsAt) return bad("The end time has to be after the start time.");
      if (!eventWritten(await putEventIf(db, raw, next).run())) return bad(RACED, 409);
      return json({ ok: true, config: next });
    }

    // Teams, dashboards and extra admins share the same operations, so they share one branch.
    const m = /^admin\/(team|dashboard|admin)\/(add|delete|code|rename)$/.exec(route);
    if (m && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const kind = m[1], op = m[2], table = TABLES[kind];
      // An ordinary admin can run the event but cannot mint or remove admin codes, so a
      // leaked one can be revoked and cannot make more. A super admin manages ordinary
      // admins. Only the owner (ADMIN_KEY) can create, change or remove a super admin.
      if (kind === "admin" && !a.who.super) return bad("Only a super admin can manage admin codes.", 403);

      if (op === "add") {
        const name = cleanName(body.name);
        if (!name) return bad(`Give the ${NOUN[kind]} a name.`);
        const id = newId();
        const code = await freeCode(kind);
        if (kind === "admin") {
          const sup = a.who.root && body.super ? 1 : 0;
          await db.prepare("INSERT INTO admins (id, name, code, super, created_at) VALUES (?, ?, ?, ?, ?)")
            .bind(id, name, code, sup, Date.now()).run();
          return json({ ok: true, admin: { id, name, code, super: sup } });
        }
        await db.prepare(`INSERT INTO ${table} (id, name, code, created_at) VALUES (?, ?, ?, ?)`)
          .bind(id, name, code, Date.now()).run();
        return json({ ok: true, [kind]: { id, name, code } });
      }

      const id = str(body.id, 40);
      if (!id) return bad(`Which ${NOUN[kind]}?`);
      if (kind === "admin" && !a.who.root) {
        const target = await db.prepare("SELECT super FROM admins WHERE id = ?").bind(id).first();
        if (target && Number(target.super) === 1) return bad("Only the owner can change a super admin.", 403);
      }

      if (op === "delete") {
        const stmts = [];
        if (kind === "team") {
          stmts.push(db.prepare("DELETE FROM solves WHERE team_id = ?").bind(id));
          stmts.push(db.prepare("DELETE FROM attempts WHERE team_id = ?").bind(id));
          stmts.push(db.prepare("DELETE FROM hint_unlocks WHERE team_id = ?").bind(id));
          stmts.push(db.prepare("DELETE FROM answers WHERE team_id = ?").bind(id));
          stmts.push(db.prepare("DELETE FROM answer_log WHERE team_id = ?").bind(id));
          stmts.push(db.prepare("DELETE FROM adjustments WHERE team_id = ?").bind(id));
        }
        if (kind !== "admin") stmts.push(db.prepare("DELETE FROM presence WHERE owner = ?").bind(id));
        stmts.push(db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id));
        await db.batch(stmts);
        return json({ ok: true });
      }

      if (op === "rename") {
        const name = cleanName(body.name);
        if (!name) return bad("Type a name first.");
        const done = await db.prepare(`UPDATE ${table} SET name = ? WHERE id = ?`).bind(name, id).run();
        if (!done.meta || !done.meta.changes) return bad("That one no longer exists.", 404);
        return json({ ok: true, name });
      }

      // op === "code": a given code assigns it, no code at all rolls a fresh random one.
      const exists = await db.prepare(`SELECT code FROM ${table} WHERE id = ?`).bind(id).first();
      if (!exists) return bad(`That ${NOUN[kind]} no longer exists.`, 404);
      let code;
      if (str(body.code, 40) !== "") {
        code = str(body.code, 40).toUpperCase();
        if (code !== exists.code) {
          const tryKey = "custom:" + adminKey(a.who), at = Date.now();
          const slot = await db
            .prepare("INSERT INTO entry_failures (ip, at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM entry_failures WHERE ip = ? AND at > ?) < ?")
            .bind(tryKey, at, tryKey, at - FAIL_WINDOW_MS, CUSTOM_CODE_TRIES)
            .run();
          if (!slot.meta || !slot.meta.changes) return bad("That is a lot of codes typed in at once. Wait ten minutes, or leave the box empty for a random code.", 429);
          const why = await checkCustomCode(code, kind);
          if (why) return bad(why);
        }
      } else {
        code = await freeCode(kind);
      }
      // Every browser on the old code is signed out on its next poll, so it is not online any more.
      const writes = [db.prepare(`UPDATE ${table} SET code = ? WHERE id = ?`).bind(code, id)];
      if (kind !== "admin" && code !== exists.code) writes.push(db.prepare("DELETE FROM presence WHERE owner = ?").bind(id));
      await db.batch(writes);
      return json({ ok: true, code });
    }

    if (route === "admin/challenge/add" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const got = readChallenge(body, null);
      if (got.error) return bad(got.error);
      if (got.row.requires) {
        const gate = await db.prepare("SELECT 1 AS x FROM challenges WHERE id = ?").bind(got.row.requires).first();
        if (!gate) return bad("The challenge it should sit behind does not exist.");
      }
      const id = newId();
      const stmts = [
        db.prepare(`INSERT INTO challenges (id, created_at, ${CHALLENGE_WRITE.replace(/ = \?/g, "")}) VALUES (?, ?, ${challengeValues(got.row).map(() => "?").join(", ")})`)
          .bind(id, Date.now(), ...challengeValues(got.row)),
      ];
      if (got.hints) stmts.push(...hintStatements(db, id, got.hints, new Set()));
      await db.batch(stmts);
      return json({ ok: true, id });
    }

    if (route === "admin/challenge/update" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const id = str(body.id, 40);
      if (!id) return bad("Which challenge?");
      const cur = await db.prepare(`SELECT ${CHALLENGE_COLUMNS} FROM challenges WHERE id = ?`).bind(id).first();
      if (!cur) return bad("That challenge no longer exists.", 404);
      if (body.title !== undefined && !str(body.title, MAX_NAME_LEN)) return bad("Give it a title.");
      const got = readChallenge(body, cur);
      if (got.error) return bad(got.error);
      if (got.row.requires) {
        if (got.row.requires === id) return bad("A challenge cannot sit behind itself.");
        // The whole event in one read, then the chain is followed in memory to its end.
        const all = await db.prepare("SELECT id, requires FROM challenges").all();
        const behind = new Map(all.results.map((c) => [c.id, c.requires || ""]));
        if (!behind.has(got.row.requires)) return bad("The challenge it should sit behind does not exist.");
        behind.set(id, got.row.requires);
        if (loopFrom(behind, id)) return bad("Those challenges would lock each other. Pick a different one to sit behind.");
      }
      const stmts = [db.prepare(`UPDATE challenges SET ${CHALLENGE_WRITE} WHERE id = ?`).bind(...challengeValues(got.row), id)];
      if (got.hints) {
        const have = await db.prepare("SELECT id FROM hints WHERE challenge_id = ?").bind(id).all();
        stmts.push(...hintStatements(db, id, got.hints, new Set(have.results.map((h) => h.id))));
      }
      await db.batch(stmts);
      return json({ ok: true });
    }

    if (route === "admin/challenge/delete" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const id = str(body.id, 40);
      if (!id) return bad("Which challenge?");
      await db.batch([
        db.prepare("DELETE FROM solves WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM attempts WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM hint_unlocks WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM hints WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM files WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM answers WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM answer_log WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM guide_steps WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM guides WHERE challenge_id = ?").bind(id),
        // Anything that sat behind it is simply open now.
        db.prepare("UPDATE challenges SET requires = '' WHERE requires = ?").bind(id),
        db.prepare("DELETE FROM challenges WHERE id = ?").bind(id),
      ]);
      return json({ ok: true });
    }

    // Attach a file to a challenge. It is stored in the database and only ever sent to
    // someone with a code, so it does not have to be published anywhere.
    if (route === "admin/file/add" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const chalId = str(body.challengeId, 40);
      const name = safeFileName(body.name);
      const data = typeof body.data === "string" ? body.data : "";
      if (!chalId || !str(body.name, 200)) return bad("Which challenge, and what is the file called?");
      if (!data) return bad("That file is empty.");
      // Strict base64 and nothing else: the download route relies on it.
      if (data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data) || data.indexOf("=") !== -1 && data.indexOf("=") < data.length - 2) {
        return bad("That file did not arrive intact. Try again.");
      }
      const size = Math.floor(data.length * 3 / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
      if (size <= 0) return bad("That file is empty.");
      if (size > MAX_FILE_BYTES) return bad("That file is larger than 1 MB. Link to it instead.", 413);
      const [chal, count] = await db.batch([
        db.prepare("SELECT 1 AS x FROM challenges WHERE id = ?").bind(chalId),
        db.prepare("SELECT COUNT(*) AS n FROM files WHERE challenge_id = ?").bind(chalId),
      ]);
      if (!chal.results.length) return bad("That challenge no longer exists.", 404);
      if ((count.results[0]?.n || 0) >= MAX_FILES_PER_CHALLENGE) return bad(`A challenge can have at most ${MAX_FILES_PER_CHALLENGE} files.`);
      const id = newId();
      await db.prepare("INSERT INTO files (id, challenge_id, name, size, created_at, data) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, chalId, name, size, Date.now(), data).run();
      return json({ ok: true, file: { id, name, size } });
    }

    if (route === "admin/file/delete" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const id = str(body.id, 40);
      if (!id) return bad("Which file?");
      await db.prepare("DELETE FROM files WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }

    // Every challenge as one file, answers and hints included, to keep or to move to another
    // event. Attachments are not in it: they are re-added by hand.
    if (route === "admin/export" && method === "GET") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const [chalR, hintsR] = await db.batch([
        db.prepare(`SELECT ${CHALLENGE_COLUMNS} FROM challenges ORDER BY category ASC, sort ASC, points ASC, created_at ASC`),
        db.prepare("SELECT challenge_id AS chalId, body, cost FROM hints ORDER BY sort ASC, created_at ASC"),
      ]);
      const titleOf = new Map(chalR.results.map((c) => [c.id, c.title]));
      const hintsOf = new Map();
      for (const h of hintsR.results) { if (!hintsOf.has(h.chalId)) hintsOf.set(h.chalId, []); hintsOf.get(h.chalId).push({ body: h.body, cost: h.cost }); }
      // A challenge comes after the one it sits behind, so that any leading part of the list
      // is a complete file on its own.
      const byId = new Map(chalR.results.map((c) => [c.id, c]));
      const ordered = [], placed = new Set();
      const place = (c) => {
        const chain = [];
        for (let at = c; at && !placed.has(at.id) && !chain.includes(at); at = at.requires ? byId.get(at.requires) : null) chain.push(at);
        for (let k = chain.length - 1; k >= 0; k--) { placed.add(chain[k].id); ordered.push(chain[k]); }
      };
      for (const c of chalR.results) place(c);
      // id and requiresId are what tie an entry to its challenge when the file comes back.
      // Titles are for people: two challenges may share one, and a title may be edited.
      const entries = ordered.map((c) => ({
        id: c.id, title: c.title, category: c.category, points: c.points, description: c.description,
        flags: String(c.flag || "").split("\n").filter(Boolean), ignoreCase: Number(c.ignoreCase) === 1, lenient: Number(c.lenient) === 1,
        click: Number(c.click) === 1, review: Number(c.review) === 1, visible: Number(c.visible) === 1, difficulty: c.difficulty, author: c.author, sort: c.sort,
        opensAt: c.opensAt, requires: c.requires ? titleOf.get(c.requires) || "" : "", requiresId: c.requires && titleOf.has(c.requires) ? c.requires : "",
        maxAttempts: c.maxAttempts, links: cleanLinks(c.links), decay: c.decay, minPoints: c.minPoints,
        hints: hintsOf.get(c.id) || [],
      }));
      // One file is the usual case. An event too large to come back through one import is
      // cut into parts, each small enough to import and each complete given the ones before
      // it: import them in order. ?part=2 asks for the second, and so on.
      const enc = new TextEncoder();
      const parts = [[]];
      let room = EXPORT_PART_BYTES;
      for (const entry of entries) {
        const size = enc.encode(JSON.stringify(entry)).length + 1;
        const last = parts[parts.length - 1];
        if (last.length && (size > room || last.length >= MAX_IMPORT)) { parts.push([]); room = EXPORT_PART_BYTES; }
        parts[parts.length - 1].push(entry);
        room -= size;
      }
      const want = Math.max(1, Math.min(parts.length, Math.round(num(new URL(request.url).searchParams.get("part"), 1))));
      return json({ format: "sctactf-challenges", version: 1, exportedAt: Date.now(), part: want, parts: parts.length, challenges: parts[want - 1] });
    }

    // Load challenges from a file. Everything is checked before anything is written, so a
    // bad entry stops the whole import instead of leaving half of it behind. A challenge
    // whose title already exists is updated in place, which keeps the solves it has.
    if (route === "admin/import" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const list = Array.isArray(body.challenges) ? body.challenges : null;
      if (!list || !list.length) return bad("That file has no challenges in it.");
      if (list.length > MAX_IMPORT) return bad(`That is more than ${MAX_IMPORT} challenges. Split the file.`);
      const existing = await db.prepare(`SELECT ${CHALLENGE_COLUMNS} FROM challenges`).all();
      // Which challenge an entry means: with an id (an export carries them), the challenge
      // with that id, or a new one if the event has none. Without an id, the challenge with
      // its title, as long as only one has it, or a new one if none does.
      const byId = new Map(existing.results.map((c) => [c.id, c]));
      const byTitle = new Map();
      for (const c of existing.results) { const k = c.title.toLowerCase(); if (!byTitle.has(k)) byTitle.set(k, []); byTitle.get(k).push(c); }
      const idIn = (v) => { const t = text(v).trim(); return /^[A-Za-z0-9_-]{1,40}$/.test(t) ? t : ""; };
      const titlesInFile = new Map();
      for (const item of list) { if (item && typeof item === "object") { const k = str(item.title, MAX_NAME_LEN).toLowerCase(); titlesInFile.set(k, (titlesInFile.get(k) || 0) + 1); } }
      const plan = [], targets = new Set(), finalIdOf = new Map();
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || typeof item !== "object") return bad(`Entry ${i + 1} is not a challenge.`);
        const title = str(item.title, MAX_NAME_LEN);
        const givenId = idIn(item.id);
        // An entry with an id is that challenge and no other: if the id is not in the event
        // it is a new challenge, even when its title is already taken (a later part of a
        // large export must never land on top of a same-titled challenge from an earlier
        // part). Only an entry without an id goes by its title.
        let cur = givenId ? byId.get(givenId) || null : null;
        if (!cur && !givenId) {
          // Without an id to go by, a title that appears twice in the file cannot be told apart.
          if (titlesInFile.get(title.toLowerCase()) > 1) return bad(`"${title}" is in the file twice.`);
          const same = byTitle.get(title.toLowerCase()) || [];
          if (same.length > 1) return bad(`Entry ${i + 1}: more than one challenge in the event is called "${title}". Give them different titles first, or import a file exported from this event.`);
          if (same.length === 1) cur = same[0];
        }
        const id = cur ? cur.id : givenId && !targets.has(givenId) ? givenId : newId();
        if (targets.has(id)) return bad(`"${title}" is in the file twice.`);
        targets.add(id);
        if (givenId) finalIdOf.set(givenId, id);
        const got = readChallenge({ ...item, requires: "" }, cur ? { ...cur, requires: "" } : null);
        if (got.error) return bad(`Entry ${i + 1}${title ? ` ("${title}")` : ""}: ${got.error}`);
        // A file that says nothing about what a challenge sits behind leaves that as it is,
        // like every other field it leaves out. An empty value clears it.
        const silent = cur && item.requires === undefined && item.requiresId === undefined;
        plan.push({ id, isNew: !cur, row: got.row, hints: got.hints || (cur ? null : []), keeps: silent ? cur.requires || "" : null, requiresId: idIn(item.requiresId), requiresTitle: str(item.requires, MAX_NAME_LEN) });
      }
      // What sits behind what: by id when the file says so and that id is known, otherwise by
      // title, which must then point at exactly one challenge in the event as it will be.
      const titleAfter = new Map(existing.results.map((c) => [c.id, c.title]));
      for (const p of plan) titleAfter.set(p.id, p.row.title);
      const idsByTitle = new Map();
      for (const [id, title] of titleAfter) { const k = title.toLowerCase(); if (!idsByTitle.has(k)) idsByTitle.set(k, []); idsByTitle.get(k).push(id); }
      for (const p of plan) {
        if (p.keeps !== null) { p.row.requires = titleAfter.has(p.keeps) ? p.keeps : ""; continue; }
        let gate = "";
        if (p.requiresId) gate = finalIdOf.get(p.requiresId) || (titleAfter.has(p.requiresId) ? p.requiresId : "");
        if (!gate && p.requiresTitle) {
          const named = idsByTitle.get(p.requiresTitle.toLowerCase()) || [];
          if (!named.length) return bad(`"${p.row.title}" should sit behind "${p.requiresTitle}", which is not in the file or the event.`);
          if (named.length > 1) return bad(`"${p.row.title}" should sit behind "${p.requiresTitle}", but more than one challenge has that title. Give them different titles, or import a file exported from this event.`);
          gate = named[0];
        }
        if (!gate) continue;
        if (gate === p.id) return bad(`"${p.row.title}" cannot sit behind itself.`);
        p.row.requires = gate;
      }
      // The event as it would be once this file is in: follow every chain of "sits behind"
      // and refuse the file if any of them comes back to where it started, because nobody
      // could ever open the challenges on such a loop.
      const behind = new Map(existing.results.map((c) => [c.id, c.requires || ""]));
      const titleOfId = new Map(existing.results.map((c) => [c.id, c.title]));
      for (const p of plan) { behind.set(p.id, p.row.requires || ""); titleOfId.set(p.id, p.row.title); }
      for (const p of plan) {
        const at = loopFrom(behind, p.id);
        if (at) return bad(`"${p.row.title}" and "${titleOfId.get(at) || "another challenge"}" would lock each other. Change what one of them sits behind.`);
      }
      const hintsNow = await db.prepare("SELECT id, challenge_id AS chalId, body FROM hints ORDER BY sort ASC, created_at ASC").all();
      const stmts = [];
      for (const p of plan) {
        if (p.isNew) {
          stmts.push(db.prepare(`INSERT INTO challenges (id, created_at, ${CHALLENGE_WRITE.replace(/ = \?/g, "")}) VALUES (?, ?, ${challengeValues(p.row).map(() => "?").join(", ")})`)
            .bind(p.id, Date.now(), ...challengeValues(p.row)));
        } else {
          stmts.push(db.prepare(`UPDATE challenges SET ${CHALLENGE_WRITE} WHERE id = ?`).bind(...challengeValues(p.row), p.id));
        }
        if (p.hints) {
          // A file carries no hint ids. A hint whose text is unchanged is the same hint: it
          // keeps its id, so teams keep what they opened and what they paid for it. Only a
          // hint whose text is no longer in the file is removed.
          const old = hintsNow.results.filter((h) => h.chalId === p.id);
          const free = new Map();
          for (const h of old) { if (!free.has(h.body)) free.set(h.body, []); free.get(h.body).push(h.id); }
          const matched = p.hints.map((h) => { const ids = free.get(h.body); return { ...h, id: ids && ids.length ? ids.shift() : "" }; });
          stmts.push(...hintStatements(db, p.id, matched, new Set(old.map((h) => h.id))));
        }
      }
      await db.batch(stmts);   // one transaction: the whole file lands, or none of it
      return json({ ok: true, added: plan.filter((p) => p.isNew).length, updated: plan.filter((p) => !p.isNew).length });
    }

    // The clock, from the event console: start now, or move the end by some minutes.
    if (route === "admin/time" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const { raw, cfg: prev } = await readEventRaw(db), now = Date.now();
      const next = { ...prev };
      if (body.op === "start") {
        if (!a.who.super) return bad("Starting takes a second admin, or a super admin. Use Start the event.", 403);
        if (prev.ended) return bad("The event has ended.", 409);
        if (eventOver(prev, now)) return bad(TIME_UP, 409);
        if (!notStarted(prev, now)) return bad("The event has already started.", 409);
        delete next.waiting;
        next.startsAt = now;
      } else if (body.op === "shift") {
        if (prev.ended) return bad("The event has ended. Undo the end first.", 409);
        const minutes = Math.round(num(body.minutes, 0));
        if (!minutes || Math.abs(minutes) > 24 * 60) return bad("Give a number of minutes, up to a day either way.");
        // A start still ahead (a countdown, or a start time) is where the clock begins.
        const startAhead = !prev.waiting && prev.startsAt > now ? prev.startsAt : 0;
        if (minutes > 0) {
          // Time added to a clock that already ran out counts from now, not from the old end;
          // added before the start, it counts from the start.
          next.endsAt = Math.max(prev.endsAt || 0, now, startAhead) + minutes * 60000;
        } else {
          if (!prev.endsAt) return bad("There is no end time to take minutes from. Set one first.");
          next.endsAt = Math.max(now, prev.endsAt + minutes * 60000);
          if (startAhead && next.endsAt <= startAhead) return bad("That would end it before it starts.");
        }
      } else {
        return bad("Start, or shift by some minutes?");
      }
      if (!eventWritten(await putEventIf(db, raw, next).run())) return bad(RACED, 409);
      return json({ ok: true, config: next });
    }

    /* Sign everyone out: every team, dashboard and admin device but the one asking goes
     * back to the start (the page shows its thank-you screen). Codes do not change, so anyone
     * can come back in with theirs. A super admin, LOGOUT typed. */
    if (route === "admin/kick" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      if (!a.who.super) return bad("Only a super admin can sign everyone out.", 403);
      if (str(body.confirm, 20).toUpperCase() !== "LOGOUT") return bad("Type LOGOUT to sign everyone out.");
      const now = Date.now();
      await db.batch([
        db.prepare("INSERT INTO config (k, v) VALUES ('kick', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(String(now)),
        db.prepare("DELETE FROM presence"),
      ]);
      // The one who asked stays in: a fresh token, handed out at the very moment of the sign-out.
      const secret = String((await db.prepare("SELECT v FROM config WHERE k = 'secret'").first())?.v || "");
      const code = a.who.code;
      const token = secret ? now.toString(36) + "." + (await sign(secret, code + "|" + now)) : "";
      return json({ ok: true, at: now, token });
    }

    /* The whole game as one record, for the organizer to keep: the event, the final
     * standings, and every solve, wrong guess (what was typed), opened hint, written answer
     * and its marking, point given by hand and announcement, each with its time. No join
     * codes and no answers to the challenges. */
    if (route === "admin/results" && method === "GET") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const [cfgR, teamsR, chalR, solvesR, attemptsR, unlocksR, answersR, adjR, notesR, alogR] = await db.batch([
        db.prepare("SELECT v FROM config WHERE k = 'event'"),
        db.prepare("SELECT id, name, created_at AS createdAt, wrong FROM teams ORDER BY created_at ASC"),
        db.prepare(`SELECT ${CHALLENGE_COLUMNS} FROM challenges`),
        db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, points, bonus, at FROM solves ORDER BY at ASC"),
        db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, value, at FROM attempts ORDER BY at ASC"),
        db.prepare("SELECT team_id AS teamId, hint_id AS hintId, challenge_id AS chalId, cost, at FROM hint_unlocks ORDER BY at ASC"),
        db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, body, at, status, comment, decided_at AS decidedAt FROM answers ORDER BY at ASC"),
        db.prepare("SELECT team_id AS teamId, points, reason, at FROM adjustments ORDER BY at ASC"),
        db.prepare("SELECT body, at FROM notes ORDER BY at ASC"),
        db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, kind, body, status, comment, at FROM answer_log ORDER BY id ASC"),
      ]);
      const config = parseEvent(cfgR.results.length ? cfgR.results[0].v : "");
      const chalById = new Map(chalR.results.map((c) => [c.id, c]));
      const teamName = new Map(teamsR.results.map((t) => [t.id, t.name]));
      const title = (id) => (chalById.get(id) ? chalById.get(id).title : "(deleted challenge)");
      const tname = (id) => teamName.get(id) || "(deleted team)";
      const solves = scoreSolves(solvesR.results, chalById, hintSpending(unlocksR.results));

      // The final standings, ranked the way the board ranks them: points, then who got
      // there first.
      const rows = teamsR.results.map((t) => {
        const mine = solves.filter((s) => s.teamId === t.id);
        const adjust = adjR.results.filter((x) => x.teamId === t.id).reduce((n, x) => n + (Number(x.points) || 0), 0);
        const points = mine.reduce((n, s) => n + (Number(s.points) || 0), 0) + adjust;
        const last = mine.reduce((n, s) => Math.max(n, s.at || 0), 0);
        const wrong = attemptsR.results.filter((x) => x.teamId === t.id).length;
        return { team: t.name, points, solves: mine.length, wrongGuesses: wrong, hintsOpened: unlocksR.results.filter((u) => u.teamId === t.id).length, pointsByHand: adjust, lastSolveAt: last || null };
      });
      rows.sort((x, y) => y.points - x.points || (x.lastSolveAt || Infinity) - (y.lastSolveAt || Infinity) || x.team.localeCompare(y.team));
      let rank = 0, prev = null;
      rows.forEach((r, i) => {
        const keyNow = r.points + ":" + (r.lastSolveAt || 0);
        if (r.points === 0) r.rank = i + 1;
        else { if (keyNow !== prev) rank = i + 1; r.rank = rank; prev = keyNow; }
      });

      const timeline = [];
      if (config.startsAt) timeline.push({ at: config.startsAt, type: "event started", team: "", challenge: "", points: "", detail: "" });
      for (const s of solves) timeline.push({ at: s.at, type: "solve", team: tname(s.teamId), challenge: title(s.chalId), points: s.points, detail: s.bonus ? `includes +${s.bonus} first solve` : "" });
      for (const x of attemptsR.results) timeline.push({ at: x.at, type: "wrong guess", team: tname(x.teamId), challenge: title(x.chalId), points: "", detail: x.value });
      for (const u of unlocksR.results) timeline.push({ at: u.at, type: "hint opened", team: tname(u.teamId), challenge: title(u.chalId), points: u.cost ? -Number(u.cost) : 0, detail: "" });
      // Every answer sent and every marking, from the log. An answer from before the log
      // existed is only in `answers`: it is taken from there, with its latest marking.
      // (A marking is matched by team, challenge and time on its own: an answer sent before
      // the log existed can still be marked after, and must not show that marking twice.)
      const logged = new Set(), markedAt = new Set();
      for (const x of alogR.results) {
        const key = x.teamId + "|" + x.chalId + "|" + x.at;
        if (x.kind === "sent") {
          logged.add(key);
          timeline.push({ at: x.at, type: "answer sent", team: tname(x.teamId), challenge: title(x.chalId), points: "", detail: x.body });
        } else {
          markedAt.add(key);
          timeline.push({ at: x.at, type: "answer " + x.status, team: tname(x.teamId), challenge: title(x.chalId), points: "", detail: x.comment || "" });
        }
      }
      for (const w of answersR.results) {
        if (logged.has(w.teamId + "|" + w.chalId + "|" + w.at)) continue;
        timeline.push({ at: w.at, type: "answer sent", team: tname(w.teamId), challenge: title(w.chalId), points: "", detail: w.body });
        if (w.status !== "pending" && w.decidedAt && !markedAt.has(w.teamId + "|" + w.chalId + "|" + w.decidedAt))
          timeline.push({ at: w.decidedAt, type: "answer " + w.status, team: tname(w.teamId), challenge: title(w.chalId), points: "", detail: w.comment || "" });
      }
      for (const x of adjR.results) timeline.push({ at: x.at, type: "points by hand", team: tname(x.teamId), challenge: "", points: Number(x.points) || 0, detail: x.reason || "" });
      for (const n of notesR.results) timeline.push({ at: n.at, type: "announcement", team: "", challenge: "", points: "", detail: n.body });
      if (config.ended && config.endedAt) timeline.push({ at: config.endedAt, type: "event ended", team: "", challenge: "", points: "", detail: (config.endedBy || []).join(" and ") });
      else if (config.endsAt && config.endsAt <= Date.now()) timeline.push({ at: config.endsAt, type: "time ran out", team: "", challenge: "", points: "", detail: "" });
      timeline.sort((x, y) => (x.at || 0) - (y.at || 0));

      return json({
        format: "sctactf-results", version: 1, exportedAt: Date.now(),
        event: {
          name: config.name, subtitle: config.subtitle, startsAt: config.startsAt || null, endsAt: config.endsAt || null,
          ended: Boolean(config.ended), endedAt: config.endedAt || null, endedBy: config.endedBy || [], firstSolveBonus: config.firstBlood || 0,
        },
        standings: rows,
        challenges: chalR.results.map((c) => ({
          title: c.title, category: c.category, points: Number(c.points) || 0, visible: Number(c.visible) === 1,
          solves: solves.filter((s) => s.chalId === c.id).length,
          wrongGuesses: attemptsR.results.filter((x) => x.chalId === c.id).length,
        })),
        timeline,
      });
    }

    /* Starting the event. Like the end, one admin cannot do it alone: one asks, a DIFFERENT
     * admin confirms within END_ASK_MS. A super admin can start it alone. Either way it can
     * start with a countdown (0 seconds to an hour) that every team and dashboard sees full
     * screen; the challenges appear when it reaches zero. HOLD puts the event back on hold
     * until START (teams wait on a waiting screen), and stopping a countdown does the same. */
    if (route.startsWith("admin/start/") && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const op = route.slice("admin/start/".length), now = Date.now();
      const me = adminKey(a.who), myName = adminName(a.who);
      const [cfgRow, askRow] = await db.batch([
        db.prepare("SELECT v FROM config WHERE k = 'event'"),
        db.prepare("SELECT v FROM config WHERE k = 'startask'"),
      ]);
      const raw = cfgRow.results.length ? String(cfgRow.results[0].v) : null;
      const askRaw = askRow.results.length ? String(askRow.results[0].v) : null;
      const prev = parseEvent(raw || "");
      const found = parseJson(askRaw || "", null);
      const ask = found && found.exp > now ? found : null;
      const putEvent = (cfg) => putEventIf(db, raw, cfg);
      const dropAsk = () => db.prepare("DELETE FROM config WHERE k = 'startask'");
      const delay = Math.round(num(body.delay, 0));
      const delayOk = Number.isFinite(delay) && delay >= 0 && delay <= 3600;
      const startIn = (seconds) => { const next = { ...prev, startsAt: now + seconds * 1000 }; delete next.waiting; return next; };
      const held = () => ({ ...prev, waiting: 1, startsAt: 0 });

      // A countdown that would finish at or after the end time would start an event that is
      // already over: refused, so the clock can never run over itself.
      const endsTooSoon = (next) => Boolean(next.endsAt && next.endsAt <= next.startsAt);
      const TOO_SOON = "The end time comes before this countdown would finish. Add minutes on the clock or change the end time first.";

      if (op === "hold") {
        if (prev.ended) return bad("The event has ended.", 409);
        if (eventOver(prev, now)) return bad(TIME_UP, 409);
        if (str(body.confirm, 20).toUpperCase() !== "HOLD") return bad("Type HOLD to put the event on hold.");
        const next = held();
        const [w] = await db.batch([putEvent(next), dropAskIf(db, "startask", next)]);
        if (!eventWritten(w)) return bad(RACED, 409);
        return json({ ok: true, config: next });
      }
      if (op === "cancel") {
        // Turns down an ask, and stops a countdown that is running: back on hold. The ask is
        // taken back only if it is still the one this request saw: if it was confirmed in the
        // same moment, the cancel says so instead of claiming it stopped anything.
        const counting = !prev.waiting && prev.startsAt && prev.startsAt > now;
        const next = counting ? held() : prev;
        const stmts = [];
        if (counting) stmts.push(putEvent(next));
        if (askRaw != null) stmts.push(db.prepare("DELETE FROM config WHERE k = 'startask' AND v = ?").bind(askRaw));
        const out = stmts.length ? await db.batch(stmts) : [];
        if (counting && !eventWritten(out[0])) return bad(RACED, 409);
        if (!counting && askRaw != null && ask && !eventWritten(out[0])) return bad("Too late: it was just confirmed. Look again; you can stop the countdown.", 409);
        return json({ ok: true, config: next });
      }
      if (prev.ended) return bad("The event has ended.", 409);
      if (eventOver(prev, now)) return bad(TIME_UP, 409);
      if (!notStarted(prev, now)) return bad("The event has already started.", 409);
      if (op === "now") {
        if (!a.who.super) return bad("Only a super admin can start it alone. Ask to start, and a second admin confirms.", 403);
        if (!delayOk) return bad("A countdown is from 0 seconds to an hour.");
        const next = startIn(delay);
        if (endsTooSoon(next)) return bad(TOO_SOON, 409);
        const [w] = await db.batch([putEvent(next), dropAskIf(db, "startask", next)]);
        if (!eventWritten(w)) return bad(RACED, 409);
        return json({ ok: true, config: next });
      }
      if (op === "request") {
        if (!delayOk) return bad("A countdown is from 0 seconds to an hour.");
        if (endsTooSoon(startIn(delay))) return bad(TOO_SOON, 409);
        if (ask && ask.by !== me) return bad(`${ask.name} already asked. Confirm it instead.`, 409);
        const mine = { by: me, name: myName, at: now, exp: now + END_ASK_MS, delay };
        await db.prepare("INSERT INTO config (k, v) VALUES ('startask', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(mine)).run();
        return json({ ok: true, startReq: { name: mine.name, at: mine.at, exp: mine.exp, delay, mine: true } });
      }
      if (op === "confirm") {
        if (!ask) return bad("Nobody has asked to start, or the ask ran out. Ask again.", 409);
        if (ask.by === me) return bad("A different admin has to confirm. You are the one who asked.", 403);
        const next = startIn(Math.max(0, Math.min(3600, Number(ask.delay) || 0)));
        if (endsTooSoon(next)) return bad(TOO_SOON, 409);
        // One step: the event starts only if the ask is still there, unchanged, and is used up
        // by this very write. A cancel that lands first wins, and this confirm is refused.
        const [w] = await db.batch([
          putEventIf(db, raw, next, " AND EXISTS (SELECT 1 FROM config WHERE k = 'startask' AND v = ?)", [askRaw]),
          dropAskIf(db, "startask", next, askRaw),
        ]);
        if (!eventWritten(w)) return bad("The ask was turned down or changed at the same moment. Look again.", 409);
        return json({ ok: true, config: next });
      }
      return bad("No such step.", 404);
    }

    /* Ending the event. It cannot be done by one admin alone: one asks, a DIFFERENT admin
     * confirms within END_ASK_MS, and both have to type END. Once ended, submissions close,
     * any freeze is lifted so the true final standings show, and every team and dashboard
     * screen turns into the final podium. An admin can undo it if it was a mistake. */
    if (route.startsWith("admin/end/") && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const op = route.slice("admin/end/".length), now = Date.now();
      const me = adminKey(a.who), myName = adminName(a.who);
      const [cfgRow, askRow] = await db.batch([
        db.prepare("SELECT v FROM config WHERE k = 'event'"),
        db.prepare("SELECT v FROM config WHERE k = 'endask'"),
      ]);
      const raw = cfgRow.results.length ? String(cfgRow.results[0].v) : null;
      const askRaw = askRow.results.length ? String(askRow.results[0].v) : null;
      const prev = parseEvent(raw || "");
      const found = parseJson(askRaw || "", null);
      const ask = found && found.exp > now ? found : null;
      const typed = str(body.confirm, 20).toUpperCase();
      const putEvent = (cfg) => putEventIf(db, raw, cfg);
      const dropAsk = () => db.prepare("DELETE FROM config WHERE k = 'endask'");

      if (op === "request") {
        if (prev.ended) return bad("The event has already ended.", 409);
        if (typed !== "END") return bad("Type END to ask.");
        if (ask && ask.by !== me) return bad(`${ask.name} already asked. Confirm it below instead.`, 409);
        const mine = { by: me, name: myName, at: now, exp: now + END_ASK_MS };
        await db.prepare("INSERT INTO config (k, v) VALUES ('endask', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(mine)).run();
        return json({ ok: true, endReq: { name: mine.name, at: mine.at, exp: mine.exp, mine: true } });
      }
      if (op === "cancel") {
        await dropAsk().run();
        return json({ ok: true });
      }
      if (op === "confirm") {
        if (prev.ended) return bad("The event has already ended.", 409);
        if (!ask) return bad("Nobody has asked to end the event, or the request ran out. Ask again.", 409);
        if (ask.by === me) return bad("A different admin has to confirm. You are the one who asked.", 403);
        if (typed !== "END") return bad("Type END to confirm.");
        const next = endedConfig(prev, now, [ask.name, myName]);
        const [w] = await db.batch([
          putEventIf(db, raw, next, " AND EXISTS (SELECT 1 FROM config WHERE k = 'endask' AND v = ?)", [askRaw]),
          dropAskIf(db, "endask", next, askRaw),
        ]);
        if (!eventWritten(w)) return bad("The request was cancelled or changed at the same moment. Look again.", 409);
        return json({ ok: true, config: next });
      }
      // A super admin can end it alone, with the master key instead of a second admin.
      if (op === "force") {
        if (prev.ended) return bad("The event has already ended.", 409);
        if (typed !== "END") return bad("Type END to end it.");
        const refused = await needMaster(a.who, body.master);
        if (refused) return refused;
        const next = endedConfig(prev, now, [myName + " (master key)"]);
        const [w] = await db.batch([putEvent(next), dropAskIf(db, "endask", next)]);
        if (!eventWritten(w)) return bad(RACED, 409);
        return json({ ok: true, config: next });
      }
      if (op === "undo") {
        if (!prev.ended) return bad("The event has not ended.", 409);
        if (typed !== "REOPEN") return bad("Type REOPEN to undo the end.");
        const was = prev.endPrev || {};
        const next = { ...prev, open: was.open ? 1 : 0, freeze: was.freeze ? 1 : 0, frozenAt: was.freeze ? was.frozenAt || now : 0 };
        delete next.ended; delete next.endedAt; delete next.endedBy; delete next.endPrev;
        const [w] = await db.batch([putEvent(next), dropAskIf(db, "endask", next)]);
        if (!eventWritten(w)) return bad(RACED, 409);
        return json({ ok: true, config: next });
      }
      return bad("No such step.", 404);
    }

    // A short message from the organiser that every team and dashboard shows.
    if (route === "admin/note/add" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const note = text(body.body).replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_LEN);
      if (!note) return bad("Type the message first.");
      const done = await db.prepare("INSERT INTO notes (body, at) VALUES (?, ?)").bind(note, Date.now()).run();
      return json({ ok: true, id: done.meta ? done.meta.last_row_id : 0 });
    }
    if (route === "admin/note/delete" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      await db.prepare("DELETE FROM notes WHERE id = ?").bind(Math.round(num(body.id, 0))).run();
      return json({ ok: true });
    }

    // Hand a team a solve by hand, or take one away. Scores are the sum of solves, so this
    // is how the organiser corrects the board.
    if ((route === "admin/solve/add" || route === "admin/solve/delete") && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const teamId = str(body.teamId, 40), chalId = str(body.challengeId, 40);
      if (!teamId || !chalId) return bad("Which team and which challenge?");
      if (route === "admin/solve/delete") {
        // A solve that came from an accepted written answer takes that acceptance with it, in
        // the same transaction, so the team can write again rather than being told it waits.
        const when = Date.now();
        await db.batch([
          db.prepare(
            "INSERT INTO answer_log (team_id, challenge_id, kind, status, comment, at) SELECT ?, ?, 'marked', 'rejected', 'The organiser took this solve back.', ? " +
            "WHERE EXISTS (SELECT 1 FROM answers WHERE team_id = ? AND challenge_id = ? AND status = 'accepted')"
          ).bind(teamId, chalId, when, teamId, chalId),
          db.prepare("DELETE FROM solves WHERE team_id = ? AND challenge_id = ?").bind(teamId, chalId),
          db.prepare("UPDATE answers SET status = 'rejected', comment = 'The organiser took this solve back.', decided_at = ? WHERE team_id = ? AND challenge_id = ? AND status = 'accepted'")
            .bind(when, teamId, chalId),
        ]);
        return json({ ok: true });
      }
      const [teamR, chalR] = await db.batch([
        db.prepare("SELECT id FROM teams WHERE id = ?").bind(teamId),
        db.prepare("SELECT id, points FROM challenges WHERE id = ?").bind(chalId),
      ]);
      if (!teamR.results.length || !chalR.results.length) return bad("That team or challenge no longer exists.", 404);
      await db
        .prepare("INSERT OR IGNORE INTO solves (team_id, challenge_id, points, bonus, at) VALUES (?, ?, ?, 0, ?)")
        .bind(teamId, chalId, chalR.results[0].points, Date.now())
        .run();
      return json({ ok: true });
    }

    // Mark a written answer. Accepting it is the solve: it is scored like any other, first
    // blood included, at the moment it is accepted. Turning it down sends the team the
    // organiser's comment, and they may write again.
    if (route === "admin/answer/decide" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const teamId = str(body.teamId, 40), chalId = str(body.challengeId, 40);
      if (!teamId || !chalId) return bad("Which team and which challenge?");
      if (typeof body.accept !== "boolean") return bad("Accept it or turn it down?");
      // `at` is when the answer being marked was sent. A team may send a new one while the
      // organiser is still reading the old: the decision then belongs to an answer that is no
      // longer there, and must not land on one nobody has read.
      const seenAt = Math.round(num(body.at, 0));
      if (!seenAt) return bad("Say which answer this is about (its time). Reload the page if it is out of date.");
      const comment = text(body.comment).replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_LEN);
      const [ansR, chalR, teamR, cfgR] = await db.batch([
        db.prepare("SELECT status, at FROM answers WHERE team_id = ? AND challenge_id = ?").bind(teamId, chalId),
        db.prepare("SELECT id, points FROM challenges WHERE id = ?").bind(chalId),
        db.prepare("SELECT id FROM teams WHERE id = ?").bind(teamId),
        db.prepare("SELECT v FROM config WHERE k = 'event'"),
      ]);
      if (!ansR.results.length || !chalR.results.length || !teamR.results.length) return bad("That answer is no longer there.", 404);
      const stale = () => bad("That team has sent a new answer since you opened this one. Read the new one before you mark it.", 409);
      if (Number(ansR.results[0].at) !== seenAt) return stale();
      const now = Date.now();
      const bonus = whole(parseEvent(cfgR.results.length ? cfgR.results[0].v : "").firstBlood, 1000);
      // The decision and its solve are one transaction, so two organisers marking the same
      // answer at once can never leave it accepted without its points, or turned down with
      // them: whichever decision lands last decides both tables. The answer's time is
      // checked inside the update itself, so a new answer that arrives after the read above
      // cannot be marked unread, and the solve statement only acts if that update did.
      const [marked] = await db.batch([
        db.prepare("UPDATE answers SET status = ?, comment = ?, decided_at = ? WHERE team_id = ? AND challenge_id = ? AND at = ?")
          .bind(body.accept ? "accepted" : "rejected", comment, now, teamId, chalId, seenAt),
        body.accept
          ? db.prepare(
              "INSERT OR IGNORE INTO solves (team_id, challenge_id, points, bonus, at) " +
              "SELECT ?, ?, ?, CASE WHEN EXISTS (SELECT 1 FROM solves WHERE challenge_id = ?) THEN 0 ELSE ? END, ? " +
              "WHERE EXISTS (SELECT 1 FROM answers WHERE team_id = ? AND challenge_id = ? AND status = 'accepted' AND at = ?)"
            ).bind(teamId, chalId, chalR.results[0].points, chalId, bonus, now, teamId, chalId, seenAt)
          // Turning down an answer that was accepted before also takes the solve back.
          : db.prepare(
              "DELETE FROM solves WHERE team_id = ? AND challenge_id = ? " +
              "AND EXISTS (SELECT 1 FROM answers WHERE team_id = ? AND challenge_id = ? AND status = 'rejected' AND at = ?)"
            ).bind(teamId, chalId, teamId, chalId, seenAt),
        // Kept for the game log, only if the marking above went in.
        db.prepare(
          "INSERT INTO answer_log (team_id, challenge_id, kind, status, comment, at) SELECT ?, ?, 'marked', ?, ?, ? " +
          "WHERE EXISTS (SELECT 1 FROM answers WHERE team_id = ? AND challenge_id = ? AND at = ? AND decided_at = ? AND status = ?)"
        ).bind(teamId, chalId, body.accept ? "accepted" : "rejected", comment, now, teamId, chalId, seenAt, now, body.accept ? "accepted" : "rejected"),
      ]);
      if (!marked.meta || !marked.meta.changes) return stale();
      return json({ ok: true, status: body.accept ? "accepted" : "rejected" });
    }

    // Give a team points, or take some away, with a reason everyone can read: a bonus for
    // the best write-up, a penalty for sharing flags.
    if (route === "admin/adjust/add" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const teamId = str(body.teamId, 40);
      const pts = Math.max(-MAX_POINTS, Math.min(MAX_POINTS, Math.round(num(body.points, 0))));
      const reason = text(body.reason).replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_REASON_LEN);
      if (!teamId) return bad("Which team?");
      if (!pts) return bad("How many points? Use a minus sign to take points away.");
      if (!reason) return bad("Say what it is for. Teams will see the reason.");
      const team = await db.prepare("SELECT id FROM teams WHERE id = ?").bind(teamId).first();
      if (!team) return bad("That team no longer exists.", 404);
      const done = await db.prepare("INSERT INTO adjustments (team_id, points, reason, at) VALUES (?, ?, ?, ?)").bind(teamId, pts, reason, Date.now()).run();
      return json({ ok: true, id: done.meta ? done.meta.last_row_id : 0, points: pts });
    }
    if (route === "admin/adjust/delete" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      await db.prepare("DELETE FROM adjustments WHERE id = ?").bind(Math.round(num(body.id, 0))).run();
      return json({ ok: true });
    }

    // Take back what a team paid for a hint (the hint stays open to them).
    if (route === "admin/unlock/refund" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const teamId = str(body.teamId, 40), hintId = str(body.hintId, 40);
      if (!teamId || !hintId) return bad("Which team and which hint?");
      await db.prepare("UPDATE hint_unlocks SET cost = 0 WHERE team_id = ? AND hint_id = ?").bind(teamId, hintId).run();
      return json({ ok: true });
    }

    /* Reset the event: a super admin, RESET typed, and the master key. It clears everything
     * that happened during the event (solves, wrong guesses, opened hints, written answers,
     * points given by hand, announcements, a pending ask to end it, and the end itself) and
     * keeps everything it was built from: teams and their codes, challenges, files,
     * dashboards and admins. The board comes back unfrozen and, if it had ended, open again. */
    if (route === "admin/reset" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      if (str(body.confirm, 20).toUpperCase() !== "RESET") return bad("Type RESET to reset the event.");
      const refused = await needMaster(a.who, body.master);
      if (refused) return refused;
      const prev = await readConfig(db);
      // The clock goes back to the beginning too: no start or end time, no freeze, and the
      // event waits on hold until someone presses START (the START menu, with its countdown).
      const next = { ...prev, freeze: 0, frozenAt: 0, startsAt: 0, endsAt: 0, waiting: 1 };
      if (prev.ended) next.open = prev.endPrev && prev.endPrev.open === 0 ? 0 : 1;
      delete next.ended; delete next.endedAt; delete next.endedBy; delete next.endPrev;
      await db.batch([
        db.prepare("DELETE FROM solves"),
        db.prepare("DELETE FROM attempts"),
        db.prepare("DELETE FROM hint_unlocks"),
        db.prepare("DELETE FROM answers"),
        db.prepare("DELETE FROM answer_log"),
        db.prepare("DELETE FROM adjustments"),
        db.prepare("DELETE FROM notes"),
        db.prepare("UPDATE teams SET wrong = 0"),
        db.prepare("DELETE FROM config WHERE k = 'endask'"),
        db.prepare("DELETE FROM config WHERE k = 'startask'"),
        db.prepare("INSERT INTO config (k, v) VALUES ('event', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(next)),
      ]);
      return json({ ok: true, config: next });
    }

    return json({ ok: false, reason: `No route ${method} /api/sctactf/${route}` }, 404);
  };

  try {
    await ensureSchema(db);
    const res = await respond();
    // Anything an organiser changes can change what the room sees. Raising the revision
    // here, for every admin write that went through, means no admin route can forget to.
    if (method === "POST" && segs[0] === "admin" && res.status === 200) await bump().run();
    return res;
  } catch (err) {
    // The message can carry SQL or table names, so it goes to the log, not to the browser.
    console.error("sctactf api error", route, err && err.message ? err.message : String(err));
    return json({ ok: false, reason: "Server error. Try again in a moment." }, 500);
  }
}
