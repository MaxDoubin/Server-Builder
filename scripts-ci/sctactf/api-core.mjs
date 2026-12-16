// The CTF API, checked end to end against the real Pages Function: who may see what, the
// code throttle, session tokens, flags, renames, the freeze, admin levels, request hygiene.
// Run by scripts-ci/check-sctactf-api.mjs against scripts-ci/sctactf/harness.mjs.
// It expects a database with no teams in it, and it leaves a used one behind.
import { TEST_ADMIN_KEY } from "./harness.mjs";

export async function run(base) {
const ADMIN = TEST_ADMIN_KEY;
let pass = 0, fail = 0;
const failures = [];
const ok = (name, cond, extra = "") => { if (cond) pass++; else { fail++; failures.push(name + (extra ? "  " + (typeof extra === "string" ? extra : JSON.stringify(extra)) : "")); } };

async function call(method, route, { body, headers = {}, ip } = {}) {
  const h = { ...headers };
  if (body !== undefined) h["content-type"] = "application/json";
  if (ip) h["x-test-ip"] = ip;
  const r = await fetch(base + "/api/sctactf/" + route, { method, headers: h, body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body)) });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, headers: r.headers };
}
const admin = (route, body, ip) => call("POST", route, { body: body || {}, headers: { "x-admin-key": ADMIN }, ip });
const sql = async (q) => (await fetch(base + "/__sql", { method: "POST", body: q })).json();

// ---- nothing is public ----
let r = await call("GET", "state");
ok("state without a code is refused", r.status === 403, JSON.stringify(r));
ok("refusal carries no event data", r.d && !("teams" in r.d) && !("challenges" in r.d));
ok("nosniff on API replies", r.headers.get("x-content-type-options") === "nosniff");
ok("replies are never stored", /no-store/.test(r.headers.get("cache-control") || ""));
r = await call("GET", "admin/state");
ok("admin/state without a key is 401", r.status === 401);
r = await call("GET", "admin/state", { headers: { "x-admin-key": "nope" } });
ok("admin/state with a wrong key is 401", r.status === 401);
r = await call("POST", "join", { body: { code: "AAAA" } });
ok("old /join route is gone", r.status === 404);
r = await call("POST", "admin/check", { body: {}, headers: { "x-admin-key": ADMIN } });
ok("old /admin/check route is gone", r.status === 404);

// ---- admin code ----
r = await call("POST", "enter", { body: { code: ADMIN } });
ok("admin code enters as admin", r.status === 200 && r.d.kind === "admin", JSON.stringify(r.d));
r = await call("POST", "enter", { body: { code: ADMIN.toUpperCase() } });
ok("admin code is case sensitive", r.status === 403);
r = await call("POST", "enter", { body: { code: "  " + ADMIN + "  " } });
ok("admin code tolerates pasted whitespace", r.status === 200 && r.d.kind === "admin" && r.d.code === ADMIN);
const adminToken = r.d.token;
ok("admin gets a token too", /^[0-9a-z]+\.[0-9a-f]{32}$/.test(adminToken));

// ---- teams and dashboards ----
r = await admin("admin/team/add", { name: "Null  Pointers\u0007" });
ok("team added", r.d.ok && /^[ACDEFGHJKLMNPQRTUVWXY3479]{6}$/.test(r.d.team.code), JSON.stringify(r.d));
ok("name cleaned of control chars and runs of spaces", r.d.team.name === "Null Pointers", JSON.stringify(r.d.team.name));
const t1 = r.d.team;
r = await admin("admin/team/add", { name: "Segfault Squad" }); const t2 = r.d.team;
r = await admin("admin/dashboard/add", { name: "Front whiteboard" });
ok("dashboard added", r.d.ok && /^[A-Z0-9]{6}$/.test(r.d.dashboard.code));
const d1 = r.d.dashboard;
ok("codes are distinct", new Set([t1.code, t2.code, d1.code]).size === 3);

r = await call("POST", "enter", { body: { code: t1.code.toLowerCase() } });
ok("team code enters as team, any case", r.d.ok && r.d.kind === "team" && r.d.teamId === t1.id && r.d.teamName === "Null Pointers", JSON.stringify(r.d));
r = await call("POST", "enter", { body: { code: d1.code } });
ok("dashboard code enters as dashboard", r.d.ok && r.d.kind === "dashboard" && r.d.name === "Front whiteboard");
ok("dashboard entry leaks no id", !("id" in r.d) && !("teamId" in r.d));

// ---- state ----
r = await call("GET", "state", { headers: { "x-code": t1.code } });
ok("team reads state", r.status === 200 && r.d.me.kind === "team" && r.d.me.name === "Null Pointers");
ok("state has no codes", !JSON.stringify(r.d).includes(t2.code) && !JSON.stringify(r.d).includes(d1.code) && !JSON.stringify(r.d).includes(t1.code));
ok("state has no flag field", r.d.challenges.every((c) => !("flag" in c)));
ok("placeholder challenge is there", r.d.challenges.length === 1 && r.d.challenges[0].click === 1 && r.d.challenges[0].points === 1, JSON.stringify(r.d.challenges));
r = await call("GET", "state", { headers: { "x-code": d1.code } });
ok("dashboard reads state", r.status === 200 && r.d.me.kind === "dashboard");
r = await call("GET", "state", { headers: { "x-admin-key": ADMIN } });
ok("admin key alone does not open /state", r.status === 403);
r = await call("GET", "state", { headers: { "x-code": ADMIN } });
ok("admin code is not a state code", r.status === 403);
r = await call("GET", "admin/state", { headers: { "x-admin-key": t1.code } });
ok("team code is not an admin key", r.status === 401);
r = await call("GET", "admin/state", { headers: { "x-admin-key": d1.code } });
ok("dashboard code is not an admin key", r.status === 401);

// ---- one-click challenge ----
const warm = "warmup";
r = await call("POST", "submit", { body: { code: d1.code, challengeId: warm, flag: "" } });
ok("dashboard cannot submit", r.status === 403, JSON.stringify(r));
r = await call("POST", "submit", { body: { code: ADMIN, challengeId: warm, flag: "" } });
ok("admin code cannot submit as a team", r.status === 403);
r = await call("POST", "submit", { body: { code: t1.code, challengeId: warm, flag: "" } });
ok("one click scores one point", r.d.ok && r.d.points === 1, JSON.stringify(r.d));
ok("fresh state rides back with the solve", r.d.state.solves.length === 1 && r.d.state.solves[0].teamId === t1.id);
r = await call("POST", "submit", { body: { code: t1.code, challengeId: warm, flag: "" } });
ok("second click scores nothing", !r.d.ok && r.status === 400);
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } });
ok("still exactly one solve", r.d.solves.length === 1);

// ---- flag challenge ----
r = await admin("admin/challenge/add", { title: "Caesar", category: "Crypto", points: 50, flag: "flag{rot13}", description: "x" });
ok("flag challenge added", r.d.ok); const c1 = r.d.id;
r = await admin("admin/challenge/add", { title: "No flag", points: 5 });
ok("flag required unless one-click", !r.d.ok);
r = await admin("admin/challenge/add", { title: "Free", points: 2, click: true });
ok("one-click challenge needs no flag", r.d.ok); const c2 = r.d.id;
r = await admin("admin/challenge/add", { title: "Big", points: 99999999, flag: "f" });
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } });
ok("points are capped", r.d.challenges.find((c) => c.title === "Big").points === 10000);
r = await admin("admin/challenge/add", { title: "Neg", points: -50, flag: "f" });
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } });
ok("points cannot be negative", r.d.challenges.find((c) => c.title === "Neg").points === 0);
ok("admin sees flags and codes", r.d.challenges.find((c) => c.id === c1).flag === "flag{rot13}" && r.d.teams[0].code === t1.code && r.d.dashboards[0].code === d1.code);

r = await call("POST", "submit", { body: { code: t2.code, challengeId: c1, flag: "" } });
ok("empty flag refused on a flag challenge", !r.d.ok && r.status === 400);
r = await call("POST", "submit", { body: { code: t2.code, challengeId: c1, flag: "wrong" } });
ok("wrong flag", r.status === 200 && r.d.ok === false);
r = await call("POST", "submit", { body: { code: t2.code, challengeId: c1, flag: "FLAG{ROT13}" } });
ok("right flag, case ignored", r.d.ok && r.d.points === 50);
for (let i = 0; i < 5; i++) await call("POST", "submit", { body: { code: t1.code, challengeId: c1, flag: "bad" + i } });
r = await call("POST", "submit", { body: { code: t1.code, challengeId: c1, flag: "flag{rot13}" } });
ok("sixth guess in a minute is throttled, even if right", r.status === 429, JSON.stringify(r));

// ---- a parallel burst cannot outrun the wrong-flag limit ----
r = await admin("admin/challenge/add", { title: "Burst", points: 10, flag: "flag{burst}" }); const cb = r.d.id;
let burst = await Promise.all(Array.from({ length: 30 }, (_, i) => call("POST", "submit", { body: { code: t2.code, challengeId: cb, flag: "guess" + i } })));
ok("30 parallel wrong flags: exactly 5 are checked", burst.filter((x) => x.status === 200).length === 5 && burst.filter((x) => x.status === 429).length === 25, JSON.stringify(burst.map((x) => x.status)));
ok("and exactly 5 are logged", (await sql(`SELECT COUNT(*) AS n FROM attempts WHERE challenge_id = '${cb}'`))[0].n === 5);
r = await admin("admin/challenge/add", { title: "Burst2", points: 10, flag: "flag{b2}" }); const cb2 = r.d.id;
burst = await Promise.all(Array.from({ length: 12 }, () => call("POST", "submit", { body: { code: t2.code, challengeId: cb2, flag: "flag{b2}" } })));
ok("12 parallel right flags: scored once", burst.filter((x) => x.d && x.d.ok).length >= 1 && (await sql(`SELECT COUNT(*) AS n FROM solves WHERE challenge_id = '${cb2}'`))[0].n === 1);
ok("a right flag is not left in the wrong-guess log", (await sql(`SELECT COUNT(*) AS n FROM attempts WHERE challenge_id = '${cb2}' AND value = 'flag{b2}'`))[0].n === 0);

// ---- admin edits everything ----
r = await admin("admin/challenge/update", { id: c1, title: "Caesar Salad", points: 75, description: "new", category: "Classic" });
ok("challenge edited", r.d.ok);
r = await admin("admin/challenge/update", { id: c1, title: "  " });
ok("blank title refused", !r.d.ok);
r = await admin("admin/challenge/update", { id: c2, click: false });
ok("cannot turn off one-click without a flag", !r.d.ok);
r = await admin("admin/challenge/update", { id: c2, click: false, flag: "flag{x}" });
ok("can turn off one-click with a flag", r.d.ok);
r = await admin("admin/challenge/update", { id: "nope", title: "x" });
ok("unknown challenge is 404", r.status === 404);
r = await admin("admin/team/rename", { id: t2.id, name: "Renamed By Admin" });
ok("admin renames a team", r.d.ok && r.d.name === "Renamed By Admin");
r = await admin("admin/dashboard/rename", { id: d1.id, name: "Back wall" });
ok("admin renames a dashboard", r.d.ok);
r = await admin("admin/team/rename", { id: "nope", name: "x" });
ok("renaming a missing team is 404", r.status === 404);
r = await admin("admin/solve/add", { teamId: t1.id, challengeId: c1 });
ok("admin gives a solve", r.d.ok);
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } });
ok("given solve uses the challenge's current points", r.d.solves.find((s) => s.teamId === t1.id && s.chalId === c1).points === 75);
r = await admin("admin/solve/delete", { teamId: t1.id, challengeId: c1 });
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } });
ok("admin removes a solve", !r.d.solves.find((s) => s.teamId === t1.id && s.chalId === c1));
r = await admin("admin/solve/add", { teamId: "nope", challengeId: c1 });
ok("solve for a missing team is 404", r.status === 404);

// ---- assigning codes ----
r = await admin("admin/team/code", { id: t1.id, code: "falcon7" });
ok("admin assigns a custom code, stored upper case", r.d.ok && r.d.code === "FALCON7", JSON.stringify(r.d));
r = await call("GET", "state", { headers: { "x-code": t1.code } });
ok("old code stops working at once", r.status === 403);
r = await call("POST", "enter", { body: { code: "falcon7" } });
ok("new code works", r.d.ok && r.d.teamId === t1.id);
ok("entry hands back the canonical code and a token", r.d.code === "FALCON7" && /^[0-9a-z]+\.[0-9a-f]{32}$/.test(r.d.token), JSON.stringify(r.d));
t1.code = "FALCON7"; t1.token = r.d.token;
r = await admin("admin/dashboard/code", { id: d1.id, code: "FALCON7" });
ok("a dashboard cannot take a team's code", !r.d.ok);
r = await admin("admin/team/code", { id: t2.id, code: d1.code });
ok("a team cannot take a dashboard's code", !r.d.ok);
r = await admin("admin/team/code", { id: t2.id, code: "abc" });
ok("too-short custom code refused", !r.d.ok);
r = await admin("admin/team/code", { id: t2.id, code: "has space" });
ok("custom code with a space refused", !r.d.ok);
r = await admin("admin/team/code", { id: t2.id, code: "x'); DROP TABLE teams;--" });
ok("custom code with SQL refused", !r.d.ok);
r = await admin("admin/team/code", { id: t2.id });
ok("no code given rolls a fresh one", r.d.ok && /^[ACDEFGHJKLMNPQRTUVWXY3479]{6}$/.test(r.d.code) && r.d.code !== t2.code);
t2.code = r.d.code;
r = await admin("admin/dashboard/code", { id: "nope" });
ok("code for a missing dashboard is 404", r.status === 404);

// ---- teams rename themselves ----
r = await call("POST", "team/rename", { body: { code: t1.code, name: "  The   Falcons " } });
ok("team renames itself", r.d.ok && r.d.teamName === "The Falcons", JSON.stringify(r.d));
r = await call("POST", "team/rename", { body: { code: t1.code, name: "Again" } });
ok("rename has a cooldown", r.status === 429);
await sql("UPDATE teams SET renamed_at = 0");
r = await call("POST", "team/rename", { body: { code: t1.code, name: "renamed by ADMIN" } });
ok("cannot take another team's name, any case", !r.d.ok && r.status === 400, JSON.stringify(r));
r = await call("POST", "team/rename", { body: { code: d1.code, name: "Sneaky" } });
ok("dashboard cannot rename", r.status === 403);
r = await call("POST", "team/rename", { body: { code: t1.code, name: "x".repeat(500) } });
ok("long name is cut to 60", r.d.ok && r.d.teamName.length === 60);
await sql("UPDATE teams SET renamed_at = 0");
r = await admin("admin/config", { name: "South CTA CTF", open: true, renames: false });
r = await call("POST", "team/rename", { body: { code: t1.code, name: "Locked Out" } });
ok("organiser can lock names", r.status === 409);
r = await call("GET", "state", { headers: { "x-code": t1.code } });
ok("lock shows in config for the page", r.d.config.renames === 0);
await admin("admin/config", { name: "South CTA CTF", open: true, renames: true });

// ---- freeze ----
await admin("admin/config", { name: "South CTA CTF", open: true, freeze: true });
await admin("admin/solve/add", { teamId: t1.id, challengeId: c1 });
r = await call("GET", "state", { headers: { "x-code": d1.code } });
ok("frozen board hides later solves from dashboards", !r.d.solves.find((s) => s.teamId === t1.id && s.chalId === c1));
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } });
ok("admin still sees them", !!r.d.solves.find((s) => s.teamId === t1.id && s.chalId === c1));
// a team that scores while the board is frozen still sees its own solve
r = await admin("admin/challenge/add", { title: "Frozen click", points: 3, click: true }); const cf = r.d.id;
r = await call("POST", "submit", { body: { code: t2.code, challengeId: cf, flag: "" } });
ok("solve during a freeze is accepted", r.d.ok && r.d.points === 3);
ok("its reply hides it from the shared list but tells the team", !r.d.state.solves.find((s) => s.chalId === cf) && r.d.state.mine.some((s) => s.chalId === cf), JSON.stringify(r.d.state.mine));
r = await call("GET", "state", { headers: { "x-code": t2.code } });
ok("the scoring team is told its own solve on every poll", r.d.mine.some((s) => s.chalId === cf) && !r.d.solves.find((s) => s.chalId === cf));
r = await call("GET", "state", { headers: { "x-code": t1.code } });
ok("another team is not told about it", !r.d.mine.some((s) => s.chalId === cf) && !JSON.stringify(r.d).includes(t2.id + '","chalId":"' + cf));
r = await call("GET", "state", { headers: { "x-code": d1.code } });
ok("a dashboard gets no private list", !("mine" in r.d));
await admin("admin/config", { name: "South CTA CTF", open: false });
r = await call("POST", "submit", { body: { code: t2.code, challengeId: c2, flag: "flag{x}" } });
ok("closed event refuses flags", r.status === 400);
await admin("admin/config", { name: "South CTA CTF", open: true });
r = await call("GET", "state", { headers: { "x-code": t2.code } });
ok("with the board thawed the shared list has it all, and the private list agrees with it", r.d.solves.some((s) => s.chalId === cf) && Array.isArray(r.d.mine) && r.d.mine.every((m) => r.d.solves.some((s) => s.teamId === m.teamId && s.chalId === m.chalId && s.points === m.points)));
await admin("admin/config", { name: "South CTA CTF", open: true });

// ---- cache sits behind the code check ----
r = await call("GET", "state", { headers: { "x-code": d1.code } });   // warms the cache
r = await call("GET", "state", { headers: { "x-code": "ZZZZZZ" }, ip: "198.51.100.1" });
ok("warm cache is not served to a bad code", r.status === 403 && !("teams" in r.d));
r = await call("GET", "state", { ip: "198.51.100.1" });
ok("warm cache is not served to no code", r.status === 403);
// What a poll costs the database. A batch is one round trip, and one "query" against
// Cloudflare's per-request allowance, however many statements it carries.
const cost = async () => { const [q, t] = (await (await fetch(base + "/__queries")).text()).split(" ").map(Number); return { q, t }; };
let k0 = await cost();
for (let i = 0; i < 10; i++) await call("GET", "state", { headers: { "x-code": d1.code } });
let k1 = await cost();
ok("ten tokenless polls of an unchanged board: check the code, take a slot, hand it back; never a rebuild", k1.q - k0.q === 70 && k1.t - k0.t === 30, `statements=${k1.q - k0.q} trips=${k1.t - k0.t}`);
const d1tok = (await call("POST", "enter", { body: { code: d1.code } })).d.token;
k0 = await cost();
for (let i = 0; i < 10; i++) await call("GET", "state", { headers: { "x-code": d1.code, "x-token": d1tok } });
k1 = await cost();
ok("ten polls from a signed-in dashboard: one round trip each, five small lookups, no writes, no rebuild", k1.q - k0.q === 50 && k1.t - k0.t === 10, `statements=${k1.q - k0.q} trips=${k1.t - k0.t}`);
const t2tok = (await call("POST", "enter", { body: { code: t2.code } })).d.token;
await call("GET", "state", { headers: { "x-code": t2.code, "x-token": t2tok } });   // warms this team's own part
k0 = await cost();
for (let i = 0; i < 10; i++) await call("GET", "state", { headers: { "x-code": t2.code, "x-token": t2tok } });
k1 = await cost();
ok("ten polls from a signed-in team device: the same, its own part is cached too", k1.q - k0.q === 50 && k1.t - k0.t === 10, `statements=${k1.q - k0.q} trips=${k1.t - k0.t}`);
// and yet nothing is ever stale
await admin("admin/team/rename", { id: t2.id, name: "Renamed By Admin" });
r = await call("GET", "state", { headers: { "x-code": d1.code, "x-token": d1tok } });
ok("a change shows on the very next poll", r.d.teams.some((t) => t.name === "Renamed By Admin"));
k0 = await cost();
r = await call("GET", "state", { headers: { "x-code": d1.code, "x-token": d1tok } });
k1 = await cost();
ok("and the poll after that is cheap again", k1.t - k0.t === 1 && r.d.teams.some((t) => t.name === "Renamed By Admin"), `trips=${k1.t - k0.t}`);
await admin("admin/team/rename", { id: t2.id, name: "Segfault Squad" });
const n1 = (await call("GET", "state", { headers: { "x-code": d1.code, "x-token": d1tok } })).d.now;
await new Promise((res) => setTimeout(res, 30));
const n2 = (await call("GET", "state", { headers: { "x-code": d1.code, "x-token": d1tok } })).d.now;
ok("a reused board still carries the present time", n2 > n1 && Math.abs(n2 - Date.now()) < 2000, `${n1} ${n2}`);
k0 = await cost();
await call("GET", "state"); await call("POST", "enter", { body: { code: "" } }); await call("GET", "admin/state"); await call("POST", "submit", { body: { challengeId: c1, flag: "x" } });
k1 = await cost();
ok("a request with no code at all never reaches the database", k1.t - k0.t === 0, `trips=${k1.t - k0.t}`);
r = await call("GET", "__cache/board", { headers: { "x-code": d1.code, "x-token": d1tok } });
ok("the cache has no route of its own", r.status === 404 && !("teams" in (r.d || {})));

// ---- deletes ----
r = await admin("admin/dashboard/delete", { id: d1.id });
r = await call("GET", "state", { headers: { "x-code": d1.code }, ip: "198.51.100.2" });
ok("deleted dashboard code stops working", r.status === 403);
r = await admin("admin/team/delete", { id: t2.id });
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } });
ok("deleting a team removes its solves", !r.d.solves.find((s) => s.teamId === t2.id) && !r.d.teams.find((t) => t.id === t2.id));

// ---- request hygiene ----
r = await call("POST", "enter", { body: "x".repeat(20000), ip: "198.51.100.3" });
ok("oversized body is 413", r.status === 413);
r = await call("POST", "enter", { body: "not json", ip: "198.51.100.3" });
ok("garbage body is a clean refusal", r.status === 403);
r = await call("POST", "enter", { body: "[1,2]", ip: "198.51.100.3" });
ok("array body is a clean refusal", r.status === 403);
r = await call("POST", "enter", { body: { code: { $ne: null } }, ip: "198.51.100.3" });
ok("object as a code is a clean refusal", r.status === 403);
r = await call("POST", "enter", { body: { code: "' OR 1=1 --" }, ip: "198.51.100.3" });
ok("SQL in the code box is just a wrong code", r.status === 403);
r = await call("GET", "admin/reset", { headers: { "x-admin-key": ADMIN } });
ok("GET on a POST route does nothing", r.status === 404);
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } });
ok("tables survived", r.status === 200 && r.d.teams.length === 1);

// ---- a parallel burst cannot outrun the wrong-code limit ----
const ipB = "192.0.2.77";
burst = await Promise.all(Array.from({ length: 160 }, (_, i) => call("POST", "enter", { body: { code: "BURST" + i }, ip: ipB })));
ok("160 parallel wrong codes: exactly 100 are checked", burst.filter((x) => x.status === 403).length === 100 && burst.filter((x) => x.status === 429).length === 60, `403=${burst.filter((x) => x.status === 403).length} 429=${burst.filter((x) => x.status === 429).length}`);
const rowsBefore = (await sql("SELECT COUNT(*) AS n FROM entry_failures"))[0].n;
burst = await Promise.all(Array.from({ length: 40 }, () => call("POST", "enter", { body: { code: t1.code }, ip: "192.0.2.78" })));
const rowsAfter = (await sql("SELECT COUNT(*) AS n FROM entry_failures"))[0].n;
ok("40 parallel right codes all get in and leave nothing behind", burst.every((x) => x.status === 200) && rowsAfter === rowsBefore, `before=${rowsBefore} after=${rowsAfter}`);
ok("none of those right answers is recorded against that network", (await sql("SELECT COUNT(*) AS n FROM entry_failures")).length === 1 && !(await sql("SELECT ip FROM entry_failures GROUP BY ip HAVING COUNT(*) = 40")).length);
await sql("DELETE FROM entry_failures");

// ---- extra admin codes ----
r = await admin("admin/admin/add", { name: "Jacob" });
ok("owner adds an admin with a ten-character code", r.d.ok && /^[ACDEFGHJKLMNPQRTUVWXY3479]{10}$/.test(r.d.admin.code), JSON.stringify(r.d));
const adm = r.d.admin;
r = await admin("admin/admin/code", { id: adm.id, code: "short1" });
ok("an admin code must be at least 8 characters", !r.d.ok);
r = await admin("admin/admin/code", { id: adm.id, code: t1.code });
ok("an admin code cannot be a team's code", !r.d.ok);
r = await admin("admin/admin/code", { id: adm.id, code: "jacobiscool" });
ok("owner assigns a custom admin code", r.d.ok && r.d.code === "JACOBISCOOL", JSON.stringify(r.d));
r = await admin("admin/team/code", { id: t1.id, code: "JACOBISCOOL" });
ok("a team cannot take an admin's code", !r.d.ok);
r = await call("POST", "enter", { body: { code: "JacobIsCool" } });
ok("the extra code enters as admin, any case", r.d.ok && r.d.kind === "admin" && r.d.code === "JACOBISCOOL" && r.d.name === "Jacob" && /^[0-9a-z]+\.[0-9a-f]{32}$/.test(r.d.token), JSON.stringify(r.d));
const xa = { "x-admin-key": "JACOBISCOOL", "x-token": r.d.token };
r = await call("GET", "admin/state", { headers: xa });
ok("extra admin reads everything about the event", r.status === 200 && r.d.challenges.some((c) => "flag" in c) && r.d.teams[0].code);
ok("but is not shown the admin codes", r.d.level === "admin" && r.d.admins.length === 0 && !JSON.stringify(r.d).includes("JACOBISCOOL"));
r = await call("POST", "admin/team/add", { body: { name: "Made By Jacob" }, headers: xa });
ok("extra admin can run the event", r.d.ok); await call("POST", "admin/team/delete", { body: { id: r.d.team.id }, headers: xa });
r = await call("POST", "admin/admin/add", { body: { name: "Sneaky" }, headers: xa });
ok("extra admin cannot mint admins", r.status === 403);
r = await call("POST", "admin/admin/delete", { body: { id: adm.id }, headers: xa });
ok("extra admin cannot remove admins", r.status === 403);
r = await call("POST", "admin/admin/code", { body: { id: adm.id, code: "MYNEWCODE99" }, headers: xa });
ok("extra admin cannot change admin codes", r.status === 403);
r = await call("GET", "state", { headers: { "x-code": "JACOBISCOOL" } });
ok("an admin code is not a team or dashboard code", r.status === 403);
r = await call("POST", "submit", { body: { code: "JACOBISCOOL", challengeId: "warmup", flag: "" } });
ok("an admin code cannot submit", r.status === 403);
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } });
ok("owner sees the admin list", r.d.level === "owner" && r.d.admins.length === 1 && r.d.admins[0].code === "JACOBISCOOL");

// super admins: can manage ordinary admin codes, cannot touch supers, cannot make supers
r = await admin("admin/admin/add", { name: "Max", super: true });
ok("owner makes a super admin", r.d.ok && r.d.admin.super === 1, JSON.stringify(r.d));
const sup = r.d.admin;
r = await call("POST", "enter", { body: { code: sup.code } });
const xs = { "x-admin-key": sup.code, "x-token": r.d.token };
r = await call("GET", "admin/state", { headers: xs });
ok("super sees ordinary admin codes only", r.d.level === "super" && r.d.admins.length === 1 && r.d.admins[0].name === "Jacob" && !JSON.stringify(r.d.admins).includes(sup.code), JSON.stringify(r.d.admins));
r = await call("POST", "admin/admin/add", { body: { name: "Drake" }, headers: xs });
ok("super mints an ordinary admin", r.d.ok && r.d.admin.super === 0);
const drake = r.d.admin;
r = await call("POST", "admin/admin/add", { body: { name: "Evil Twin", super: true }, headers: xs });
ok("super cannot mint another super (it comes out ordinary)", r.d.ok && r.d.admin.super === 0);
await call("POST", "admin/admin/delete", { body: { id: r.d.admin.id }, headers: xs });
r = await call("POST", "admin/admin/code", { body: { id: sup.id, code: "TAKEOVER9999" }, headers: xa });
ok("ordinary admin cannot change a super's code", r.status === 403);
r = await call("POST", "admin/admin/delete", { body: { id: sup.id }, headers: xs });
ok("super cannot delete a super, itself included", r.status === 403);
r = await call("POST", "admin/admin/rename", { body: { id: sup.id, name: "Hacked" }, headers: xs });
ok("super cannot rename a super", r.status === 403);
r = await call("POST", "admin/admin/code", { body: { id: drake.id }, headers: xs });
ok("super rolls an ordinary admin's code", r.d.ok && r.d.code !== drake.code);
r = await call("POST", "admin/admin/delete", { body: { id: drake.id }, headers: xs });
ok("super removes an ordinary admin", r.d.ok);
r = await admin("admin/admin/delete", { id: sup.id });
ok("owner removes a super", r.d.ok);
r = await call("GET", "admin/state", { headers: xs });
ok("a removed super is locked out", r.status === 401);
r = await admin("admin/admin/delete", { id: adm.id });
r = await call("GET", "admin/state", { headers: xa });
ok("a removed admin is locked out at once", r.status === 401);
r = await call("POST", "enter", { body: { code: "JACOBISCOOL" }, ip: "192.0.2.91" });
ok("and the code no longer enters", r.status === 403);

// ---- only this origin, only JSON ----
const rawPost = (headers, bodyText) => fetch(base + "/api/sctactf/enter", { method: "POST", headers: { "x-test-ip": "192.0.2.90", ...headers }, body: bodyText }).then(async (x) => ({ status: x.status, d: await x.json() }));
const failsBefore = (await sql("SELECT COUNT(*) AS n FROM entry_failures"))[0].n;
r = await rawPost({ "content-type": "text/plain" }, JSON.stringify({ code: "WRONG1" }));
ok("a form-style POST (text/plain) is refused", r.status === 415, String(r.status));
r = await rawPost({}, JSON.stringify({ code: "WRONG1" }));
ok("a POST with no content type is refused", r.status === 415);
r = await rawPost({ "content-type": "application/json", origin: "https://evil.example" }, JSON.stringify({ code: t1.code }));
ok("a cross-site POST is refused even with a right code", r.status === 403 && !r.d.kind, JSON.stringify(r));
r = await fetch(base + "/api/sctactf/state", { headers: { "x-code": t1.code, origin: "https://evil.example" } });
ok("a cross-site GET is refused even with a right code", r.status === 403);
ok("none of those touched the wrong-code allowance", (await sql("SELECT COUNT(*) AS n FROM entry_failures"))[0].n === failsBefore);
r = await rawPost({ "content-type": "application/json; charset=utf-8", origin: base }, JSON.stringify({ code: t1.code }));
ok("a same-origin JSON POST works", r.status === 200 && r.d.kind === "team", JSON.stringify(r));
ok("no CORS headers are ever sent", !(await fetch(base + "/api/sctactf/enter", { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } })).headers.get("access-control-allow-origin"));

// ---- guessing is throttled per network, on every route ----
const ipA = "192.0.2.50";
let last = null;
for (let i = 0; i < 34; i++) last = await call("POST", "enter", { body: { code: "WRONG" + i }, ip: ipA });
ok("34 wrong codes: still just wrong", last.status === 403);
for (let i = 0; i < 33; i++) last = await call("GET", "state", { headers: { "x-code": "BAD" + i }, ip: ipA });
for (let i = 0; i < 33; i++) last = await call("GET", "admin/state", { headers: { "x-admin-key": "guess" + i }, ip: ipA });
ok("100th wrong code across three routes: still just wrong", last.status === 401, String(last.status));
r = await call("POST", "enter", { body: { code: "ONEMORE" }, ip: ipA });
ok("101st is throttled", r.status === 429, String(r.status));
r = await call("POST", "enter", { body: { code: t1.code }, ip: ipA });
ok("throttled network cannot test a RIGHT team code either", r.status === 429);
r = await call("POST", "enter", { body: { code: ADMIN }, ip: ipA });
ok("throttled network cannot test the right admin code either", r.status === 429);
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN }, ip: ipA });
ok("throttle covers admin routes", r.status === 429);
r = await call("POST", "submit", { body: { code: t1.code, challengeId: c2, flag: "x" }, ip: ipA });
ok("throttle covers submit", r.status === 429);
r = await call("POST", "enter", { body: { code: t1.code }, ip: "192.0.2.51" });
ok("another network is unaffected", r.status === 200);

// ---- devices that already got in keep working on a throttled network ----
r = await call("GET", "state", { headers: { "x-code": t1.code, "x-token": t1.token }, ip: ipA });
ok("signed-in team still polls on a throttled network", r.status === 200 && r.d.me.kind === "team", String(r.status));
r = await call("POST", "submit", { body: { code: t1.code, challengeId: c2, flag: "nope" }, headers: { "x-token": t1.token }, ip: ipA });
ok("signed-in team still submits on a throttled network", r.status === 200 && r.d.ok === false, String(r.status));
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN, "x-token": adminToken }, ip: ipA });
ok("signed-in admin still works on a throttled network", r.status === 200, String(r.status));
r = await call("GET", "state", { headers: { "x-code": t1.code, "x-token": "0".repeat(32) }, ip: ipA });
ok("a made-up token buys nothing", r.status === 429);
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN, "x-token": t1.token }, ip: ipA });
ok("a team's token does not vouch for the admin code", r.status === 429);
r = await call("GET", "state", { headers: { "x-code": "GUESS1", "x-token": t1.token }, ip: ipA });
ok("a token does not vouch for a different code", r.status === 429);
r = await call("GET", "admin/state", { headers: { "x-admin-key": t1.code, "x-token": t1.token }, ip: ipA });
ok("a team's code and token are still not admin", r.status === 401);
const nBefore = (await sql("SELECT COUNT(*) AS n FROM entry_failures"))[0].n;
await admin("admin/team/code", { id: t1.id }, "192.0.2.51");
r = await call("GET", "state", { headers: { "x-code": t1.code, "x-token": t1.token }, ip: ipA });
ok("a replaced code is refused even with its token", r.status === 403);
ok("and that refusal is not counted as a guess", (await sql("SELECT COUNT(*) AS n FROM entry_failures"))[0].n === nBefore);
ok("the signing secret never appears in admin state", !JSON.stringify((await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN } , ip: "192.0.2.51"})).d).includes((await sql("SELECT v FROM config WHERE k='secret'"))[0].v));
r = await call("GET", "admin/state", { headers: { "x-admin-key": ADMIN }, ip: "192.0.2.51" });
t1.code = r.d.teams.find((t) => t.id === t1.id).code;
const rows = await sql("SELECT ip, COUNT(*) AS n FROM entry_failures GROUP BY ip ORDER BY n DESC");
// (Per-admin limits, on master keys and codes typed in by hand, are kept under the admin's
// own key, "master:..." or "custom:...", never an address.)
ok("failures are stored as a hash, never the address", rows.every((x) => /^[0-9a-f]{24}$/.test(x.ip) || /^(master|custom):/.test(x.ip)) && !JSON.stringify(rows).includes("192.0.2"), JSON.stringify(rows.slice(0, 2)));
ok("right answers were never counted", rows[0].n === 100, JSON.stringify(rows[0]));
await sql("UPDATE entry_failures SET at = at - 11 * 60 * 1000");
r = await call("POST", "enter", { body: { code: "STILLWRONG" }, ip: ipA });
ok("throttle lifts after the window", r.status === 403);
const left = await sql("SELECT COUNT(*) AS n FROM entry_failures");
ok("old failure rows are pruned", left[0].n === 1, JSON.stringify(left));

// ---- input that is not text ----
// A field that should be a name or a code can arrive as an object or a list. Converting one
// to text can be made to throw, so it is read as empty and refused like any missing field.
const odd = [{ toString: "x" }, { valueOf: 1, toString: null }, [1, [2, [3]]], { a: { b: { c: 1 } } }, true, 12345, null];
let fiveHundreds = 0, total = 0;
for (const junk of odd) {
  for (const [route, body, headers] of [
    ["enter", { code: junk }, {}],
    ["team/rename", { code: junk, name: junk }, {}],
    ["team/rename", { code: t1.code, name: junk }, { "x-token": t1.token }],
    ["submit", { code: junk, challengeId: junk, flag: junk }, {}],
    ["submit", { code: t1.code, challengeId: junk, flag: junk }, { "x-token": t1.token }],
    ["hint", { code: t1.code, hintId: junk }, { "x-token": t1.token }],
    ["admin/team/add", { name: junk }, { "x-admin-key": ADMIN, "x-token": adminToken }],
    ["admin/team/rename", { id: junk, name: junk }, { "x-admin-key": ADMIN, "x-token": adminToken }],
    ["admin/team/code", { id: junk, code: junk }, { "x-admin-key": ADMIN, "x-token": adminToken }],
    ["admin/challenge/add", { title: junk, category: junk, points: junk, description: junk, flag: junk, links: junk, hints: junk, requires: junk, sort: junk, opensAt: junk }, { "x-admin-key": ADMIN, "x-token": adminToken }],
    ["admin/challenge/update", { id: junk, title: junk }, { "x-admin-key": ADMIN, "x-token": adminToken }],
    ["admin/note/add", { body: junk }, { "x-admin-key": ADMIN, "x-token": adminToken }],
    ["admin/file/add", { challengeId: junk, name: junk, data: junk }, { "x-admin-key": ADMIN, "x-token": adminToken }],
    ["admin/import", { challenges: [junk, { title: junk, flags: junk, hints: [junk], links: [junk] }] }, { "x-admin-key": ADMIN, "x-token": adminToken }],
    ["admin/solve/add", { teamId: junk, challengeId: junk }, { "x-admin-key": ADMIN, "x-token": adminToken }],
    ["admin/unlock/refund", { teamId: junk, hintId: junk }, { "x-admin-key": ADMIN, "x-token": adminToken }],
  ]) {
    const x = await call("POST", route, { body, headers, ip: "192.0.2.201" });
    total++;
    if (x.status >= 500 || !x.d) { fiveHundreds++; console.log("        not handled:", route, JSON.stringify(body).slice(0, 100), x.status); }
  }
}
ok(`objects, lists and numbers where text belongs are refused cleanly (${total} requests)`, fiveHundreds === 0, `${fiveHundreds} answered with a server error`);
r = await admin("admin/team/add", { name: 12345 });
ok("a number where a name belongs is taken as its digits", r.d.ok && r.d.team.name === "12345", JSON.stringify(r.d));
await admin("admin/team/delete", { id: r.d.team.id });
r = await admin("admin/team/add", { name: { toString: "x" } });
ok("an object where a name belongs is nothing", r.status === 400 && /name/.test(r.d.reason), JSON.stringify(r.d));

return { pass, fail, failures };
}
