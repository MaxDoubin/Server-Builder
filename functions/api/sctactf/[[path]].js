/**
 * South CTA CTF API  ·  Cloudflare Pages Function
 * Serves /api/sctactf/*  on the same origin as the site, so the page needs no
 * CORS and the site's `connect-src 'self'` CSP needs no change.
 *
 * Bindings expected:
 *   CTF_DB     D1 database (see schema.sql)
 *   ADMIN_KEY  secret; the passphrase the Admin tab asks for
 */

const CACHE_SECONDS = 2;      // edge cache on /state: keeps D1 reads flat as the class grows
const WRONG_PER_MINUTE = 5;   // per team, per challenge
const MAX_FLAG_LEN = 200;
const MAX_NAME_LEN = 60;
const CODE_ALPHABET = "ACDEFGHJKLMNPQRTUVWXY3479"; // no O/0, I/1, S/5, B/8

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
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

function newCode() {
  const r = new Uint8Array(4);
  crypto.getRandomValues(r);
  let s = "";
  for (let i = 0; i < 4; i++) s += CODE_ALPHABET[r[i] % CODE_ALPHABET.length];
  return s;
}

const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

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

/** Public state. Carries no join codes and no flags. */
async function publicState(db) {
  const [cfgR, teamsR, chalR, solvesR] = await db.batch([
    db.prepare("SELECT v FROM config WHERE k = 'event'"),
    db.prepare("SELECT id, name FROM teams ORDER BY created_at ASC"),
    db.prepare("SELECT id, title, category, points, description FROM challenges WHERE visible = 1"),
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

/** Everything, for the Admin tab: join codes, flags, hidden challenges, wrong guesses. */
async function adminState(db) {
  const [cfgR, teamsR, chalR, solvesR, attemptsR] = await db.batch([
    db.prepare("SELECT v FROM config WHERE k = 'event'"),
    db.prepare("SELECT id, name, code FROM teams ORDER BY created_at ASC"),
    db.prepare("SELECT id, title, category, points, description, flag, ignore_case AS ignoreCase, visible FROM challenges"),
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, points, at FROM solves"),
    db.prepare("SELECT team_id AS teamId, challenge_id AS chalId, value, at FROM attempts ORDER BY at DESC LIMIT 100"),
  ]);

  let config = {};
  if (cfgR.results.length) { try { config = JSON.parse(cfgR.results[0].v); } catch { config = {}; } }

  return {
    config,
    teams: teamsR.results,
    challenges: chalR.results,
    solves: solvesR.results,
    attempts: attemptsR.results,
    now: Date.now(),
  };
}

async function uniqueCode(db) {
  for (let i = 0; i < 40; i++) {
    const code = newCode();
    const clash = await db.prepare("SELECT 1 FROM teams WHERE code = ?").bind(code).first();
    if (!clash) return code;
  }
  throw new Error("could not allocate a free join code");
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

  let body = {};
  if (method === "POST") {
    try { body = await request.json(); } catch { body = {}; }
  }

  const isAdmin = () => {
    const key = request.headers.get("x-admin-key") || "";
    return Boolean(env.ADMIN_KEY) && timingSafeEqual(key, env.ADMIN_KEY);
  };
  const requireAdmin = () => {
    if (!env.ADMIN_KEY) return json({ ok: false, reason: "No ADMIN_KEY secret is set on this project. See README.md." }, 503);
    if (!isAdmin()) return json({ ok: false, reason: "Wrong passphrase." }, 401);
    return null;
  };

  try {
    /* ---------- public ---------- */

    if (route === "state" && method === "GET") {
      const cache = caches.default;
      const key = new Request(new URL("/api/sctactf/state", request.url).toString(), { method: "GET" });
      const hit = await cache.match(key);
      if (hit) return hit;

      const res = json(await publicState(db), 200, { "cache-control": `public, max-age=${CACHE_SECONDS}` });
      waitUntil(cache.put(key, res.clone()));
      return res;
    }

    if (route === "join" && method === "POST") {
      const code = str(body.code, 8).toUpperCase();
      if (!code) return bad("Type the code first.");
      const team = await db.prepare("SELECT id, name FROM teams WHERE code = ?").bind(code).first();
      if (!team) return bad("No team has that code. Check it with your teacher.", 404);
      return json({ ok: true, teamId: team.id, teamName: team.name });
    }

    if (route === "submit" && method === "POST") {
      const code = str(body.code, 8).toUpperCase();
      const chalId = str(body.challengeId, 40);
      const guess = str(body.flag, MAX_FLAG_LEN);
      if (!code || !chalId || !guess) return bad("Missing team code, challenge or flag.");

      const config = await readConfig(db);
      const closed = submissionsClosed(config);
      if (closed) return bad(closed);

      const team = await db.prepare("SELECT id, name FROM teams WHERE code = ?").bind(code).first();
      if (!team) return bad("Your team code is no longer valid. Join again.", 403);

      const chal = await db
        .prepare("SELECT id, points, flag, ignore_case AS ignoreCase FROM challenges WHERE id = ? AND visible = 1")
        .bind(chalId)
        .first();
      if (!chal) return bad("That challenge is not available.", 404);

      const already = await db
        .prepare("SELECT 1 FROM solves WHERE team_id = ? AND challenge_id = ?")
        .bind(team.id, chal.id)
        .first();
      if (already) return bad("Your team already has this one.");

      const since = Date.now() - 60_000;
      const recent = await db
        .prepare("SELECT COUNT(*) AS n FROM attempts WHERE team_id = ? AND challenge_id = ? AND at > ?")
        .bind(team.id, chal.id, since)
        .first();
      if ((recent?.n || 0) >= WRONG_PER_MINUTE) {
        return bad("Too many wrong guesses on this one. Wait a minute and think it through.", 429);
      }

      // The flag never leaves the server; only this boolean does.
      const ic = Number(chal.ignoreCase) === 1;
      const want = ic ? String(chal.flag).trim().toLowerCase() : String(chal.flag).trim();
      const got = ic ? guess.toLowerCase() : guess;

      if (!timingSafeEqual(got, want)) {
        await db
          .prepare("INSERT INTO attempts (team_id, challenge_id, value, at) VALUES (?, ?, ?, ?)")
          .bind(team.id, chal.id, guess, Date.now())
          .run();
        return json({ ok: false, reason: "Not the flag. Try again." });
      }

      await db
        .prepare("INSERT OR IGNORE INTO solves (team_id, challenge_id, points, at) VALUES (?, ?, ?, ?)")
        .bind(team.id, chal.id, chal.points, Date.now())
        .run();

      // Hand back fresh state so the solver sees it immediately, ahead of the cache.
      return json({ ok: true, points: chal.points, state: await publicState(db) });
    }

    /* ---------- admin ---------- */

    if (route === "admin/check" && method === "POST") {
      if (!env.ADMIN_KEY) return json({ ok: false, reason: "No ADMIN_KEY secret is set on this project. See README.md." }, 503);
      return isAdmin() ? json({ ok: true }) : json({ ok: false, reason: "Wrong passphrase." }, 401);
    }

    if (route === "admin/state" && method === "GET") {
      const deny = requireAdmin();
      if (deny) return deny;
      return json(await adminState(db));
    }

    if (route === "admin/config" && method === "POST") {
      const deny = requireAdmin();
      if (deny) return deny;
      const prev = await readConfig(db);
      const freeze = body.freeze ? 1 : 0;
      const next = {
        name: str(body.name, MAX_NAME_LEN) || "South CTA CTF",
        subtitle: str(body.subtitle, 120),
        open: body.open ? 1 : 0,
        freeze,
        // Keep the original freeze moment if it was already frozen.
        frozenAt: freeze ? (prev.freeze && prev.frozenAt ? prev.frozenAt : Date.now()) : 0,
        endsAt: num(body.endsAt, 0),
      };
      await db.prepare("INSERT INTO config (k, v) VALUES ('event', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v")
        .bind(JSON.stringify(next)).run();
      return json({ ok: true, config: next });
    }

    if (route === "admin/team/add" && method === "POST") {
      const deny = requireAdmin();
      if (deny) return deny;
      const name = str(body.name, MAX_NAME_LEN);
      if (!name) return bad("Give the team a name.");
      const id = newId();
      const code = await uniqueCode(db);
      await db.prepare("INSERT INTO teams (id, name, code, created_at) VALUES (?, ?, ?, ?)")
        .bind(id, name, code, Date.now()).run();
      return json({ ok: true, team: { id, name, code } });
    }

    if (route === "admin/team/delete" && method === "POST") {
      const deny = requireAdmin();
      if (deny) return deny;
      const id = str(body.id, 40);
      if (!id) return bad("Which team?");
      await db.batch([
        db.prepare("DELETE FROM solves WHERE team_id = ?").bind(id),
        db.prepare("DELETE FROM attempts WHERE team_id = ?").bind(id),
        db.prepare("DELETE FROM teams WHERE id = ?").bind(id),
      ]);
      return json({ ok: true });
    }

    if (route === "admin/challenge/add" && method === "POST") {
      const deny = requireAdmin();
      if (deny) return deny;
      const title = str(body.title, MAX_NAME_LEN);
      const flag = str(body.flag, MAX_FLAG_LEN);
      if (!title) return bad("Give it a title.");
      if (!flag) return bad("Give it a flag.");
      const id = newId();
      await db.prepare(
        "INSERT INTO challenges (id, title, category, points, description, flag, ignore_case, visible, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)"
      ).bind(
        id, title, str(body.category, 40) || "Misc", num(body.points, 0),
        str(body.description, 4000), flag, body.ignoreCase === false ? 0 : 1, Date.now()
      ).run();
      return json({ ok: true, id });
    }

    if (route === "admin/challenge/update" && method === "POST") {
      const deny = requireAdmin();
      if (deny) return deny;
      const id = str(body.id, 40);
      if (!id) return bad("Which challenge?");
      const sets = [], vals = [];
      if (body.title !== undefined)       { sets.push("title = ?");       vals.push(str(body.title, MAX_NAME_LEN)); }
      if (body.category !== undefined)    { sets.push("category = ?");    vals.push(str(body.category, 40) || "Misc"); }
      if (body.points !== undefined)      { sets.push("points = ?");      vals.push(num(body.points, 0)); }
      if (body.description !== undefined) { sets.push("description = ?"); vals.push(str(body.description, 4000)); }
      if (body.flag)                      { sets.push("flag = ?");        vals.push(str(body.flag, MAX_FLAG_LEN)); }
      if (body.ignoreCase !== undefined)  { sets.push("ignore_case = ?"); vals.push(body.ignoreCase ? 1 : 0); }
      if (body.visible !== undefined)     { sets.push("visible = ?");     vals.push(body.visible ? 1 : 0); }
      if (!sets.length) return bad("Nothing to change.");
      vals.push(id);
      await db.prepare(`UPDATE challenges SET ${sets.join(", ")} WHERE id = ?`).bind(...vals).run();
      return json({ ok: true });
    }

    if (route === "admin/challenge/delete" && method === "POST") {
      const deny = requireAdmin();
      if (deny) return deny;
      const id = str(body.id, 40);
      if (!id) return bad("Which challenge?");
      await db.batch([
        db.prepare("DELETE FROM solves WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM attempts WHERE challenge_id = ?").bind(id),
        db.prepare("DELETE FROM challenges WHERE id = ?").bind(id),
      ]);
      return json({ ok: true });
    }

    if (route === "admin/reset" && method === "POST") {
      const deny = requireAdmin();
      if (deny) return deny;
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
