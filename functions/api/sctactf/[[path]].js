/**
 * South CTA CTF API  ·  Cloudflare Pages Function
 * Serves /api/sctactf/*  on the same origin as the site, so the page needs no
 * CORS and the site's `connect-src 'self'` CSP needs no change.
 *
 * Bindings expected:
 *   CTF_DB     D1 database (see schema.sql)
 *   ADMIN_KEY  secret; the admin code, typed into the same box as every other code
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

const CACHE_SECONDS = 2;      // edge cache of the state payload: keeps D1 reads flat as the class grows
const WRONG_PER_MINUTE = 5;   // wrong flags, per team per challenge
const FAIL_WINDOW_MS = 10 * 60_000;
const FAIL_LIMIT = 100;       // wrong codes per network per window; a class shares one IP, so this is generous
const MAX_BODY = 16 * 1024;
const MAX_FLAG_LEN = 200;
const MAX_NAME_LEN = 60;
const RENAME_COOLDOWN_MS = 10_000;
const MAX_POINTS = 10_000;
const CODE_ALPHABET = "ACDEFGHJKLMNPQRTUVWXY3479"; // no O/0, I/1, S/5, B/8
const CODE_LEN = 6;           // 25^6 = 244 million, against a dozen live codes
const CUSTOM_CODE = /^[A-Z0-9]{5,12}$/;
const ADMIN_CODE = /^[A-Z0-9]{8,24}$/;  // extra admin codes are longer: they open everything
const ADMIN_CODE_LEN = 10;
const LOOKUP_CODE = /^[A-Z0-9]{4,12}$/;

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

/** Proof that this exact code already came through /enter. Only the server can make one. */
async function sign(secret, code) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`sctactf-session|${code}`)));
  let hex = "";
  for (let i = 0; i < 16; i++) hex += mac[i].toString(16).padStart(2, "0");
  return hex;
}

const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
// A name people will read on a projector: no control characters, no runs of whitespace.
const cleanName = (v) => String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LEN);
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const points = (v) => Math.max(0, Math.min(MAX_POINTS, Math.round(num(v, 0))));

async function readConfig(db) {
  const row = await db.prepare("SELECT v FROM config WHERE k = 'event'").first();
  if (!row) return { name: "South CTA CTF", subtitle: "", open: 1, freeze: 0, frozenAt: 0, endsAt: 0 };
  try { return JSON.parse(row.v); } catch { return {}; }
}

function submissionsClosed(config) {
  if (!config.open) return "Submissions are closed.";
  if (config.endsAt && Date.now() > config.endsAt) return "The event has ended.";
  return null;
}

/** What a team or dashboard sees. Carries no codes and no flags. */
async function publicState(db) {
  const [cfgR, teamsR, chalR, solvesR] = await db.batch([
    db.prepare("SELECT v FROM config WHERE k = 'event'"),
    db.prepare("SELECT id, name FROM teams ORDER BY created_at ASC"),
    db.prepare("SELECT id, title, category, points, description, click FROM challenges WHERE visible = 1"),
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, points, at FROM solves"),
  ]);

  let config = {};
  if (cfgR.results.length) { try { config = JSON.parse(cfgR.results[0].v); } catch { config = {}; } }

  let solves = solvesR.results;
  // While the board is frozen, everyone but the organiser sees it as it stood at the freeze.
  if (config.freeze && config.frozenAt) solves = solves.filter((s) => s.at <= config.frozenAt);

  return {
    config,
    teams: teamsR.results,
    challenges: chalR.results,
    solves,
    now: Date.now(),
  };
}

/**
 * While the board is frozen, the public feed hides every solve after the freeze, the team's
 * own included. A team still needs to know what it has solved, or its play view would keep
 * offering challenges it already has. So a team gets its own solves alongside, as `mine`.
 * It is only its own: the frozen standings for everyone else stay exactly as they were.
 */
async function withMine(db, payload, teamId) {
  const c = payload.config || {};
  if (!(c.freeze && c.frozenAt) || !teamId) return payload;
  const rows = await db
    .prepare("SELECT team_id AS teamId, challenge_id AS chalId, points, at FROM solves WHERE team_id = ?")
    .bind(teamId)
    .all();
  return { ...payload, mine: rows.results };
}

/** Everything, for the Admin tab: codes, flags, hidden challenges, wrong guesses. */
async function adminState(db, who) {
  const [cfgR, teamsR, dashR, chalR, solvesR, attemptsR, adminsR] = await db.batch([
    db.prepare("SELECT v FROM config WHERE k = 'event'"),
    db.prepare("SELECT id, name, code FROM teams ORDER BY created_at ASC"),
    db.prepare("SELECT id, name, code FROM dashboards ORDER BY created_at ASC"),
    db.prepare("SELECT id, title, category, points, description, flag, ignore_case AS ignoreCase, visible, click FROM challenges"),
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, points, at FROM solves"),
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, value, at FROM attempts ORDER BY at DESC LIMIT 100"),
    db.prepare("SELECT id, name, code, super FROM admins ORDER BY created_at ASC"),
  ]);

  let config = {};
  if (cfgR.results.length) { try { config = JSON.parse(cfgR.results[0].v); } catch { config = {}; } }

  return {
    config,
    teams: teamsR.results,
    dashboards: dashR.results,
    // You are only shown the admin codes you are allowed to manage: the owner sees them all,
    // a super admin sees the ordinary ones, an ordinary admin sees none.
    level: who.root ? "owner" : who.super ? "super" : "admin",
    admins: who.root ? adminsR.results : who.super ? adminsR.results.filter((x) => Number(x.super) !== 1) : [],
    challenges: chalR.results,
    solves: solvesR.results,
    attempts: attemptsR.results,
    now: Date.now(),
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
    const declared = Number(request.headers.get("content-length") || 0);
    if (declared > MAX_BODY) return bad("That request is too large.", 413);
    const text = await request.text();
    if (text.length > MAX_BODY) return bad("That request is too large.", 413);
    try { body = JSON.parse(text); } catch { body = {}; }
    if (!body || typeof body !== "object") body = {};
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
    const norm = typed.toUpperCase();
    const token = str(request.headers.get("x-token"), 64);
    const lookup = LOOKUP_CODE.test(norm);
    const wantTeam = lookup && kinds.includes("team");
    const wantDash = lookup && kinds.includes("dashboard");
    const wantAdmin = ADMIN_CODE.test(norm) && kinds.includes("admin") && Boolean(env.ADMIN_KEY);
    const stmts = [db.prepare("SELECT v FROM config WHERE k = 'secret'")];
    if (wantTeam) stmts.push(db.prepare("SELECT id, name FROM teams WHERE code = ?").bind(norm));
    if (wantDash) stmts.push(db.prepare("SELECT id, name FROM dashboards WHERE code = ?").bind(norm));
    if (wantAdmin) stmts.push(db.prepare("SELECT id, name, super FROM admins WHERE code = ?").bind(norm));
    const out = await db.batch(stmts);

    const secret = String(out[0].results[0]?.v || "");
    const trusted = Boolean(secret && token && typed) && timingSafeEqual(token, await sign(secret, typed));

    let who = null, at = 1;
    if (kinds.includes("admin") && env.ADMIN_KEY && timingSafeEqual(typed, env.ADMIN_KEY)) {
      who = { kind: "admin", code: typed, root: true, super: true };
    }
    if (wantTeam) {
      const t = out[at++].results[0];
      if (t && !who) who = { kind: "team", id: t.id, name: t.name, code: norm };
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
    if (trusted) return who ? { who, secret } : { deny: invalid(kinds) };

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
      return { who, secret };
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

  const asAdmin = async () => {
    if (!env.ADMIN_KEY) return { deny: invalid(["admin"]) };
    return resolveCode(request.headers.get("x-admin-key") || "", ["admin"]);
  };

  /** A code someone wants to assign. Unique across teams, dashboards and admins, and never the ADMIN_KEY. */
  async function checkCustomCode(code, kind) {
    if (kind === "admin") {
      if (!ADMIN_CODE.test(code)) return "An admin code is 8 to 24 letters and digits, with no spaces.";
    } else if (!CUSTOM_CODE.test(code)) {
      return "A code is 5 to 12 letters and digits, with no spaces.";
    }
    if (env.ADMIN_KEY && String(env.ADMIN_KEY).toUpperCase() === code) return "That is the admin code. Pick something else.";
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

  try {
    /* ---------- anyone with a code ---------- */

    if (route === "enter" && method === "POST") {
      const r = await resolveCode(body.code, ["admin", "team", "dashboard"]);
      if (r.deny) return r.deny;
      const who = r.who;
      // code is the exact string the device should keep and send back; the token is bound to it.
      const secret = r.secret || (await makeSecret());
      const pass = { ok: true, kind: who.kind, code: who.code, token: secret ? await sign(secret, who.code) : "" };
      if (who.kind === "team") return json({ ...pass, teamId: who.id, teamName: who.name });
      if (who.kind === "dashboard") return json({ ...pass, name: who.name });
      return json({ ...pass, name: who.name || "" });
    }

    if (route === "state" && method === "GET") {
      const r = await resolveCode(request.headers.get("x-code") || "", ["team", "dashboard"]);
      if (r.deny) return r.deny;

      // The cache sits behind the code check, never in front of it. The entry is the same
      // for every viewer, so one D1 read per couple of seconds serves the whole room.
      const cache = caches.default;
      const key = new Request(new URL("/api/sctactf/state", request.url).toString(), { method: "GET" });
      let payload;
      const hit = await cache.match(key);
      if (hit) {
        payload = await hit.json();
      } else {
        payload = await publicState(db);
        waitUntil(cache.put(key, new Response(JSON.stringify(payload), {
          headers: { "content-type": "application/json", "cache-control": `public, max-age=${CACHE_SECONDS}` },
        })));
      }
      const me = r.who.kind === "team" ? { kind: "team", id: r.who.id, name: r.who.name } : { kind: "dashboard", name: r.who.name };
      // The shared cache entry never carries one team's solves; they are added per request.
      if (r.who.kind === "team") payload = await withMine(db, payload, r.who.id);
      return json({ me, ...payload });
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
      await db.prepare("UPDATE teams SET name = ?, renamed_at = ? WHERE id = ?").bind(name, Date.now(), r.who.id).run();
      return json({ ok: true, teamName: name });
    }

    if (route === "submit" && method === "POST") {
      const chalId = str(body.challengeId, 40);
      const guess = str(body.flag, MAX_FLAG_LEN);
      if (!str(body.code, 200) || !chalId) return bad("Missing team code or challenge.");

      const r = await resolveCode(body.code, ["team"]);
      if (r.deny) return r.deny;
      const team = r.who;

      const config = await readConfig(db);
      const closed = submissionsClosed(config);
      if (closed) return bad(closed);

      const chal = await db
        .prepare("SELECT id, points, flag, click, ignore_case AS ignoreCase FROM challenges WHERE id = ? AND visible = 1")
        .bind(chalId)
        .first();
      if (!chal) return bad("That challenge is not available.", 404);

      const already = await db
        .prepare("SELECT 1 FROM solves WHERE team_id = ? AND challenge_id = ?")
        .bind(team.id, chal.id)
        .first();
      if (already) return bad("Your team already has this one.");

      // A one-click challenge has no flag at all: asking for it is solving it.
      if (Number(chal.click) === 1) {
        await db
          .prepare("INSERT OR IGNORE INTO solves (team_id, challenge_id, points, at) VALUES (?, ?, ?, ?)")
          .bind(team.id, chal.id, chal.points, Date.now())
          .run();
        return json({ ok: true, points: chal.points, state: await withMine(db, await publicState(db), team.id) });
      }
      if (!guess) return bad("Type a flag first.");

      // The flag never leaves the server; only a yes or no does.
      const ic = Number(chal.ignoreCase) === 1;
      const want = ic ? String(chal.flag).trim().toLowerCase() : String(chal.flag).trim();
      const got = ic ? guess.toLowerCase() : guess;

      // Take a slot in this team's allowance for this challenge BEFORE looking at the
      // guess, in a single statement. Counting first and inserting afterwards would let a
      // burst of parallel guesses all read the same count and all get checked.
      const at = Date.now();
      const slot = await db
        .prepare(
          "INSERT INTO attempts (team_id, challenge_id, value, at) SELECT ?, ?, ?, ? " +
          "WHERE (SELECT COUNT(*) FROM attempts WHERE team_id = ? AND challenge_id = ? AND at > ?) < ?"
        )
        .bind(team.id, chal.id, guess, at, team.id, chal.id, at - 60_000, WRONG_PER_MINUTE)
        .run();
      if (!slot.meta || !slot.meta.changes) {
        return bad("Too many wrong guesses on this one. Wait a minute and think it through.", 429);
      }

      if (!timingSafeEqual(got, want)) return json({ ok: false, reason: "Not the flag. Try again." });

      // Right: it was not a wrong guess after all, so it comes back out of that log.
      await db.batch([
        db.prepare("DELETE FROM attempts WHERE id = ?").bind(slot.meta.last_row_id),
        db.prepare("INSERT OR IGNORE INTO solves (team_id, challenge_id, points, at) VALUES (?, ?, ?, ?)")
          .bind(team.id, chal.id, chal.points, Date.now()),
      ]);

      // Hand back fresh state so the solver sees it immediately, ahead of the cache.
      return json({ ok: true, points: chal.points, state: await withMine(db, await publicState(db), team.id) });
    }

    /* ---------- admin ---------- */

    if (route === "admin/state" && method === "GET") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      return json(await adminState(db, a.who));
    }

    if (route === "admin/config" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const prev = await readConfig(db);
      const freeze = body.freeze ? 1 : 0;
      const next = {
        name: str(body.name, MAX_NAME_LEN) || "South CTA CTF",
        subtitle: str(body.subtitle, 120),
        open: body.open ? 1 : 0,
        // Whether teams may rename themselves. On unless the organiser turns it off.
        renames: body.renames === false ? 0 : 1,
        freeze,
        // Keep the original freeze moment if it was already frozen.
        frozenAt: freeze ? (prev.freeze && prev.frozenAt ? prev.frozenAt : Date.now()) : 0,
        endsAt: Math.max(0, num(body.endsAt, 0)),
      };
      await db.prepare("INSERT INTO config (k, v) VALUES ('event', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v")
        .bind(JSON.stringify(next)).run();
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
        }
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
      if (body.code !== undefined && body.code !== null && String(body.code).trim() !== "") {
        code = str(body.code, 40).toUpperCase();
        if (code !== exists.code) {
          const why = await checkCustomCode(code, kind);
          if (why) return bad(why);
        }
      } else {
        code = await freeCode(kind);
      }
      await db.prepare(`UPDATE ${table} SET code = ? WHERE id = ?`).bind(code, id).run();
      return json({ ok: true, code });
    }

    if (route === "admin/challenge/add" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const title = str(body.title, MAX_NAME_LEN);
      const flag = str(body.flag, MAX_FLAG_LEN);
      const click = body.click ? 1 : 0;
      if (!title) return bad("Give it a title.");
      if (!flag && !click) return bad("Give it a flag, or make it a one-click challenge.");
      const id = newId();
      await db.prepare(
        "INSERT INTO challenges (id, title, category, points, description, flag, ignore_case, visible, click, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)"
      ).bind(
        id, title, str(body.category, 40) || "Misc", points(body.points),
        str(body.description, 4000), flag, body.ignoreCase === false ? 0 : 1, click, Date.now()
      ).run();
      return json({ ok: true, id });
    }

    if (route === "admin/challenge/update" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      const id = str(body.id, 40);
      if (!id) return bad("Which challenge?");
      const cur = await db.prepare("SELECT flag, click FROM challenges WHERE id = ?").bind(id).first();
      if (!cur) return bad("That challenge no longer exists.", 404);
      if (body.title !== undefined && !str(body.title, MAX_NAME_LEN)) return bad("Give it a title.");
      const nextClick = body.click !== undefined ? (body.click ? 1 : 0) : Number(cur.click);
      const nextFlag = body.flag ? str(body.flag, MAX_FLAG_LEN) : cur.flag;
      if (!nextClick && !nextFlag) return bad("Give it a flag, or make it a one-click challenge.");
      const sets = [], vals = [];
      if (body.title !== undefined)       { sets.push("title = ?");       vals.push(str(body.title, MAX_NAME_LEN)); }
      if (body.category !== undefined)    { sets.push("category = ?");    vals.push(str(body.category, 40) || "Misc"); }
      if (body.points !== undefined)      { sets.push("points = ?");      vals.push(points(body.points)); }
      if (body.description !== undefined) { sets.push("description = ?"); vals.push(str(body.description, 4000)); }
      if (body.flag)                      { sets.push("flag = ?");        vals.push(str(body.flag, MAX_FLAG_LEN)); }
      if (body.ignoreCase !== undefined)  { sets.push("ignore_case = ?"); vals.push(body.ignoreCase ? 1 : 0); }
      if (body.visible !== undefined)     { sets.push("visible = ?");     vals.push(body.visible ? 1 : 0); }
      if (body.click !== undefined)       { sets.push("click = ?");       vals.push(body.click ? 1 : 0); }
      if (!sets.length) return bad("Nothing to change.");
      vals.push(id);
      await db.prepare(`UPDATE challenges SET ${sets.join(", ")} WHERE id = ?`).bind(...vals).run();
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
        db.prepare("DELETE FROM challenges WHERE id = ?").bind(id),
      ]);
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
        await db.prepare("DELETE FROM solves WHERE team_id = ? AND challenge_id = ?").bind(teamId, chalId).run();
        return json({ ok: true });
      }
      const [teamR, chalR] = await db.batch([
        db.prepare("SELECT id FROM teams WHERE id = ?").bind(teamId),
        db.prepare("SELECT id, points FROM challenges WHERE id = ?").bind(chalId),
      ]);
      if (!teamR.results.length || !chalR.results.length) return bad("That team or challenge no longer exists.", 404);
      await db
        .prepare("INSERT OR IGNORE INTO solves (team_id, challenge_id, points, at) VALUES (?, ?, ?, ?)")
        .bind(teamId, chalId, chalR.results[0].points, Date.now())
        .run();
      return json({ ok: true });
    }

    if (route === "admin/reset" && method === "POST") {
      const a = await asAdmin();
      if (a.deny) return a.deny;
      await db.batch([
        db.prepare("DELETE FROM solves"),
        db.prepare("DELETE FROM attempts"),
      ]);
      return json({ ok: true });
    }

    return json({ ok: false, reason: `No route ${method} /api/sctactf/${route}` }, 404);
  } catch (err) {
    // The message can carry SQL or table names, so it goes to the log, not to the browser.
    console.error("sctactf api error", route, err && err.message ? err.message : String(err));
    return json({ ok: false, reason: "Server error. Try again in a moment." }, 500);
  }
}
