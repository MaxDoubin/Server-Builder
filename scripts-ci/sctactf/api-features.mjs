// The CTF challenge features, checked end to end against the real Pages Function: accepted
// answers and patterns, hints and their cost, attachments, timed and locked challenges,
// limited guesses, first blood, decaying values, notes, export and import.
// Run by scripts-ci/check-sctactf-api.mjs against scripts-ci/sctactf/harness.mjs.
// It expects a completely EMPTY database: its first checks are that the Function builds
// every table by itself on the first request.
import { TEST_ADMIN_KEY } from "./harness.mjs";

export async function run(base) {
const ADMIN = TEST_ADMIN_KEY;
let pass = 0, fail = 0;
const failures = [];
const ok = (name, cond, extra = "") => { if (cond) pass++; else { fail++; failures.push(name + (extra ? "  " + (typeof extra === "string" ? extra : JSON.stringify(extra)) : "")); } };

async function call(method, route, { body, headers = {}, ip, rawRes } = {}) {
  const h = { ...headers };
  if (body !== undefined) h["content-type"] = "application/json";
  if (ip) h["x-test-ip"] = ip;
  const r = await fetch(base + "/api/sctactf/" + route, { method, headers: h, body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body)) });
  if (rawRes) return r;
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, d, headers: r.headers };
}
const admin = (route, body) => call("POST", route, { body: body || {}, headers: { "x-admin-key": ADMIN } });
const adminGet = (route) => call("GET", route, { headers: { "x-admin-key": ADMIN } });
const sql = async (q) => (await fetch(base + "/__sql", { method: "POST", body: q })).json();
const flush = () => fetch(base + "/__flush");
// No waiting and no cache flush: a change has to show on the very next poll.
const state = async (code) => (await call("GET", "state", { headers: { "x-code": code } })).d;
const submit = (code, challengeId, flag) => call("POST", "submit", { body: { code, challengeId, flag } });
const CONFIG = { name: "Test CTF", subtitle: "", open: true, renames: true, freeze: false, endsAt: 0 };
const addChal = async (c) => { const r = await admin("admin/challenge/add", c); if (!r.d || !r.d.ok) throw new Error("add failed: " + JSON.stringify(r.d)); return r.d.id; };
const b64 = (buf) => Buffer.from(buf).toString("base64");

// ================= the database builds itself =================
let r = await call("POST", "enter", { body: { code: ADMIN } });
ok("an empty database works on the first request", r.status === 200 && r.d.kind === "admin", r.d);
let t = await sql("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
ok("every table was created", t.map((x) => x.name).join(",") === "adjustments,admins,answer_log,answers,attempts,challenges,config,dashboards,entry_failures,files,guide_steps,guides,hint_unlocks,hints,notes,presence,solves,teams", t.map((x) => x.name).join(","));
t = await sql("SELECT v FROM config WHERE k = 'schema'");
ok("the schema version is recorded", t.length === 1 && Number(t[0].v) >= 5, t);
t = await sql("SELECT v FROM config WHERE k = 'event'");
ok("a default event row is seeded", t.length === 1 && JSON.parse(t[0].v).name === "The Final Cut");

// ================= people =================
const T = [];
for (const name of ["Alpha", "Bravo", "Charlie", "Delta", "Echo"]) T.push((await admin("admin/team/add", { name })).d.team);
const [A, B, C, D, E] = T;
const dash = (await admin("admin/dashboard/add", { name: "Wall" })).d.dashboard;
await admin("admin/config", CONFIG);

// ================= answers =================
const cMulti = await addChal({ title: "Two answers", category: "Flags", points: 10, flag: "flag{one}\n  flag{two}  \n\n" });
r = await adminGet("admin/state");
ok("answers are stored one per line, trimmed, blanks dropped", r.d.challenges.find((c) => c.id === cMulti).flag === "flag{one}\nflag{two}");
ok("first answer accepted", (await submit(A.code, cMulti, "flag{one}")).d.ok === true);
ok("second answer accepted", (await submit(B.code, cMulti, "FLAG{TWO}")).d.ok === true);
ok("both lines joined is not an answer", (await submit(C.code, cMulti, "flag{one}\nflag{two}")).d.ok === false);
ok("a near miss is refused", (await submit(C.code, cMulti, "flag{three}")).d.ok === false);

const cCase = await addChal({ title: "Exact case", category: "Flags", points: 10, flag: "CaSe", ignoreCase: false });
ok("case matters when asked to", (await submit(A.code, cCase, "case")).d.ok === false && (await submit(A.code, cCase, "CaSe")).d.ok === true);

const cRe = await addChal({ title: "Pattern", category: "Flags", points: 10, flag: "re: flag\\{[0-9]{3}-ok\\}", ignoreCase: false });
ok("a pattern accepts what it describes", (await submit(A.code, cRe, "flag{123-ok}")).d.ok === true);
ok("a pattern must match the whole answer", (await submit(B.code, cRe, "xxflag{123-ok}xx")).d.ok === false);
ok("a case-sensitive pattern stays case-sensitive", (await submit(B.code, cRe, "FLAG{123-ok}")).d.ok === false);
const cRe2 = await addChal({ title: "Loose pattern", category: "Flags", points: 10, flag: "re:paris|lutetia\nexact one" });
ok("a pattern follows ignoreCase", (await submit(A.code, cRe2, "PARIS")).d.ok === true);
ok("alternation cannot be widened by anchoring tricks", (await submit(B.code, cRe2, "parisxx")).d.ok === false);
ok("plain answers sit beside patterns", (await submit(B.code, cRe2, "Exact One")).d.ok === true);

r = await admin("admin/challenge/add", { title: "Bad 1", flag: "re:" });
ok("an empty pattern is refused", r.status === 400 && /re:/.test(r.d.reason), r.d);
r = await admin("admin/challenge/add", { title: "Bad 2", flag: "re:[abc" });
ok("an unclosed [ is refused, and says so", r.status === 400 && /never closed/.test(r.d.reason), r.d);
r = await admin("admin/challenge/add", { title: "Bad 3", flag: "re:(ab" });
ok("an unclosed ( is refused, and says so", r.status === 400 && /never closed/.test(r.d.reason), r.d);
r = await admin("admin/challenge/add", { title: "Bad 4", flag: "re:(?=a)b" });
ok("lookahead is refused, and says so", r.status === 400 && /Lookahead/.test(r.d.reason), r.d);
r = await admin("admin/challenge/add", { title: "Bad 5", flag: "re:(a)\\1" });
ok("a backreference is refused, and says so", r.status === 400 && /Backreferences/.test(r.d.reason), r.d);
r = await admin("admin/challenge/add", { title: "Bad 8", flag: "re:a**" });
ok("a doubled repeat is refused", r.status === 400, r.d);
r = await admin("admin/challenge/add", { title: "Bad 9", flag: "re:((((a{200}){200}){200}){200})" });
ok("a pattern that would need a huge machine is refused", r.status === 400 && /too large/.test(r.d.reason), r.d);
// Patterns that are slow to BUILD rather than to run: a repeat of a repeat of nothing.
for (const slow of ["((((a{0}){200}){200}){200}){200}", "(((((){200}){200}){200}){200}){200}", "((((a?){200}){200}){200}){200}", "(((a{0,200}){0,200}){0,200}){0,200}", "((((a|){150}){150}){150}){150}"]) {
  const t0 = Date.now();
  r = await admin("admin/challenge/add", { title: "Bad build", flag: "re:" + slow });
  const took = Date.now() - t0;
  ok(`the pattern ${slow} is refused at once instead of being built`, r.status === 400 && /too large/.test(r.d.reason) && took < 1500, { status: r.status, took, reason: r.d && r.d.reason });
}
r = await admin("admin/import", { challenges: [{ title: "Bad build by import", flags: ["re:((((a{0}){200}){200}){200}){200}"] }] });
ok("and the same through an import", r.status === 400 && /too large/.test(r.d.reason), r.d);
r = await admin("admin/challenge/add", { title: "Bad 10", flag: "fine answer\nre:ok[0-9]+\nre:(broken" });
ok("one bad pattern among good answers refuses the challenge", r.status === 400);
ok("none of the refused ones were stored", (await sql("SELECT COUNT(*) AS n FROM challenges WHERE title LIKE 'Bad %'"))[0].n === 0);

// Patterns that hang an ordinary regex engine. Here they are just patterns: each answers
// at once, whatever a student types into it.
const evil = [
  ["(a|aa)+", "a".repeat(199) + "!", "aaaa"],
  ["(a+)+b", "a".repeat(200), "aaab"],
  ["(a*)*c", "a".repeat(200), "aac"],
  ["(.*)*x", "y".repeat(200), "yyx"],
  ["(\\w+\\s?)+!", "word ".repeat(39) + "?", "two words!"],
  ["(.*.*.*.*.*.*.*.*)+!", "z".repeat(200), "zz!"],
];
const evilTeam = (await admin("admin/team/add", { name: "Pattern Prodders" })).d.team;
for (const [pattern, trap, good] of evil) {
  const id = await addChal({ title: "Evil " + pattern, category: "Flags", points: 1, flag: "re:" + pattern });
  const t0 = Date.now();
  const wrong = await submit(evilTeam.code, id, trap);
  const took = Date.now() - t0;
  const right = await submit(evilTeam.code, id, good);
  ok(`the pattern ${pattern} answers a 200-character trap at once, and still accepts a right answer`, wrong.d.ok === false && took < 1500 && right.d.ok === true, { took, wrong: wrong.d, right: right.d && right.d.ok });
  await admin("admin/challenge/delete", { id });
}
await admin("admin/team/delete", { id: evilTeam.id });
const cBrace = await addChal({ title: "Braces as typed", category: "Flags", points: 10, flag: "re:sctf{[0-9a-f]{4}}" });
ok("braces in a pattern need no escaping, and a repeat is still a repeat", (await submit(A.code, cBrace, "sctf{beef}")).d.ok === true && (await submit(B.code, cBrace, "sctf{beefy}")).d.ok === false && (await submit(B.code, cBrace, "sctf{bee}")).d.ok === false);

const cLen = await addChal({ title: "Wrapped", category: "Flags", points: 10, flag: "sctf{in_the_box}", lenient: true });
ok("lenient: the inside alone is accepted", (await submit(A.code, cLen, "in_the_box")).d.ok === true);
ok("lenient: the full form still works", (await submit(B.code, cLen, "sctf{in_the_box}")).d.ok === true);
ok("lenient: a different wrapper around the right inside is refused", (await submit(C.code, cLen, "other{in_the_box}")).d.ok === false);
const cLen2 = await addChal({ title: "Bare", category: "Flags", points: 10, flag: "plainanswer", lenient: true });
ok("lenient: a wrapper around a bare answer is accepted", (await submit(A.code, cLen2, "flag{plainanswer}")).d.ok === true);
const cStrict = await addChal({ title: "Strict", category: "Flags", points: 10, flag: "sctf{strict}" });
ok("not lenient: the inside alone is refused", (await submit(A.code, cStrict, "strict")).d.ok === false);

r = await admin("admin/challenge/add", { title: "No flag" });
ok("a challenge needs a flag unless it is one-click", r.status === 400);
r = await admin("admin/challenge/add", { title: "", flag: "x" });
ok("a challenge needs a title", r.status === 400);
r = await admin("admin/challenge/add", { title: "Bad 6", flag: Array.from({ length: 40 }, (_, i) => "answer-number-" + i + "-" + "z".repeat(40)).join("\n") });
ok("too many answers is refused, not silently cut", r.status === 400 && /too many answers/.test(r.d.reason), r.d);
r = await admin("admin/challenge/add", { title: "Bad 7", flag: "y".repeat(201) });
ok("an answer nobody could type is refused, not silently cut", r.status === 400 && /200 characters/.test(r.d.reason), r.d);
r = await admin("admin/challenge/add", { title: "Longest", flag: "y".repeat(200) });
ok("an answer of exactly the limit works", r.d.ok && (await submit(E.code, r.d.id, "y".repeat(200))).d.ok === true);
await admin("admin/challenge/delete", { id: r.d.id });
ok("still none of the refused ones were stored", (await sql("SELECT COUNT(*) AS n FROM challenges WHERE title LIKE 'Bad %'"))[0].n === 0);

// editing keeps what it is not told to change
await admin("admin/challenge/update", { id: cStrict, visible: false });
r = await adminGet("admin/state");
let row = r.d.challenges.find((c) => c.id === cStrict);
ok("an edit that sends one field keeps the rest", row.visible === 0 && row.title === "Strict" && row.flag === "sctf{strict}" && row.points === 10 && row.category === "Flags", row);
await admin("admin/challenge/update", { id: cStrict, visible: true, flag: "", title: "Strict 2" });
row = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cStrict);
ok("an edit with an empty flag keeps the stored flag", row.flag === "sctf{strict}" && row.title === "Strict 2");
r = await admin("admin/challenge/update", { id: cStrict, title: "   " });
ok("an edit cannot blank the title", r.status === 400);
r = await admin("admin/challenge/update", { id: "nope", title: "x" });
ok("editing a missing challenge is a 404", r.status === 404);

// ================= fields, links, and what a team can see =================
const cMeta = await addChal({
  title: "Meta", category: "Web", points: 50, flag: "sctf{meta-secret-answer}", difficulty: "Hard", author: "Ms. Rivera", sort: 3,
  description: "Line one\r\nLine two\u0000\u0007",
  links: [{ label: "The site", url: "https://example.com/a?b=1" }, { label: "bad", url: "javascript:alert(1)" }, { label: "plain http", url: "http://example.com" },
          { url: "https://no-label.example/path" }, { label: "data", url: "data:text/html,x" }, "nonsense", { label: "spacey", url: "https://a b.example" }],
});
let s = await state(A.code);
let m = s.challenges.find((c) => c.id === cMeta);
ok("difficulty, author and sort reach the team", m.difficulty === "Hard" && m.author === "Ms. Rivera" && m.sort === 3, m);
ok("description keeps its line breaks and loses control characters", m.description === "Line one\nLine two", JSON.stringify(m.description));
ok("only https links are kept", m.links.length === 2 && m.links.every((l) => /^https:\/\//.test(l.url)), m.links);
ok("a link without a label gets one", m.links[1].label === "no-label.example/path", m.links[1]);
const teamJson = JSON.stringify(s);
ok("no flag is anywhere in what a team is sent", !/meta-secret-answer|in_the_box|plainanswer|flag\{one\}|lutetia/.test(teamJson));
ok("no flag settings are sent either", !("flag" in m) && !("ignoreCase" in m) && !("lenient" in m) && !("visible" in m) && !("decay" in m) && !("minPoints" in m), Object.keys(m));
ok("no codes are anywhere in what a team is sent", !T.some((x) => x.id !== A.id && teamJson.includes(x.code)) && !teamJson.includes(dash.code));
const dj = JSON.stringify(await state(dash.code));
ok("a dashboard is sent no flags and no codes", !/meta-secret-answer|in_the_box/.test(dj) && !T.some((x) => dj.includes(x.code)));
ok("a dashboard gets no private parts", !("mine" in JSON.parse(dj)) && !("myHints" in JSON.parse(dj)) && !("myAttempts" in JSON.parse(dj)));

// ================= body limits per route =================
r = await call("POST", "enter", { body: { code: "x".repeat(20_000) } });
ok("ordinary routes still cap the body at 16 KB", r.status === 413);
r = await admin("admin/challenge/add", { title: "Big text", flag: "x", description: "d".repeat(50_000) });
ok("a challenge may carry a long description", r.status === 200);
row = (await adminGet("admin/state")).d.challenges.find((c) => c.id === r.d.id);
ok("which is cut at 8000 characters", row.description.length === 8000);
await admin("admin/challenge/delete", { id: r.d.id });
r = await admin("admin/challenge/add", { title: "Too big", flag: "x", description: "d".repeat(100_000) });
ok("but not an unbounded one", r.status === 413);
r = await admin("admin/team/add", { name: "x".repeat(20_000) });
ok("the larger limit does not leak to other admin routes", r.status === 413);

// ================= timed release =================
const soon = Date.now() + 3600_000;
const cTimed = await addChal({ title: "Later", category: "Timed", points: 30, flag: "sctf{later}", opensAt: soon, description: "secret until it opens" });
s = await state(A.code);
ok("a challenge that has not opened is not on the board", !s.challenges.some((c) => c.id === cTimed));
ok("its text is nowhere in the reply", !JSON.stringify(s).includes("secret until it opens"));
ok("the board says one more is coming, and when", s.upcoming.count === 1 && s.upcoming.nextAt === soon, s.upcoming);
r = await submit(A.code, cTimed, "sctf{later}");
ok("it cannot be solved early, even with the right flag and its id", r.status === 404 && r.d.ok === false, r.d);
ok("and no solve was recorded", (await sql(`SELECT COUNT(*) AS n FROM solves WHERE challenge_id = '${cTimed}'`))[0].n === 0);
await admin("admin/challenge/update", { id: cTimed, opensAt: Date.now() - 1000 });
s = await state(A.code);
ok("once its time passes it appears", s.challenges.some((c) => c.id === cTimed) && s.upcoming.count === 0);
ok("and can be solved", (await submit(A.code, cTimed, "sctf{later}")).d.ok === true);

// a challenge that opens by the clock appears with nothing written in between
const cClock = await addChal({ title: "By the clock", category: "Timed", points: 5, flag: "sctf{clock}", opensAt: Date.now() + 600 });
s = await state(B.code);
ok("a challenge due in a moment is not there yet", !s.challenges.some((c) => c.id === cClock) && s.upcoming.count === 1);
await new Promise((res) => setTimeout(res, 750));
s = await state(B.code);
ok("and is there once its time comes, though nothing was written", s.challenges.some((c) => c.id === cClock) && s.upcoming.count === 0);
await admin("admin/challenge/delete", { id: cClock });

// a challenge behind one that has not opened yet has not opened either
{
  const gateLater = await addChal({ title: "Opens at noon", category: "Timed", points: 5, flag: "sctf{noon}", opensAt: Date.now() + 3600_000 });
  const behindIt = await addChal({ title: "After noon", category: "Timed", points: 5, flag: "sctf{afternoon}", requires: gateLater, description: "after-noon text" });
  const deeper = await addChal({ title: "Evening", category: "Timed", points: 5, flag: "sctf{evening}", requires: behindIt });
  s = await state(B.code);
  ok("neither it nor what sits behind it is on the board", ![gateLater, behindIt, deeper].some((id) => s.challenges.some((c) => c.id === id)) && !/after-noon text/.test(JSON.stringify(s)));
  ok("all three count as still to come", s.upcoming.count === 3, s.upcoming);
  r = await submit(B.code, behindIt, "sctf{afternoon}");
  ok("and it cannot be solved by going around the one in front", r.status === 404 && (await sql(`SELECT COUNT(*) AS n FROM solves WHERE challenge_id = '${behindIt}'`))[0].n === 0, r.d);
  r = await submit(B.code, deeper, "sctf{evening}");
  ok("nor can the one behind that", r.status === 404);
  await admin("admin/challenge/update", { id: gateLater, opensAt: Date.now() - 1000 });
  s = await state(B.code);
  const m2 = s.challenges.find((c) => c.id === behindIt);
  ok("when the one in front opens, the rest appear, locked behind it in turn", s.challenges.some((c) => c.id === gateLater) && m2 && m2.requires === gateLater && m2.description === "" && s.challenges.find((c) => c.id === deeper).requires === behindIt && s.upcoming.count === 0, m2);
  ok("and the chain plays in order", (await submit(B.code, behindIt, "sctf{afternoon}")).status === 423 && (await submit(B.code, gateLater, "sctf{noon}")).d.ok && (await submit(B.code, behindIt, "sctf{afternoon}")).d.ok && (await submit(B.code, deeper, "sctf{evening}")).d.ok);
  for (const id of [deeper, behindIt, gateLater]) await admin("admin/challenge/delete", { id });
}

// event start
const startsAt = Date.now() + 3600_000;
await admin("admin/config", { ...CONFIG, startsAt });
s = await state(B.code);
ok("before the start no challenge is sent to anyone", s.challenges.length === 0 && s.config.startsAt === startsAt, s.challenges.length);
ok("teams are still listed before the start", s.teams.length === 5);
r = await submit(B.code, cTimed, "sctf{later}");
ok("nothing can be solved before the start", r.status === 400 && /not started/.test(r.d.reason), r.d);
r = await admin("admin/config", { name: "Test CTF", open: true, renames: true, freeze: false, endsAt: 0 });
ok("a settings save from an older page keeps the start time", r.d.config.startsAt === startsAt, r.d.config);
await admin("admin/config", { ...CONFIG, startsAt: 0 });
s = await state(B.code);
ok("clearing the start time opens the board", s.challenges.length > 0 && s.config.startsAt === 0);

// ================= locked behind another =================
const cGate = await addChal({ title: "Door", category: "Chain", points: 10, flag: "sctf{door}" });
const cBehind = await addChal({ title: "Room", category: "Chain", points: 20, flag: "sctf{room}", requires: cGate, description: "the room text nobody should read early",
  links: [{ label: "room link", url: "https://room.example/secret-path" }], hints: [{ body: "room hint body", cost: 0 }] });
s = await state(C.code);
m = s.challenges.find((c) => c.id === cBehind);
ok("a locked challenge shows its title and what it needs", m && m.title === "Room" && m.requires === cGate && !m.open, m);
ok("but none of its text, links or hints", m.description === "" && m.links.length === 0 && m.hints.length === 0 && m.files.length === 0, m);
ok("the locked text is nowhere in the reply", !/nobody should read early|secret-path|room hint body/.test(JSON.stringify(s)));
r = await submit(C.code, cBehind, "sctf{room}");
ok("the right flag for a locked challenge is refused, as locked and not as a bad code", r.status === 423 && /Door/.test(r.d.reason), r.d);
ok("and that try was not logged as a wrong guess", (await sql(`SELECT COUNT(*) AS n FROM attempts WHERE challenge_id = '${cBehind}'`))[0].n === 0);
const roomHint = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cBehind).hints[0].id;
r = await call("POST", "hint", { body: { code: C.code, hintId: roomHint } });
ok("a locked challenge's hint cannot be opened", r.status === 423, r.d);
ok("the dashboard never gets the locked text", !/nobody should read early/.test(JSON.stringify(await state(dash.code))));
r = await submit(C.code, cGate, "sctf{door}");
ok("solving the door", r.d.ok === true);
m = r.d.state.challenges.find((c) => c.id === cBehind);
ok("the reply to the solve already carries the room", m.open === 1 && /nobody should read early/.test(m.description) && m.links.length === 1 && m.hints.length === 1, m);
s = await state(D.code);
ok("another team still sees it locked", s.challenges.find((c) => c.id === cBehind).description === "");
ok("the unlocked team can solve it", (await submit(C.code, cBehind, "sctf{room}")).d.ok === true);

r = await admin("admin/challenge/update", { id: cGate, requires: cGate });
ok("a challenge cannot sit behind itself", r.status === 400 && /itself/.test(r.d.reason));
r = await admin("admin/challenge/update", { id: cGate, requires: cBehind });
ok("two challenges cannot lock each other", r.status === 400 && /lock each other/.test(r.d.reason), r.d);
const cThird = await addChal({ title: "Vault", category: "Chain", points: 30, flag: "sctf{vault}", requires: cBehind });
r = await admin("admin/challenge/update", { id: cGate, requires: cThird });
ok("nor can a longer chain loop back", r.status === 400 && /lock each other/.test(r.d.reason), r.d);
r = await admin("admin/challenge/add", { title: "Orphan", flag: "x", requires: "no-such-id" });
ok("sitting behind a missing challenge is refused", r.status === 400);
r = await admin("admin/challenge/update", { id: cThird, requires: "no-such-id" });
ok("on edit too", r.status === 400);
// hiding the door opens what is behind it
await admin("admin/challenge/update", { id: cGate, visible: false });
s = await state(D.code);
m = s.challenges.find((c) => c.id === cBehind);
ok("when the door is hidden, the room is simply open", m.requires === "" && /nobody should read early/.test(m.description), m);
ok("and can be solved without it", (await submit(D.code, cBehind, "sctf{room}")).d.ok === true);
await admin("admin/challenge/update", { id: cGate, visible: true });
// deleting the door frees what is behind it
await admin("admin/challenge/delete", { id: cGate });
row = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cBehind);
ok("deleting the door clears the lock on the room", row.requires === "");

// ================= limited guesses =================
const cCap = await addChal({ title: "Three tries", category: "Limits", points: 10, flag: "sctf{cap}", maxAttempts: 3 });
s = await state(A.code);
ok("the limit is shown to teams", s.challenges.find((c) => c.id === cCap).maxAttempts === 3 && s.myAttempts && (s.myAttempts[cCap] || 0) === 0, s.myAttempts);
r = await submit(A.code, cCap, "wrong1");
ok("a wrong guess says how many are left", r.d.ok === false && r.d.left === 2 && /2 guesses left/.test(r.d.reason), r.d);
r = await submit(A.code, cCap, "wrong2");
ok("singular when one is left", r.d.left === 1 && /1 guess left/.test(r.d.reason), r.d);
r = await submit(A.code, cCap, "wrong3");
ok("the last one says so", r.d.left === 0 && /last guess/.test(r.d.reason), r.d);
r = await submit(A.code, cCap, "sctf{cap}");
ok("after that even the right flag is refused", r.status === 429 && /No guesses left/.test(r.d.reason), r.d);
ok("and nothing was scored", (await sql(`SELECT COUNT(*) AS n FROM solves WHERE challenge_id = '${cCap}'`))[0].n === 0);
s = await state(A.code);
ok("the team's count of used guesses is in its state", s.myAttempts[cCap] === 3, s.myAttempts);
ok("another team's count is not", !("attempts" in s) && Object.keys(s.myAttempts).every((k) => typeof s.myAttempts[k] === "number"));
r = await submit(B.code, cCap, "sctf{cap}");
ok("a right first guess scores and uses none", r.d.ok === true && (await sql(`SELECT COUNT(*) AS n FROM attempts WHERE challenge_id = '${cCap}' AND team_id = '${B.id}'`))[0].n === 0);
// a burst of parallel wrong guesses cannot exceed the cap
const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => submit(C.code, cCap, "burst" + i)));
const checked = burst.filter((x) => x.status === 200 && x.d.ok === false).length;
ok("a parallel burst gets exactly the allowed number of guesses checked", checked === 3 && (await sql(`SELECT COUNT(*) AS n FROM attempts WHERE challenge_id = '${cCap}' AND team_id = '${C.id}'`))[0].n === 3, { checked });
r = await admin("admin/challenge/update", { id: cCap, maxAttempts: 0 });
ok("lifting the limit lets the team try again (the per-minute limit still applies)", [200, 429].includes((await submit(A.code, cCap, "sctf{cap}")).status));

// ================= what guessing costs the database =================
{
  const cost = async () => { const [q, t] = (await (await fetch(base + "/__queries")).text()).split(" ").map(Number); return { q, t }; };
  const tok = (await call("POST", "enter", { body: { code: E.code } })).d.token;
  const poll = () => call("GET", "state", { headers: { "x-code": E.code, "x-token": tok } });
  const cFree = await addChal({ title: "Guess away", category: "Limits", points: 1, flag: "sctf{free}" });
  await poll(); await poll();
  await submit(E.code, cFree, "nope");
  let k0 = await cost(); await poll(); let k1 = await cost();
  ok("a wrong guess where guesses are unlimited does not make anyone's board rebuild", k1.t - k0.t === 1, `trips=${k1.t - k0.t}`);
  await admin("admin/challenge/update", { id: cCap, maxAttempts: 9 });
  await poll();
  const before = (await poll()).d.myAttempts[cCap] || 0;
  await submit(E.code, cCap, "nope again");
  const after = (await poll()).d.myAttempts[cCap] || 0;
  ok("a wrong guess where guesses are limited shows in the count on the next poll", after === before + 1, `${before} -> ${after}`);
  await admin("admin/challenge/update", { id: cCap, maxAttempts: 0 });
  await admin("admin/challenge/delete", { id: cFree });
}

// ================= hints =================
// A hint's cost comes off what that challenge is worth to the team that opened it.
const cHint = await addChal({ title: "Hinted", category: "Hints", points: 100, flag: "sctf{hinted}",
  hints: [{ body: "First nudge: look at the header.", cost: 0 }, { body: "Second nudge: it is base64.", cost: 15 }, { body: "   ", cost: 5 }] });
let hinted = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cHint);
ok("blank hints are dropped, order kept", hinted.hints.length === 2 && /header/.test(hinted.hints[0].body) && hinted.hints[1].cost === 15, hinted.hints);
const [h1, h2] = hinted.hints.map((h) => h.id);
s = await state(A.code);
m = s.challenges.find((c) => c.id === cHint);
ok("a team sees that hints exist and what they cost, not what they say", m.hints.length === 2 && m.hints[1].cost === 15 && !("body" in m.hints[0]) && !/base64|header/.test(JSON.stringify(s)), m.hints);
r = await call("POST", "hint", { body: { code: A.code, hintId: h1 } });
ok("a free hint opens and costs nothing", r.d.ok && /header/.test(r.d.body) && r.d.cost === 0, r.d);
r = await call("POST", "hint", { body: { code: A.code, hintId: h2 } });
ok("a priced hint opens and says what it cost", r.d.ok && /base64/.test(r.d.body) && r.d.cost === 15, r.d);
ok("the reply's state already shows what the team has spent on that challenge", r.d.state.mySpent && r.d.state.mySpent[cHint] === 15, r.d.state.mySpent);
ok("and the hint text for this team", r.d.state.myHints[h2] && /base64/.test(r.d.state.myHints[h2]) && /header/.test(r.d.state.myHints[h1]));
r = await call("POST", "hint", { body: { code: A.code, hintId: h2 } });
ok("opening it again is free", r.d.ok && r.d.cost === 0 && r.d.state.mySpent[cHint] === 15);
s = await state(B.code);
ok("another team learns nothing of it: not the hint, not that it was opened", (!s.myHints || !s.myHints[h2]) && (!s.mySpent || !s.mySpent[cHint]) && !/base64/.test(JSON.stringify(s)) && !("penalties" in s));
const many = await Promise.all(Array.from({ length: 8 }, () => call("POST", "hint", { body: { code: B.code, hintId: h2 } })));
ok("opening one hint many times at once records it once", many.every((x) => x.d.ok) && (await sql(`SELECT COUNT(*) AS n FROM hint_unlocks WHERE team_id = '${B.id}' AND hint_id = '${h2}'`))[0].n === 1);
s = await state(B.code);
ok("and charges once", s.mySpent[cHint] === 15, s.mySpent);
r = await call("POST", "hint", { body: { code: dash.code, hintId: h1 } });
ok("a dashboard cannot open hints", r.status === 403);
r = await call("POST", "hint", { body: { code: C.code, hintId: "nope" } });
ok("an unknown hint is a 404", r.status === 404);
r = await call("POST", "hint", { body: { code: C.code } });
ok("a hint request needs a hint", r.status === 400);
// what the hint does to the score
r = await submit(C.code, cHint, "sctf{hinted}");
ok("a team that used no hints gets the full value", r.d.ok && r.d.points === 100, r.d.points);
r = await call("POST", "hint", { body: { code: C.code, hintId: h2 } });
ok("after solving, a hint is free to read and takes nothing back", r.d.ok && r.d.cost === 0 && r.d.state.mine.find((x) => x.chalId === cHint).points === 100, r.d.state && r.d.state.mine);
r = await submit(A.code, cHint, "sctf{hinted}");
ok("a team that paid for a hint gets the value less the hint", r.d.ok && r.d.points === 85, r.d.points);
s = await state(dash.code);
ok("the board shows each team's own value for the same challenge", s.solves.find((x) => x.chalId === cHint && x.teamId === A.id).points === 85 && s.solves.find((x) => x.chalId === cHint && x.teamId === C.id).points === 100);
ok("admin state agrees", (await adminGet("admin/state")).d.solves.find((x) => x.chalId === cHint && x.teamId === A.id).points === 85);
// a hint dearer than the challenge cannot take a team below zero for it
const cCheap = await addChal({ title: "Cheap", category: "Hints", points: 5, flag: "sctf{cheap}", hints: [{ body: "pricey", cost: 50 }] });
const hCheap = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cCheap).hints[0].id;
await call("POST", "hint", { body: { code: D.code, hintId: hCheap } });
r = await submit(D.code, cCheap, "sctf{cheap}");
ok("a hint that costs more than the challenge leaves it worth zero, never less", r.d.ok && r.d.points === 0, r.d.points);
// closed event
await admin("admin/config", { ...CONFIG, open: false });
r = await call("POST", "hint", { body: { code: E.code, hintId: h2 } });
ok("hints cannot be bought while submissions are closed", r.status === 400, r.d);
r = await call("POST", "hint", { body: { code: B.code, hintId: h2 } });
ok("but one already opened can be read again", r.d.ok === true);
await admin("admin/config", CONFIG);
// editing hints
await admin("admin/challenge/update", { id: cHint, hints: [{ id: h2, body: "Second nudge, reworded.", cost: 20 }, { body: "A brand new hint", cost: 1 }] });
hinted = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cHint);
ok("an edited hint keeps its id, a new one gets one, a dropped one is gone", hinted.hints.length === 2 && hinted.hints[0].id === h2 && hinted.hints[0].cost === 20 && hinted.hints[1].id !== h1, hinted.hints);
s = await state(A.code);
ok("a team keeps a hint it opened, with the new wording, at the price it paid", /reworded/.test(s.myHints[h2]) && s.mySpent[cHint] === 15 && s.mine.find((x) => x.chalId === cHint).points === 85, s.mySpent);
ok("the dropped hint is gone from the team's list", !(h1 in s.myHints));
await admin("admin/challenge/update", { id: cHint, title: "Hinted!" });
hinted = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cHint);
ok("an edit that does not mention hints leaves them alone", hinted.hints.length === 2);
r = await admin("admin/challenge/update", { id: cHint, hints: Array.from({ length: 7 }, (_, i) => ({ body: "h" + i })) });
ok("more than six hints is refused", r.status === 400);
r = await admin("admin/challenge/update", { id: cHint, hints: "nope" });
ok("hints must be a list", r.status === 400);
// refund
r = await admin("admin/unlock/refund", { teamId: A.id, hintId: h2 });
s = await state(A.code);
ok("a refund gives the points back and keeps the hint open", r.d.ok && !s.mySpent[cHint] && s.mine.find((x) => x.chalId === cHint).points === 100 && /reworded/.test(s.myHints[h2]), s.mine);
// removing a priced hint gives everyone back what it cost
r = await submit(B.code, cHint, "sctf{hinted}");
ok("a second team that paid scores less too", r.d.points === 85, r.d.points);
await admin("admin/challenge/update", { id: cHint, hints: [] });
s = await state(B.code);
ok("removing a hint gives back what it cost", s.mine.find((x) => x.chalId === cHint).points === 100 && (await sql("SELECT COUNT(*) AS n FROM hint_unlocks WHERE challenge_id = '" + cHint + "'"))[0].n === 0, s.mine);
ok("admin state lists who opened what", Array.isArray((await adminGet("admin/state")).d.unlocks));

// ================= first blood =================
await admin("admin/config", { ...CONFIG, firstBlood: 7 });
const cFb = await addChal({ title: "Race", category: "Blood", points: 40, flag: "sctf{race}" });
r = await submit(A.code, cFb, "sctf{race}");
ok("the first solver gets the bonus", r.d.ok && r.d.points === 47, r.d.points);
r = await submit(B.code, cFb, "sctf{race}");
ok("the second does not", r.d.ok && r.d.points === 40, r.d.points);
const cFb2 = await addChal({ title: "Photo finish", category: "Blood", points: 40, flag: "sctf{photo}" });
const race = await Promise.all([A, B, C, D, E].map((x) => submit(x.code, cFb2, "sctf{photo}")));
const bonuses = await sql(`SELECT bonus FROM solves WHERE challenge_id = '${cFb2}'`);
ok("five teams landing together: all score, exactly one gets the bonus", race.every((x) => x.d.ok) && bonuses.length === 5 && bonuses.filter((b) => b.bonus === 7).length === 1, bonuses);
s = await state(dash.code);
const marked = s.solves.filter((x) => x.chalId === cFb2 && x.bonus === 7);
ok("the board says which team that was, so no screen has to guess from the times", marked.length === 1 && marked[0].points === 47 && s.solves.filter((x) => x.chalId === cFb2 && !x.bonus).length === 4, s.solves.filter((x) => x.chalId === cFb2));
ok("and tells that team in its own list", (await state(T.find((t) => t.id === marked[0].teamId).code)).mine.find((x) => x.chalId === cFb2).bonus === 7);
r = await admin("admin/config", { name: "Test CTF", open: true, renames: true, freeze: false, endsAt: 0 });
ok("a settings save from an older page keeps the bonus", r.d.config.firstBlood === 7);
s = await state(dash.code);
ok("the shared list carries the bonus inside the points", s.solves.find((x) => x.chalId === cFb && x.teamId === A.id).points === 47);
await admin("admin/solve/add", { teamId: C.id, challengeId: cFb });
ok("a solve given by hand carries no bonus", (await sql(`SELECT bonus FROM solves WHERE challenge_id = '${cFb}' AND team_id = '${C.id}'`))[0].bonus === 0);
await admin("admin/config", { ...CONFIG, firstBlood: 0 });

// ================= decaying value =================
const cDyn = await addChal({ title: "Shrinking", category: "Dynamic", points: 100, minPoints: 20, decay: 4, flag: "sctf{dyn}" });
s = await state(A.code);
ok("a decaying challenge is marked and starts at full value", s.challenges.find((c) => c.id === cDyn).dynamic === 1 && s.challenges.find((c) => c.id === cDyn).points === 100);
r = await submit(A.code, cDyn, "sctf{dyn}");
ok("the first solver sees the full value", r.d.points === 100, r.d.points);
r = await submit(B.code, cDyn, "sctf{dyn}");
ok("the second solve lowers it for both", r.d.points === 92 && r.d.state.solves.filter((x) => x.chalId === cDyn).every((x) => x.points === 92), r.d.points);
await submit(C.code, cDyn, "sctf{dyn}");
r = await submit(D.code, cDyn, "sctf{dyn}");
ok("at the stated number of solves it is at the floor", r.d.points === 20 && r.d.state.solves.filter((x) => x.chalId === cDyn).every((x) => x.points === 20), r.d.points);
r = await submit(E.code, cDyn, "sctf{dyn}");
ok("and it never goes below the floor", r.d.points === 20);
s = await state(dash.code);
ok("the board shows the floor as the value now", s.challenges.find((c) => c.id === cDyn).points === 20);
await admin("admin/solve/delete", { teamId: E.id, challengeId: cDyn });
await admin("admin/solve/delete", { teamId: D.id, challengeId: cDyn });
await admin("admin/solve/delete", { teamId: C.id, challengeId: cDyn });
s = await state(dash.code);
ok("taking solves away raises it again for those who remain", s.solves.filter((x) => x.chalId === cDyn).every((x) => x.points === 92) && s.challenges.find((c) => c.id === cDyn).points === 65, s.solves.filter((x) => x.chalId === cDyn));
ok("admin state agrees with the board", (await adminGet("admin/state")).d.solves.filter((x) => x.chalId === cDyn).every((x) => x.points === 92));
await admin("admin/challenge/update", { id: cDyn, visible: false });
s = await state(dash.code);
ok("hiding a decaying challenge does not change what its solves are worth", s.solves.filter((x) => x.chalId === cDyn).every((x) => x.points === 92));
await admin("admin/challenge/update", { id: cDyn, visible: true });
r = await admin("admin/challenge/update", { id: cDyn, minPoints: 500 });
row = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cDyn);
ok("the floor cannot exceed the value", row.minPoints === 100, row.minPoints);

// freeze and decaying value together
const cDyn2 = await addChal({ title: "Frozen shrink", category: "Dynamic", points: 100, minPoints: 10, decay: 3, flag: "sctf{dyn2}" });
await submit(A.code, cDyn2, "sctf{dyn2}");
await new Promise((res) => setTimeout(res, 20));
await admin("admin/config", { ...CONFIG, freeze: true });
await new Promise((res) => setTimeout(res, 20));
r = await submit(B.code, cDyn2, "sctf{dyn2}");
ok("during a freeze a team still learns its own score", r.d.ok && r.d.state.mine.some((x) => x.chalId === cDyn2), r.d.state && r.d.state.mine);
ok("and it is the real value, with the second solve counted, not the frozen board's", r.d.points === 78 && r.d.state.mine.find((x) => x.chalId === cDyn2).points === 78, r.d.points);
ok("the team that solved before the freeze is told its real value too", (await state(A.code)).mine.find((x) => x.chalId === cDyn2).points === 78);
ok("which is what the organiser sees", (await adminGet("admin/state")).d.solves.filter((x) => x.chalId === cDyn2).every((x) => x.points === 78));
s = await state(dash.code);
ok("the frozen board does not move", s.solves.filter((x) => x.chalId === cDyn2).length === 1 && s.solves.find((x) => x.chalId === cDyn2).points === 100);
// frozen before anyone solved it: two teams solve, both are told what they really hold
{
  const cIce = await addChal({ title: "Solved on ice", category: "Dynamic", points: 100, minPoints: 20, decay: 3, flag: "sctf{ice}" });
  const r1 = await submit(C.code, cIce, "sctf{ice}");
  const r2 = await submit(D.code, cIce, "sctf{ice}");
  ok("the first to solve it under the freeze is told the full value, which is true at that moment", r1.d.points === 100, r1.d.points);
  ok("the second is told the lower value both now hold", r2.d.points === 80, r2.d.points);
  ok("and the first team's own list follows", (await state(C.code)).mine.find((x) => x.chalId === cIce).points === 80);
  ok("while the board everyone shares shows neither", !(await state(dash.code)).solves.some((x) => x.chalId === cIce));
  await admin("admin/challenge/delete", { id: cIce });
}
r = await call("POST", "hint", { body: { code: E.code, hintId: "nope" } });
await admin("admin/config", CONFIG);
s = await state(dash.code);
ok("thawing shows the real values", s.solves.filter((x) => x.chalId === cDyn2).length === 2 && s.solves.filter((x) => x.chalId === cDyn2).every((x) => x.points === 78), s.solves.filter((x) => x.chalId === cDyn2));

// ================= files =================
const cFile = await addChal({ title: "With a file", category: "Files", points: 10, flag: "sctf{file}" });
const bytes = new Uint8Array(3000); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + 3) % 256;
r = await admin("admin/file/add", { challengeId: cFile, name: "capture.pcap", data: b64(bytes) });
ok("a file can be attached", r.d.ok && r.d.file.size === 3000 && r.d.file.name === "capture.pcap", r.d);
const fileId = r.d.file.id;
s = await state(A.code);
m = s.challenges.find((c) => c.id === cFile);
ok("a team sees the file's name and size, not its content", m.files.length === 1 && m.files[0].id === fileId && m.files[0].size === 3000 && !("data" in m.files[0]), m.files);
r = await call("GET", "file/" + fileId, { headers: { "x-code": A.code } });
let got = r.d && r.d.data ? new Uint8Array(Buffer.from(r.d.data, "base64")) : new Uint8Array(0);
ok("a team downloads exactly the bytes that were uploaded", r.status === 200 && r.d.ok && r.d.name === "capture.pcap" && r.d.size === 3000 && got.length === 3000 && got.every((v, i) => v === bytes[i]));
ok("it travels as JSON a browser will neither run nor store", /^application\/json/.test(r.headers.get("content-type")) && r.headers.get("x-content-type-options") === "nosniff" && /no-store/.test(r.headers.get("cache-control") || ""), [...r.headers]);
r = await call("GET", "file/" + fileId);
ok("no code, no file", r.status === 403 && !("data" in r.d));
r = await call("GET", "file/" + fileId, { headers: { "x-code": dash.code } });
ok("a dashboard code cannot download", r.status === 403 && !("data" in r.d));
r = await call("GET", "file/" + fileId, { headers: { "x-admin-key": ADMIN } });
ok("an organiser can download", r.status === 200 && Buffer.from(r.d.data, "base64").length === 3000);
r = await call("GET", "file/" + fileId, { headers: { "x-admin-key": "wrong key" } });
ok("a wrong admin code cannot", r.status === 401);
r = await call("GET", "file/nope", { headers: { "x-code": A.code } });
ok("an unknown file is a 404", r.status === 404);
r = await admin("admin/file/add", { challengeId: cFile, name: "../../<script>alert(1)</script>\".html\r\nSet-Cookie: x=1", data: b64("hi") });
ok("an awkward name is accepted and made safe as it is stored", r.d.ok && /^[A-Za-z0-9_][A-Za-z0-9._ -]*$/.test(r.d.file.name) && !/[<>"\r\n\/\\]/.test(r.d.file.name), r.d);
const awkward = r.d.file.id;
r = await call("GET", "file/" + awkward, { headers: { "x-code": A.code } });
ok("and that is the name the download carries", r.status === 200 && /^[A-Za-z0-9_][A-Za-z0-9._ -]*$/.test(r.d.name) && Buffer.from(r.d.data, "base64").toString() === "hi" && !r.headers.get("set-cookie"), r.d && r.d.name);
await admin("admin/file/delete", { id: awkward });
r = await admin("admin/file/add", { challengeId: cFile, name: "bad.bin", data: "this is not base64!!" });
ok("data that is not base64 is refused", r.status === 400);
r = await admin("admin/file/add", { challengeId: cFile, name: "bad2.bin", data: 'QUJD","ok":false,"x":"QUJD' });
ok("data that tries to break out of the reply is refused", r.status === 400);
r = await admin("admin/file/add", { challengeId: cFile, name: "bad3.bin", data: "QU=DQUJD" });
ok("padding in the middle is refused", r.status === 400);
r = await admin("admin/file/add", { challengeId: cFile, name: "empty.bin", data: "" });
ok("an empty file is refused", r.status === 400);
r = await admin("admin/file/add", { challengeId: "nope", name: "x.bin", data: b64("x") });
ok("a file for a missing challenge is refused", r.status === 404);
r = await admin("admin/file/add", { challengeId: cFile, name: "big.bin", data: b64(new Uint8Array(1_000_001)) });
ok("a file over 1 MB is refused", r.status === 413, r.status);
r = await admin("admin/file/add", { challengeId: cFile, name: "max.bin", data: b64(new Uint8Array(1_000_000).fill(65)) });
ok("a file of exactly 1 MB is accepted", r.d && r.d.ok && r.d.file.size === 1_000_000, r.status);
const big = r.d.file.id;
r = await call("GET", "file/" + big, { headers: { "x-code": A.code } });
ok("and comes back whole", r.status === 200 && Buffer.from(r.d.data, "base64").length === 1_000_000);
await admin("admin/file/delete", { id: big });
r = await call("POST", "admin/file/add", { body: { challengeId: cFile, name: "x.bin", data: b64("x") }, headers: { "x-admin-key": A.code } });
ok("a team cannot attach files", r.status === 401);
for (let i = 0; i < 4; i++) await admin("admin/file/add", { challengeId: cFile, name: `f${i}.txt`, data: b64("file " + i) });
r = await admin("admin/file/add", { challengeId: cFile, name: "sixth.txt", data: b64("six") });
ok("a sixth file on one challenge is refused", r.status === 400 && (await sql(`SELECT COUNT(*) AS n FROM files WHERE challenge_id = '${cFile}'`))[0].n === 5, r.d);
ok("admin state lists files without their content", (await adminGet("admin/state")).d.challenges.find((c) => c.id === cFile).files.length === 5 && !JSON.stringify((await adminGet("admin/state")).d).includes(b64(bytes).slice(0, 80)));
ok("the board never carries file content either", !JSON.stringify(await state(A.code)).includes(b64(bytes).slice(0, 80)));
// a locked challenge's file
const cFileGate = await addChal({ title: "File door", category: "Files", points: 5, flag: "sctf{fd}" });
const cFileBehind = await addChal({ title: "File room", category: "Files", points: 5, flag: "sctf{fr}", requires: cFileGate });
r = await admin("admin/file/add", { challengeId: cFileBehind, name: "locked.txt", data: b64("locked content") });
const lockedFile = r.d.file.id;
r = await call("GET", "file/" + lockedFile, { headers: { "x-code": E.code } });
ok("a locked challenge's file cannot be downloaded", r.status === 423 && !("data" in r.d));
await submit(E.code, cFileGate, "sctf{fd}");
r = await call("GET", "file/" + lockedFile, { headers: { "x-code": E.code } });
ok("until the team unlocks it", r.status === 200 && Buffer.from(r.d.data, "base64").toString() === "locked content");
await admin("admin/challenge/update", { id: cFile, visible: false });
r = await call("GET", "file/" + fileId, { headers: { "x-code": A.code } });
ok("a hidden challenge's file cannot be downloaded by a team", r.status === 404 && !("data" in r.d));
await admin("admin/config", { ...CONFIG, startsAt: Date.now() + 3600_000 });
r = await call("GET", "file/" + lockedFile, { headers: { "x-code": E.code } });
ok("nor any file before the event starts", r.status === 400 && !("data" in r.d));
await admin("admin/config", { ...CONFIG, startsAt: 0 });
await admin("admin/challenge/delete", { id: cFile });
ok("deleting a challenge deletes its files", (await sql(`SELECT COUNT(*) AS n FROM files WHERE challenge_id = '${cFile}'`))[0].n === 0);

// ================= answers the organiser marks by hand =================
{
  await admin("admin/config", { ...CONFIG, firstBlood: 4 });
  const cEssay = await addChal({ title: "Explain it", category: "Written", points: 30, review: true, description: "Say in your own words how you found the flag in Caesar Salad." });
  r = await admin("admin/challenge/add", { title: "Both kinds", click: true, review: true });
  ok("a challenge cannot be one-click and marked by hand at once", r.status === 400, r.d);
  s = await state(A.code);
  m = s.challenges.find((c) => c.id === cEssay);
  ok("a marked-by-hand challenge says so on the board", m.review === 1 && m.click === 0, m);
  r = await submit(A.code, cEssay, "   ");
  ok("an empty answer is refused", r.status === 400 && /Write your answer/.test(r.d.reason), r.d);
  r = await submit(A.code, cEssay, "We counted the most common letter and guessed it was E.\r\nThen we shifted everything back by three.\u0007");
  ok("a written answer is taken and waits to be marked; nothing is scored yet", r.status === 202 && r.d.ok === false && r.d.pending === true && /waiting/.test(r.d.reason) && !r.d.state.mine.some((x) => x.chalId === cEssay) && (await sql(`SELECT COUNT(*) AS n FROM solves WHERE challenge_id = '${cEssay}'`))[0].n === 0, r.d);
  ok("the team sees what it sent, tidied, and that it is waiting", r.d.state.myAnswers[cEssay].status === "pending" && r.d.state.myAnswers[cEssay].body === "We counted the most common letter and guessed it was E.\nThen we shifted everything back by three.", r.d.state.myAnswers);
  r = await submit(A.code, cEssay, "A second try straight away");
  ok("another answer seconds later is asked to wait", r.status === 429, r.d);
  await sql(`UPDATE answers SET at = at - 60000 WHERE challenge_id = '${cEssay}'`);
  r = await submit(A.code, cEssay, "x".repeat(5000));
  ok("a new answer replaces the one that was waiting, cut to 2000 characters", r.d.pending && r.d.state.myAnswers[cEssay].body.length === 2000 && (await sql(`SELECT COUNT(*) AS n FROM answers WHERE challenge_id = '${cEssay}'`))[0].n === 1);
  ok("no other team, and no dashboard, is shown it", !("myAnswers" in (await state(dash.code))) && !(((await state(B.code)).myAnswers || {})[cEssay]) && !JSON.stringify(await state(B.code)).includes("xxxxxxxxxx"));
  const sentAt = async (teamId) => ((await adminGet("admin/state")).d.answers.find((x) => x.teamId === teamId && x.chalId === cEssay) || {}).at;
  let st = (await adminGet("admin/state")).d;
  ok("the organiser sees it waiting", st.answers.length === 1 && st.answers[0].status === "pending" && st.answers[0].teamId === A.id && st.answers[0].chalId === cEssay, st.answers);
  r = await call("POST", "admin/answer/decide", { body: { teamId: A.id, challengeId: cEssay, accept: true, at: await sentAt(A.id) }, headers: { "x-admin-key": A.code } });
  ok("a team cannot mark answers", r.status === 401);
  r = await admin("admin/answer/decide", { teamId: A.id, challengeId: cEssay, at: await sentAt(A.id) });
  ok("marking needs a decision", r.status === 400, r.d);
  r = await admin("admin/answer/decide", { teamId: A.id, challengeId: cEssay, accept: true });
  ok("a decision has to say which answer it is about", r.status === 400, r.d);
  // the organiser reads one answer; the team sends another before the decision arrives
  const readAt = await sentAt(A.id);
  await sql(`UPDATE answers SET at = at - 60000 WHERE challenge_id = '${cEssay}'`);
  await submit(A.code, cEssay, "A different answer, sent while the first was being read.");
  r = await admin("admin/answer/decide", { teamId: A.id, challengeId: cEssay, accept: true, at: readAt - 60000 });
  ok("a decision about an answer the team has since replaced is refused", r.status === 409 && /new answer/.test(r.d.reason), r.d);
  ok("and the new answer is still waiting, unmarked and unscored", (await adminGet("admin/state")).d.answers.find((x) => x.teamId === A.id).status === "pending" && (await sql(`SELECT COUNT(*) AS n FROM solves WHERE challenge_id = '${cEssay}'`))[0].n === 0);
  r = await admin("admin/answer/decide", { teamId: A.id, challengeId: cEssay, accept: false, at: readAt - 60000, comment: "stale" });
  ok("the same goes for turning it down", r.status === 409);
  r = await admin("admin/answer/decide", { teamId: A.id, challengeId: cEssay, accept: false, at: await sentAt(A.id), comment: "  Too short.   Tell us which letter you counted.\n " });
  ok("an answer can be turned down with a comment", r.d.ok && r.d.status === "rejected");
  s = await state(A.code);
  ok("the team sees that, and the comment, on its next poll", s.myAnswers[cEssay].status === "rejected" && s.myAnswers[cEssay].comment === "Too short. Tell us which letter you counted." && !s.mine.some((x) => x.chalId === cEssay), s.myAnswers);
  await sql(`UPDATE answers SET at = at - 60000 WHERE challenge_id = '${cEssay}'`);
  r = await submit(A.code, cEssay, "We counted E, the most common letter, and found it had become H.");
  ok("the team can write again after being turned down", r.d.pending && r.d.state.myAnswers[cEssay].status === "pending" && r.d.state.myAnswers[cEssay].comment === "");
  await submit(B.code, cEssay, "We tried every shift until one read as English.");
  r = await admin("admin/answer/decide", { teamId: A.id, challengeId: cEssay, accept: true, comment: "Good.", at: await sentAt(A.id) });
  ok("accepting an answer is the solve", r.d.ok && r.d.status === "accepted");
  s = await state(A.code);
  ok("it scores like any other solve, first blood included", s.mine.find((x) => x.chalId === cEssay).points === 34 && s.myAnswers[cEssay].status === "accepted" && s.solves.some((x) => x.teamId === A.id && x.chalId === cEssay && x.bonus === 4), s.mine);
  r = await submit(A.code, cEssay, "one more");
  ok("an accepted answer cannot be replaced", r.status === 400 && /already/.test(r.d.reason), r.d);
  r = await admin("admin/answer/decide", { teamId: B.id, challengeId: cEssay, accept: true, at: await sentAt(B.id) });
  s = await state(dash.code);
  ok("the second team accepted gets the points without the bonus", s.solves.find((x) => x.teamId === B.id && x.chalId === cEssay).points === 30);
  r = await admin("admin/answer/decide", { teamId: B.id, challengeId: cEssay, accept: false, comment: "On reflection, no.", at: await sentAt(B.id) });
  s = await state(B.code);
  ok("turning down an answer that was accepted takes the solve back", r.d.ok && !s.solves.some((x) => x.teamId === B.id && x.chalId === cEssay) && s.myAnswers[cEssay].status === "rejected");
  // two organisers marking the same answer at the same moment, one each way, many times over,
  // for two teams at once so the requests interleave as they would in a busy room
  {
    let bad = 0, pairs = 0;
    const round = async (team, n) => {
      await sql(`UPDATE answers SET at = at - 60000 WHERE challenge_id = '${cEssay}' AND team_id = '${team.id}'`);
      await submit(team.code, cEssay, "Answer number " + n);
      const at = await sentAt(team.id);
      const pair = [
        admin("admin/answer/decide", { teamId: team.id, challengeId: cEssay, accept: true, at }),
        admin("admin/answer/decide", { teamId: team.id, challengeId: cEssay, accept: false, at, comment: "no" }),
      ];
      const [x, y] = await Promise.all(n % 2 ? pair : pair.reverse());
      pairs++;
      const status = (await sql(`SELECT status FROM answers WHERE team_id = '${team.id}' AND challenge_id = '${cEssay}'`))[0].status;
      const solved = (await sql(`SELECT COUNT(*) AS n FROM solves WHERE team_id = '${team.id}' AND challenge_id = '${cEssay}'`))[0].n;
      if (!x.d.ok || !y.d.ok || (status === "accepted") !== (solved === 1)) bad++;
      await sql(`UPDATE answers SET status = 'rejected' WHERE team_id = '${team.id}' AND challenge_id = '${cEssay}'`);
      await sql(`DELETE FROM solves WHERE team_id = '${team.id}' AND challenge_id = '${cEssay}'`);
    };
    for (let n = 0; n < 120; n++) await Promise.all([round(D, n), round(E, n)]);
    ok(`${pairs} times over, an accept and a turn-down landing together always leave the answer and its points agreeing`, bad === 0, { bad });
  }
  // a solve from an accepted answer, taken back by hand from the solves list
  {
    await sql(`UPDATE answers SET at = at - 60000 WHERE challenge_id = '${cEssay}' AND team_id = '${E.id}'`);
    await submit(E.code, cEssay, "Answer to be accepted and then taken back");
    await admin("admin/answer/decide", { teamId: E.id, challengeId: cEssay, accept: true, at: await sentAt(E.id) });
    ok("accepted: the team has the solve", (await state(E.code)).mine.some((x) => x.chalId === cEssay));
    r = await admin("admin/solve/delete", { teamId: E.id, challengeId: cEssay });
    s = await state(E.code);
    ok("removing that solve by hand also takes the acceptance back, and says so", r.d.ok && !s.mine.some((x) => x.chalId === cEssay) && s.myAnswers[cEssay].status === "rejected" && /took this solve back/.test(s.myAnswers[cEssay].comment), s.myAnswers[cEssay]);
    await sql(`UPDATE answers SET at = at - 60000 WHERE challenge_id = '${cEssay}' AND team_id = '${E.id}'`);
    r = await submit(E.code, cEssay, "A new answer after the solve was taken back");
    ok("and the team's next answer really is taken and waits", r.status === 202 && r.d.state.myAnswers[cEssay].status === "pending" && /taken back/.test(r.d.state.myAnswers[cEssay].body), r.d);
    // an answer left accepted without its solve (as an older release could leave it) is replaceable too
    await sql(`UPDATE answers SET status = 'accepted', at = at - 60000 WHERE challenge_id = '${cEssay}' AND team_id = '${E.id}'`);
    r = await submit(E.code, cEssay, "Replacing an accepted answer that has no solve");
    ok("an accepted answer whose solve is gone does not swallow the next one", r.status === 202 && (await sql(`SELECT status, body FROM answers WHERE team_id = '${E.id}' AND challenge_id = '${cEssay}'`))[0].status === "pending");
    await sql(`UPDATE answers SET status = 'rejected' WHERE team_id = '${E.id}' AND challenge_id = '${cEssay}'`);
  }
  r = await admin("admin/answer/decide", { teamId: C.id, challengeId: cEssay, accept: true, at: 12345 });
  ok("there is nothing to mark where a team sent nothing", r.status === 404);
  const ex = (await adminGet("admin/export")).d.challenges.find((c) => c.title === "Explain it");
  ok("an export says the challenge is marked by hand", ex.review === true && ex.click === false);
  // a locked or closed challenge cannot be answered
  await admin("admin/config", { ...CONFIG, open: false });
  r = await submit(C.code, cEssay, "late answer");
  ok("answers are not taken while submissions are closed", r.status === 400);
  await admin("admin/config", CONFIG);
  await admin("admin/team/delete", { id: (await admin("admin/team/add", { name: "Gone" })).d.team.id });
  await admin("admin/challenge/delete", { id: cEssay });
  ok("deleting the challenge removes the answers written for it", (await sql(`SELECT COUNT(*) AS n FROM answers WHERE challenge_id = '${cEssay}'`))[0].n === 0);
  await admin("admin/config", { ...CONFIG, firstBlood: 0 });
}

// ================= points given or taken by hand =================
{
  r = await admin("admin/adjust/add", { teamId: A.id, points: 15, reason: "  Best write-up of the\n morning  " });
  ok("the organiser can give a team points with a reason", r.d.ok && r.d.points === 15 && r.d.id > 0, r.d);
  const adjId = r.d.id;
  r = await admin("admin/adjust/add", { teamId: B.id, points: -10, reason: "Shared a flag with another team" });
  ok("and take points away", r.d.ok && r.d.points === -10);
  s = await state(dash.code);
  ok("everyone sees both, with the reasons", s.adjustments.length === 2 && s.adjustments.find((x) => x.teamId === A.id).reason === "Best write-up of the morning" && s.adjustments.find((x) => x.teamId === B.id).points === -10, s.adjustments);
  r = await admin("admin/adjust/add", { teamId: A.id, points: 0, reason: "nothing" });
  ok("zero points is refused", r.status === 400);
  r = await admin("admin/adjust/add", { teamId: A.id, points: 5 });
  ok("a reason is required", r.status === 400 && /reason/.test(r.d.reason), r.d);
  r = await admin("admin/adjust/add", { teamId: "nope", points: 5, reason: "x" });
  ok("an unknown team is refused", r.status === 404);
  r = await admin("admin/adjust/add", { teamId: A.id, points: 9e9, reason: "too generous" });
  ok("an absurd amount is capped", r.d.ok && r.d.points === 10000);
  await admin("admin/adjust/delete", { id: r.d.id });
  r = await call("POST", "admin/adjust/add", { body: { teamId: A.id, points: 500, reason: "we deserve it" }, headers: { "x-admin-key": A.code } });
  ok("a team cannot adjust scores", r.status === 401);
  await admin("admin/config", { ...CONFIG, freeze: true });
  await new Promise((res) => setTimeout(res, 15));
  await admin("admin/adjust/add", { teamId: C.id, points: 7, reason: "After the freeze" });
  s = await state(dash.code);
  ok("an adjustment made while the board is frozen waits for the thaw", !s.adjustments.some((x) => x.teamId === C.id) && s.adjustments.length === 2);
  ok("the organiser sees it at once", (await adminGet("admin/state")).d.adjustments.some((x) => x.teamId === C.id));
  await admin("admin/config", CONFIG);
  ok("and so does everyone after the thaw", (await state(dash.code)).adjustments.some((x) => x.teamId === C.id));
  await admin("admin/adjust/delete", { id: adjId });
  ok("an adjustment can be taken back", !(await state(dash.code)).adjustments.some((x) => x.id === adjId));
  const tmp2 = (await admin("admin/team/add", { name: "Adjusted then gone" })).d.team;
  await admin("admin/adjust/add", { teamId: tmp2.id, points: 3, reason: "x" });
  await admin("admin/team/delete", { id: tmp2.id });
  ok("deleting a team removes its adjustments", (await sql(`SELECT COUNT(*) AS n FROM adjustments WHERE team_id = '${tmp2.id}'`))[0].n === 0);
  await sql("DELETE FROM adjustments");
}

// ================= notes =================
r = await admin("admin/note/add", { body: "  Lunch is at   noon.\u0007\n Bring your badge. " });
ok("a note is stored, tidied to one line", r.d.ok && r.d.id > 0);
s = await state(A.code);
ok("teams see it", s.notes.length === 1 && s.notes[0].body === "Lunch is at noon. Bring your badge." && s.notes[0].at > 0, s.notes);
ok("dashboards see it", (await state(dash.code)).notes.length === 1);
r = await admin("admin/note/add", { body: "" });
ok("an empty note is refused", r.status === 400);
r = await admin("admin/note/add", { body: "n".repeat(1000) });
ok("a long note is cut", r.d.ok && (await sql(`SELECT length(body) AS n FROM notes WHERE id = ${r.d.id}`))[0].n === 280);
for (let i = 0; i < 6; i++) await admin("admin/note/add", { body: "note " + i });
s = await state(A.code);
ok("only the newest five are sent to the room, newest first", s.notes.length === 5 && s.notes[0].body === "note 5", s.notes.map((n) => n.body));
r = await call("POST", "admin/note/add", { body: { body: "from a team" }, headers: { "x-admin-key": A.code } });
ok("a team cannot post notes", r.status === 401);
const firstNote = (await sql("SELECT id FROM notes ORDER BY id ASC LIMIT 1"))[0].id;
await admin("admin/note/delete", { id: firstNote });
ok("a note can be deleted", (await sql(`SELECT COUNT(*) AS n FROM notes WHERE id = ${firstNote}`))[0].n === 0);
ok("admin state lists notes", (await adminGet("admin/state")).d.notes.length >= 5);

// ================= export and import =================
r = await adminGet("admin/export");
const exported = r.d;
ok("export has the expected shape", exported.format === "sctactf-challenges" && exported.version === 1 && Array.isArray(exported.challenges) && exported.challenges.length > 5, Object.keys(exported));
const eRoom = exported.challenges.find((c) => c.title === "File room");
ok("a locked challenge names what it sits behind by title", eRoom.requires === "File door", eRoom);
ok("answers are a list", Array.isArray(exported.challenges.find((c) => c.title === "Two answers").flags) && exported.challenges.find((c) => c.title === "Two answers").flags.length === 2);
ok("export carries no codes and no team data, only the challenges and their own ids", !T.some((x) => JSON.stringify(exported).includes(x.code) || JSON.stringify(exported).includes(x.id)) && !JSON.stringify(exported).includes(dash.code) && exported.challenges.every((c) => typeof c.id === "string" && c.id));
ok("a locked challenge also names what it sits behind by id", eRoom.requiresId === exported.challenges.find((c) => c.title === "File door").id);
r = await call("GET", "admin/export", { headers: { "x-admin-key": A.code } });
ok("a team cannot export", r.status === 401);
r = await call("GET", "admin/export", { headers: { "x-code": A.code } });
ok("not with its own header either", r.status === 401);

// importing the same file again changes nothing and keeps solves
const solvesBefore = (await sql("SELECT COUNT(*) AS n FROM solves"))[0].n;
const chalsBefore = (await sql("SELECT id, title FROM challenges ORDER BY id"));
r = await admin("admin/import", exported);
ok("importing an export of itself updates in place", r.d.ok && r.d.added === 0 && r.d.updated === exported.challenges.length, r.d);
ok("ids are unchanged, so solves survive", JSON.stringify(await sql("SELECT id, title FROM challenges ORDER BY id")) === JSON.stringify(chalsBefore) && (await sql("SELECT COUNT(*) AS n FROM solves"))[0].n === solvesBefore);
row = (await adminGet("admin/state")).d.challenges.find((c) => c.title === "File room");
ok("the lock is re-linked by title", row.requires === (await sql("SELECT id FROM challenges WHERE title = 'File door'"))[0].id);
const again = (await adminGet("admin/export")).d;
ok("export, import, export gives the same file", JSON.stringify(again.challenges) === JSON.stringify(exported.challenges));

// a bad entry stops everything
const before = (await sql("SELECT COUNT(*) AS n FROM challenges"))[0].n;
r = await admin("admin/import", { challenges: [{ title: "Fine one", flags: ["a"] }, { title: "Broken one" }] });
ok("one bad entry refuses the whole file and names it", r.status === 400 && /Entry 2/.test(r.d.reason) && /Broken one/.test(r.d.reason), r.d);
ok("and nothing from that file was written", (await sql("SELECT COUNT(*) AS n FROM challenges"))[0].n === before);
r = await admin("admin/import", { challenges: [{ title: "Twin", flags: ["a"] }, { title: "twin", flags: ["b"] }] });
ok("the same title twice is refused", r.status === 400 && /twice/.test(r.d.reason));
r = await admin("admin/import", { challenges: [{ title: "Needs ghost", flags: ["a"], requires: "No such title" }] });
ok("a lock on a title that does not exist is refused", r.status === 400);
r = await admin("admin/import", { challenges: [{ title: "Self", flags: ["a"], requires: "Self" }] });
ok("a lock on itself is refused", r.status === 400);
r = await admin("admin/import", { challenges: [] });
ok("an empty file is refused", r.status === 400);
r = await admin("admin/import", { challenges: "nope" });
ok("a file of the wrong shape is refused", r.status === 400);
r = await admin("admin/import", { challenges: Array.from({ length: 501 }, (_, i) => ({ title: "c" + i, flags: ["x"] })) });
ok("more than 500 at once is refused", r.status === 400 && /500/.test(r.d.reason), r.d);
ok("still nothing written", (await sql("SELECT COUNT(*) AS n FROM challenges"))[0].n === before);
r = await call("POST", "admin/import", { body: { challenges: [{ title: "x", flags: ["x"] }] }, headers: { "x-admin-key": A.code } });
ok("a team cannot import", r.status === 401);

// re-importing an unchanged export must not quietly refund hints or forget who opened them
{
  const cKeep = await addChal({ title: "Keeps its hints", category: "Import", points: 100, flag: "sctf{keep}", hints: [{ body: "stays the same", cost: 25 }, { body: "will be reworded", cost: 5 }] });
  const hs = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cKeep).hints;
  await call("POST", "hint", { body: { code: E.code, hintId: hs[0].id } });
  await call("POST", "hint", { body: { code: E.code, hintId: hs[1].id } });
  r = await submit(E.code, cKeep, "sctf{keep}");
  ok("a team pays for two hints and solves", r.d.ok && r.d.points === 70, r.d.points);
  const file = (await adminGet("admin/export")).d;
  r = await admin("admin/import", file);
  let after = (await adminGet("admin/state")).d;
  ok("importing the unchanged export keeps every hint's id", JSON.stringify(after.challenges.find((c) => c.id === cKeep).hints.map((h) => h.id)) === JSON.stringify(hs.map((h) => h.id)), after.challenges.find((c) => c.id === cKeep).hints);
  ok("and what the team paid, and its score", after.solves.find((x) => x.chalId === cKeep && x.teamId === E.id).points === 70 && after.unlocks.filter((u) => u.chalId === cKeep).length === 2);
  ok("and the hints stay open to the team", Object.keys((await state(E.code)).myHints).filter((id) => hs.some((h) => h.id === id)).length === 2);
  const edited = JSON.parse(JSON.stringify(file));
  edited.challenges.find((c) => c.title === "Keeps its hints").hints[1].body = "reworded now";
  await admin("admin/import", edited);
  after = (await adminGet("admin/state")).d;
  const nowHints = after.challenges.find((c) => c.id === cKeep).hints;
  ok("a reworded hint in the file replaces only that hint", nowHints[0].id === hs[0].id && nowHints[1].id !== hs[1].id && nowHints[1].body === "reworded now", nowHints);
  ok("and only that hint's cost goes back to the team", after.solves.find((x) => x.chalId === cKeep && x.teamId === E.id).points === 75);
  await admin("admin/challenge/delete", { id: cKeep });
}
// chains that loop back on themselves
{
  const n0 = (await sql("SELECT COUNT(*) AS n FROM challenges"))[0].n;
  r = await admin("admin/import", { challenges: [{ title: "Loop A", flags: ["a"], requires: "Loop B" }, { title: "Loop B", flags: ["b"], requires: "Loop A" }] });
  ok("two challenges in a file that sit behind each other are refused", r.status === 400 && /lock each other/.test(r.d.reason), r.d);
  r = await admin("admin/import", { challenges: [{ title: "Loop A", flags: ["a"], requires: "Loop C" }, { title: "Loop B", flags: ["b"], requires: "Loop A" }, { title: "Loop C", flags: ["c"], requires: "Loop B" }] });
  ok("a longer loop in a file is refused", r.status === 400 && /lock each other/.test(r.d.reason), r.d);
  const base1 = await addChal({ title: "Chain start", flag: "x" });
  const base2 = await addChal({ title: "Chain end", flag: "x", requires: base1 });
  r = await admin("admin/import", { challenges: [{ title: "Chain start", flags: ["x"], requires: "Chain end" }] });
  ok("a file that closes a loop through a challenge already in the event is refused", r.status === 400 && /lock each other/.test(r.d.reason), r.d);
  ok("none of those files wrote anything", (await sql("SELECT COUNT(*) AS n FROM challenges"))[0].n === n0 + 2 && (await sql(`SELECT requires FROM challenges WHERE id = '${base1}'`))[0].requires === "");
  r = await admin("admin/import", { challenges: [{ title: "Chain middle", flags: ["m"], requires: "Chain start" }, { title: "Chain end", flags: ["x"], requires: "Chain middle" }] });
  ok("a file that makes an honest chain longer is accepted", r.d.ok === true && r.d.added === 1 && r.d.updated === 1, r.d);
  for (const t of ["Chain start", "Chain middle", "Chain end"]) await sql(`DELETE FROM challenges WHERE title = '${t}'`);
}

// a chain far longer than anyone would build, edited so that it would close on itself
{
  const n0 = (await sql("SELECT COUNT(*) AS n FROM challenges"))[0].n;
  const chain = Array.from({ length: 60 }, (_, i) => ({ title: "Link " + String(i).padStart(2, "0"), flags: ["x" + i], ...(i ? { requires: "Link " + String(i - 1).padStart(2, "0") } : {}) }));
  r = await admin("admin/import", { challenges: chain });
  ok("a chain of sixty imports", r.d.ok && r.d.added === 60, r.d);
  const first = (await sql("SELECT id FROM challenges WHERE title = 'Link 00'"))[0].id, last = (await sql("SELECT id FROM challenges WHERE title = 'Link 59'"))[0].id, mid = (await sql("SELECT id FROM challenges WHERE title = 'Link 30'"))[0].id;
  const cost0 = Number((await (await fetch(base + "/__queries")).text()).split(" ")[1]);
  r = await admin("admin/challenge/update", { id: first, requires: last });
  const cost1 = Number((await (await fetch(base + "/__queries")).text()).split(" ")[1]);
  ok("closing a sixty-long chain into a loop by editing one challenge is refused", r.status === 400 && /lock each other/.test(r.d.reason), r.d);
  ok("and finding that out took a handful of database calls, not one per link", cost1 - cost0 <= 6, `calls=${cost1 - cost0}`);
  ok("and nothing was changed", (await sql(`SELECT requires FROM challenges WHERE id = '${first}'`))[0].requires === "");
  r = await admin("admin/challenge/update", { id: mid, requires: first });
  ok("moving a link to sit behind an earlier one is still allowed", r.d.ok === true, r.d);
  const ex = (await adminGet("admin/export")).d;
  const pos = new Map(ex.challenges.map((c, i) => [c.title, i]));
  ok("an export lists every challenge after the one it sits behind", ex.challenges.every((c) => !c.requires || pos.get(c.requires) < pos.get(c.title)), ex.challenges.filter((c) => c.requires && !(pos.get(c.requires) < pos.get(c.title))).map((c) => c.title));
  await sql("DELETE FROM challenges WHERE title LIKE 'Link __'");
  ok("clean", (await sql("SELECT COUNT(*) AS n FROM challenges"))[0].n === n0);
}
// an event too large for one file: the export comes in parts, and the parts go back in
{
  const kept = await sql("SELECT id FROM challenges");
  const big = (i) => ({ title: "Tome " + String(i).padStart(3, "0"), category: "Library", points: 5, flags: ["sctf{tome" + i + "}"], description: ("Page " + i + ". " + "é\n".repeat(20) + "x".repeat(7900)).slice(0, 8000),
    hints: [{ body: "h".repeat(900), cost: 1 }], ...(i % 10 === 9 ? { requires: "Tome " + String(i - 1).padStart(3, "0") } : {}) });
  for (let from = 0; from < 300; from += 100) {
    r = await admin("admin/import", { challenges: Array.from({ length: 100 }, (_, k) => big(from + k)) });
    ok(`three hundred long challenges go in, a hundred at a time (${from})`, r.d.ok && r.d.added === 100, r.d);
  }
  const p1 = (await adminGet("admin/export")).d;
  ok("the export says it comes in parts", p1.parts > 1 && p1.part === 1 && p1.challenges.length > 0 && p1.challenges.length < 300 + kept.length, { parts: p1.parts, first: p1.challenges.length });
  const partsOut = [p1];
  for (let k = 2; k <= p1.parts; k++) partsOut.push((await adminGet("admin/export?part=" + k)).d);
  const total = partsOut.reduce((a2, p) => a2 + p.challenges.length, 0);
  ok("the parts together hold every challenge exactly once", total === 300 + kept.length && new Set(partsOut.flatMap((p) => p.challenges.map((c) => c.title))).size === total, { total });
  ok("no part is larger than an import accepts", partsOut.every((p) => Buffer.byteLength(JSON.stringify(p)) < 1_450_000), partsOut.map((p) => Buffer.byteLength(JSON.stringify(p))));
  ok("asking for a part that is not there gives the nearest one", (await adminGet("admin/export?part=999")).d.part === p1.parts && (await adminGet("admin/export?part=-3")).d.part === 1 && (await adminGet("admin/export?part=abc")).d.part === 1);
  // wipe the library and bring it back from the parts, in order
  await sql("DELETE FROM hints WHERE challenge_id IN (SELECT id FROM challenges WHERE title LIKE 'Tome ___')");
  await sql("DELETE FROM challenges WHERE title LIKE 'Tome ___'");
  let added = 0, refused = null;
  for (const p of partsOut) { r = await admin("admin/import", p); if (r.d.ok) added += r.d.added; else refused = r.d; }
  ok("every part imports as it was exported, in order, with nothing split or edited by hand", refused === null && added === 300, refused || { added });
  const again = [(await adminGet("admin/export")).d];
  for (let k = 2; k <= again[0].parts; k++) again.push((await adminGet("admin/export?part=" + k)).d);
  ok("and the event that comes back exports to the very same challenges", JSON.stringify(again.flatMap((p) => p.challenges)) === JSON.stringify(partsOut.flatMap((p) => p.challenges)));
  await sql("DELETE FROM hints WHERE challenge_id IN (SELECT id FROM challenges WHERE title LIKE 'Tome ___')");
  await sql("DELETE FROM challenges WHERE title LIKE 'Tome ___'");
}

// two challenges may share a title; an export has to bring both back as they were
{
  const twinA = await addChal({ title: "Repeat", category: "Twins", points: 10, flag: "sctf{first-twin}" });
  const twinB = await addChal({ title: "repeat", category: "Twins", points: 20, flag: "sctf{second-twin}", requires: twinA });
  const after = await addChal({ title: "After the twins", category: "Twins", points: 30, flag: "sctf{after}", requires: twinB });
  const file = (await adminGet("admin/export")).d;
  r = await admin("admin/import", file);
  ok("an export holding two challenges with the same title imports again", r.d.ok && r.d.added === 0 && r.d.updated === file.challenges.length, r.d);
  let rows = (await adminGet("admin/state")).d.challenges;
  ok("and both are still themselves", rows.find((c) => c.id === twinA).flag === "sctf{first-twin}" && rows.find((c) => c.id === twinB).flag === "sctf{second-twin}" && rows.find((c) => c.id === twinB).requires === twinA && rows.find((c) => c.id === after).requires === twinB);
  // edit the file the way a person would: retitle one twin, keep its id
  const edited = JSON.parse(JSON.stringify(file));
  edited.challenges.find((c) => c.id === twinB).title = "Repeat, part two";
  r = await admin("admin/import", edited);
  rows = (await adminGet("admin/state")).d.challenges;
  ok("a title edited in an exported file renames that challenge, it does not add one", r.d.ok && r.d.added === 0 && rows.find((c) => c.id === twinB).title === "Repeat, part two" && rows.filter((c) => /^repeat/i.test(c.title)).length === 2, r.d);
  await admin("admin/challenge/update", { id: twinB, title: "repeat" });
  // a hand-written file has no ids, so a title that two challenges share cannot be told apart
  r = await admin("admin/import", { challenges: [{ title: "Repeat", flags: ["x"] }] });
  ok("a file without ids that names a shared title is refused, with the reason", r.status === 400 && /more than one challenge/.test(r.d.reason), r.d);
  r = await admin("admin/import", { challenges: [{ title: "Needs a twin", flags: ["x"], requires: "Repeat" }] });
  ok("so is one that should sit behind a shared title", r.status === 400 && /more than one challenge has that title/.test(r.d.reason), r.d);
  r = await admin("admin/import", { challenges: [{ id: twinA, title: "Repeat", flags: ["a"] }, { id: twinA, title: "Repeat again", flags: ["b"] }] });
  ok("the same id twice in one file is refused", r.status === 400 && /twice/.test(r.d.reason), r.d);
  ok("none of the refused files changed anything", (await adminGet("admin/state")).d.challenges.find((c) => c.id === twinA).flag === "sctf{first-twin}");
  // the same file into an event that has none of these: the ids come along, the chain holds
  for (const id of [after, twinB, twinA]) await admin("admin/challenge/delete", { id });
  const only = { challenges: file.challenges.filter((c) => [twinA, twinB, after].includes(c.id)) };
  r = await admin("admin/import", only);
  rows = (await adminGet("admin/state")).d.challenges;
  ok("an exported set comes back into an event that no longer has it, twins and chain intact", r.d.ok && r.d.added === 3 && rows.find((c) => c.id === twinB).requires === twinA && rows.find((c) => c.id === after).requires === twinB && rows.find((c) => c.id === twinA).flag === "sctf{first-twin}", r.d);
  for (const id of [after, twinB, twinA]) await admin("admin/challenge/delete", { id });
}
// a large export restored into an empty event: a later part must not land on an earlier part's
// challenge just because the two share a title
{
  const before = await sql("SELECT id FROM challenges");
  r = await admin("admin/import", { challenges: Array.from({ length: 500 }, (_, i) => ({ title: i === 0 ? "Bookend" : "Shelf " + String(i).padStart(3, "0"), flags: ["first" + i] })) });
  const lastOne = await addChal({ title: "Bookend", flag: "the-other-bookend", category: "Zz last" });
  const parts = [(await adminGet("admin/export")).d];
  for (let k = 2; k <= parts[0].parts; k++) parts.push((await adminGet("admin/export?part=" + k)).d);
  const mineOnly = parts.map((p) => ({ challenges: p.challenges.filter((c) => c.title === "Bookend" || /^Shelf \d{3}$/.test(c.title)) }));
  const bookends = mineOnly.flatMap((p, k) => p.challenges.filter((c) => c.title === "Bookend").map(() => k));
  ok("the two same-titled challenges are in the export, in different parts", bookends.length === 2 && bookends[0] !== bookends[1], { parts: parts.length, bookends });
  await sql("DELETE FROM challenges WHERE title = 'Bookend' OR title LIKE 'Shelf ___'");
  let added = 0, updated = 0;
  for (const p of mineOnly) { if (!p.challenges.length) continue; r = await admin("admin/import", p); if (r.d.ok) { added += r.d.added; updated += r.d.updated; } else console.log("        part refused:", JSON.stringify(r.d)); }
  const back = await sql("SELECT flag FROM challenges WHERE title = 'Bookend' ORDER BY flag");
  ok("restored into an event that has none of them, both come back as themselves", added === 501 && updated === 0 && back.length === 2 && back[0].flag === "first0" && back[1].flag === "the-other-bookend", { added, updated, back });
  await sql("DELETE FROM challenges WHERE title = 'Bookend' OR title LIKE 'Shelf ___'");
  ok("clean", (await sql("SELECT COUNT(*) AS n FROM challenges"))[0].n === before.length);
}
// an old tab's one-line answer box must not fuse a list of answers into one
{
  const cList = await addChal({ title: "Listed answers", flag: "one\ntwo\nre:thr+ee" });
  r = await admin("admin/challenge/update", { id: cList, title: "Listed answers, retitled", flag: "onetwore:thr+ee" });
  row = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cList);
  ok("answers sent back run together by an old one-line box are left as they were", r.d.ok && row.flag === "one\ntwo\nre:thr+ee" && row.title === "Listed answers, retitled", row.flag);
  r = await admin("admin/challenge/update", { id: cList, flag: "just one now" });
  row = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cList);
  ok("a deliberate change to a single answer still goes through", row.flag === "just one now");
  await admin("admin/challenge/delete", { id: cList });
}

// more challenges than one import takes: the export splits by count as well as by size
{
  const keep = (await sql("SELECT COUNT(*) AS n FROM challenges"))[0].n;
  r = await admin("admin/import", { challenges: Array.from({ length: 500 }, (_, i) => ({ title: "Tiny " + String(i).padStart(3, "0"), flags: ["t" + i] })) });
  ok("five hundred short challenges import in one file", r.d.ok && r.d.added === 500, r.d);
  const p1 = (await adminGet("admin/export")).d;
  const all = [p1];
  for (let k = 2; k <= p1.parts; k++) all.push((await adminGet("admin/export?part=" + k)).d);
  ok("an event of more than five hundred exports in parts of at most five hundred", p1.parts >= 2 && all.every((p) => p.challenges.length <= 500) && all.reduce((n, p) => n + p.challenges.length, 0) === 500 + keep, all.map((p) => p.challenges.length));
  let fine = true;
  for (const part of all) { r = await admin("admin/import", part); if (!r.d.ok) { fine = false; console.log("        part refused:", JSON.stringify(r.d)); } }
  ok("and every part imports again as it is", fine);
  await sql("DELETE FROM challenges WHERE title LIKE 'Tiny ___'");
}

// a short file that only changes one thing must not undo what it does not mention
{
  const g1 = await addChal({ title: "Kept gate", flag: "sctf{kg}" });
  const g2 = await addChal({ title: "Kept behind", flag: "sctf{kb}", points: 10, requires: g1, hints: [{ body: "kept hint", cost: 3 }] });
  r = await admin("admin/import", { challenges: [{ title: "Kept behind", points: 25 }] });
  let row2 = (await adminGet("admin/state")).d.challenges.find((c) => c.id === g2);
  ok("a file that only gives new points changes only the points", r.d.ok && r.d.updated === 1 && row2.points === 25 && row2.requires === g1 && row2.flag === "sctf{kb}" && row2.hints.length === 1, row2);
  r = await admin("admin/import", { challenges: [{ title: "Kept behind", requires: "" }] });
  row2 = (await adminGet("admin/state")).d.challenges.find((c) => c.id === g2);
  ok("a file that says it sits behind nothing takes the lock off", r.d.ok && row2.requires === "" && row2.points === 25, row2);
  for (const id of [g2, g1]) await admin("admin/challenge/delete", { id });
}

// a fresh set: new challenges, a chain inside the file, hints, patterns
r = await admin("admin/import", { challenges: [
  { title: "Imported B", category: "Import", points: 20, flags: ["sctf{ib}"], requires: "Imported A", hints: [{ body: "imported hint", cost: 3 }], difficulty: "Easy" },
  { title: "Imported A", category: "Import", points: 10, flag: "sctf{ia}", links: [{ label: "x", url: "https://example.org" }, { label: "bad", url: "ftp://example.org" }] },
  { title: "Imported click", category: "Import", points: 1, click: true },
] });
ok("a new set is added, in any order", r.d.ok && r.d.added === 3 && r.d.updated === 0, r.d);
const imp = (await adminGet("admin/state")).d.challenges;
const iA = imp.find((c) => c.title === "Imported A"), iB = imp.find((c) => c.title === "Imported B");
ok("the chain inside the file is linked", iB.requires === iA.id && iB.hints.length === 1 && iB.hints[0].cost === 3 && iB.difficulty === "Easy" && iA.links.length === 1, iB);
ok("an imported challenge plays like any other", (await submit(A.code, iA.id, "sctf{ia}")).d.ok && (await submit(A.code, iB.id, "sctf{ib}")).d.ok);
ok("an imported one-click challenge works", (await submit(A.code, imp.find((c) => c.title === "Imported click").id, "")).d.ok);
// 200 challenges in one go
r = await admin("admin/import", { challenges: Array.from({ length: 200 }, (_, i) => ({ title: "Bulk " + i, category: "Bulk " + (i % 8), points: 10 + i, flags: ["sctf{bulk" + i + "}"], hints: [{ body: "hint for " + i, cost: 1 }] })) });
ok("two hundred challenges import in one request", r.d.ok && r.d.added === 200, r.d);
s = await state(A.code);
ok("and the board carries them all", s.challenges.filter((c) => c.title.startsWith("Bulk ")).length === 200);
ok("a state reply with 200 challenges stays a sensible size", JSON.stringify(s).length < 120_000, JSON.stringify(s).length);
ok("one of the bulk ones solves", (await submit(B.code, s.challenges.find((c) => c.title === "Bulk 137").id, "sctf{bulk137}")).d.ok);
// an export of a full event must fit back in
const full = (await adminGet("admin/export")).d;
r = await admin("admin/import", full);
ok("an export of more than 200 challenges imports again, in place", r.d.ok && r.d.added === 0 && r.d.updated === full.challenges.length && full.challenges.length > 200 && full.parts === 1, r.d);
for (const c of s.challenges.filter((c) => c.title.startsWith("Bulk "))) await sql(`DELETE FROM challenges WHERE id = '${c.id}'`);
await sql("DELETE FROM hints WHERE challenge_id NOT IN (SELECT id FROM challenges)");

// ================= clean-up rules =================
const cDel = await addChal({ title: "To delete", flag: "sctf{del}", hints: [{ body: "h", cost: 2 }] });
const delHint = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cDel).hints[0].id;
await call("POST", "hint", { body: { code: D.code, hintId: delHint } });
await submit(D.code, cDel, "wrong");
await admin("admin/file/add", { challengeId: cDel, name: "a.txt", data: b64("a") });
await admin("admin/challenge/delete", { id: cDel });
const leftover = await sql(`SELECT (SELECT COUNT(*) FROM hints WHERE challenge_id = '${cDel}') AS h, (SELECT COUNT(*) FROM hint_unlocks WHERE challenge_id = '${cDel}') AS u, (SELECT COUNT(*) FROM files WHERE challenge_id = '${cDel}') AS f, (SELECT COUNT(*) FROM attempts WHERE challenge_id = '${cDel}') AS a`);
ok("deleting a challenge removes its hints, unlocks, files and guesses", leftover[0].h + leftover[0].u + leftover[0].f + leftover[0].a === 0, leftover);

const cDel2 = await addChal({ title: "Team delete", flag: "sctf{td}", hints: [{ body: "h", cost: 4 }] });
const tmp = (await admin("admin/team/add", { name: "Temp" })).d.team;
await call("POST", "hint", { body: { code: tmp.code, hintId: (await adminGet("admin/state")).d.challenges.find((c) => c.id === cDel2).hints[0].id } });
await admin("admin/team/delete", { id: tmp.id });
ok("deleting a team removes its hint unlocks", (await sql(`SELECT COUNT(*) AS n FROM hint_unlocks WHERE team_id = '${tmp.id}'`))[0].n === 0);

await call("POST", "hint", { body: { code: E.code, hintId: (await adminGet("admin/state")).d.challenges.find((c) => c.id === cDel2).hints[0].id } });
await admin("admin/reset", { confirm: "RESET", master: ADMIN });
await admin("admin/start/now", { delay: 0 });   // a reset leaves the event on hold until START
const after = await sql("SELECT (SELECT COUNT(*) FROM solves) AS s, (SELECT COUNT(*) FROM attempts) AS a, (SELECT COUNT(*) FROM hint_unlocks) AS u, (SELECT COUNT(*) FROM challenges) AS c, (SELECT COUNT(*) FROM hints) AS h, (SELECT COUNT(*) FROM teams) AS t");
ok("a reset clears solves, guesses and hint unlocks, and keeps challenges, hints and teams", after[0].s === 0 && after[0].a === 0 && after[0].u === 0 && after[0].c > 5 && after[0].h > 0 && after[0].t === 5, after);

// ================= accuracy, who is online, the clock, the two-admin end =================
{
  const tA = (await admin("admin/team/add", { name: "Clock Team" })).d.team;
  const tB = (await admin("admin/team/add", { name: "Clock Team Two" })).d.team;
  const second = (await admin("admin/admin/add", { name: "Second" })).d.admin;
  const asSecond = (route, body) => call("POST", route, { body: body || {}, headers: { "x-admin-key": second.code } });
  const cfgNow = async () => (await adminGet("admin/state")).d.config;
  await admin("admin/config", { ...CONFIG, startsAt: 0 });

  // Accuracy: every wrong flag a team sends is counted, a right one is not.
  const cW = await addChal({ title: "Wrong counter", flag: "sctf{wc}" });
  await submit(tA.code, cW, "nope"); await submit(tA.code, cW, "nope again"); await submit(tA.code, cW, "sctf{wc}");
  let s = await state(tA.code);
  ok("a team is told how many wrong flags it has sent, for its accuracy", s.myWrong === 2, s.myWrong);
  ok("another team's wrong flags are not counted against it", (await state(tB.code)).myWrong === 0);
  ok("a dashboard is not sent a wrong count", !("myWrong" in (await state(dash.code))));

  // Who is online: one per browser per code, a wrong code records nothing, and it ages out.
  const poll = (device, code) => call("GET", "state", { headers: { "x-code": code, "x-device": device } });
  const online = async () => (await adminGet("admin/state")).d.online;
  const d1 = "aaaaaaaaaaaaaaaaaaaa01", d2 = "aaaaaaaaaaaaaaaaaaaa02", d3 = "bbbbbbbbbbbbbbbbbbbb01";
  await poll(d1, tA.code); await poll(d2, tA.code); await poll(d2, tA.code); await poll(d3, tB.code);
  await poll("not a device!", tB.code); await poll("cccccccccccccccccccc01", "NOTACODE9");
  let on = await online();
  ok("the admin page counts each browser on each team's code once", on.team[tA.id] === 2 && on.team[tB.id] === 1, on);
  ok("a code that matches nobody, or a malformed device name, records nothing",
    (await sql("SELECT COUNT(*) AS n FROM presence WHERE device LIKE 'c%' OR device LIKE 'not%'"))[0].n === 0);
  await poll(d1, dash.code);
  on = await online();
  ok("a browser that changes code is counted on its new one", on.team[tA.id] === 1 && on.dashboard[dash.id] === 1, on);
  const w0 = (await sql(`SELECT seen FROM presence WHERE device = '${d3}'`))[0].seen;
  await poll(d3, tB.code);
  ok("checking in again within half a minute writes nothing", (await sql(`SELECT seen FROM presence WHERE device = '${d3}'`))[0].seen === w0);
  await sql(`UPDATE presence SET seen = seen - 600000 WHERE device = '${d2}'`);
  ok("a browser that stopped checking in drops off", !(await online()).team[tA.id]);
  await admin("admin/team/code", { id: tB.id });
  ok("a new code for a team clears its count at once", !(await online()).team[tB.id]);
  const tBcode = (await adminGet("admin/state")).d.teams.find((x) => x.id === tB.id).code;

  // The clock.
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  r = await admin("admin/time", { op: "shift", minutes: -5 });
  ok("taking minutes away with no end time set is refused", r.status === 400, r.d);
  let t0 = Date.now();
  r = await admin("admin/time", { op: "shift", minutes: 10 });
  ok("adding minutes with no end time counts from now", r.d.ok && Math.abs(r.d.config.endsAt - (t0 + 600000)) < 5000, r.d);
  const e1 = r.d.config.endsAt;
  r = await admin("admin/time", { op: "shift", minutes: 5 });
  ok("adding minutes moves the end later", r.d.config.endsAt === e1 + 300000, r.d.config);
  r = await admin("admin/time", { op: "shift", minutes: -3 });
  ok("taking minutes away moves it earlier", r.d.config.endsAt === e1 + 120000, r.d.config);
  ok("every team sees the new end on its very next poll", (await state(tA.code)).config.endsAt === e1 + 120000);
  ok("moving the clock keeps the other settings", r.d.config.name === CONFIG.name && r.d.config.open === 1, r.d.config);
  t0 = Date.now();
  r = await admin("admin/time", { op: "shift", minutes: -999 });
  ok("taking away more than is left ends it now, never in the past", r.d.config.endsAt >= t0 && r.d.config.endsAt <= Date.now(), r.d.config);
  ok("once the time is up, flags are refused", (await submit(tBcode, cW, "sctf{wc}")).d.reason === "The event has ended.");
  r = await admin("admin/time", { op: "shift", minutes: 2 });
  ok("minutes added after time ran out count from now", r.d.config.endsAt > Date.now() + 100000, r.d.config);
  ok("a zero or absurd shift is refused", (await admin("admin/time", { op: "shift", minutes: 0 })).status === 400 && (await admin("admin/time", { op: "shift", minutes: 99999 })).status === 400);
  ok("no admin code, no clock", [401, 403].includes((await call("POST", "admin/time", { body: { op: "shift", minutes: 5 } })).status));
  ok("start now is refused once the event has started", (await admin("admin/time", { op: "start" })).status === 409);
  await admin("admin/config", { ...CONFIG, startsAt: Date.now() + 3600000, endsAt: 0 });
  ok("while it has not started, a team is sent no challenges", (await state(tA.code)).challenges.length === 0);
  r = await admin("admin/time", { op: "start" });
  ok("start now opens the event at once", r.d.ok && r.d.config.startsAt <= Date.now() && (await state(tA.code)).challenges.length > 0, r.d);

  // The end of the event: two different admins, END typed both times.
  await admin("admin/config", { ...CONFIG, startsAt: 0, freeze: true, endsAt: 0 });
  await submit(tBcode, cW, "sctf{wc}");   // after the freeze: the shared board does not show it yet
  ok("a solve after the freeze is off the shared board", !(await state(tA.code)).solves.some((x) => x.teamId === tB.id));
  ok("there is nothing to confirm before anyone asks", (await asSecond("admin/end/confirm", { confirm: "END" })).status === 409);
  ok("asking without typing END is refused", (await admin("admin/end/request", { confirm: "yes" })).status === 400);
  r = await admin("admin/end/request", { confirm: "end" });
  ok("an admin can ask to end it", r.d.ok && r.d.endReq.mine === true, r.d);
  ok("a team is told nothing about a pending end", !/endask|endReq/.test(JSON.stringify(await state(tA.code))) && !(await state(tA.code)).config.ended);
  const seen2 = (await call("GET", "admin/state", { headers: { "x-admin-key": second.code } })).d.endReq;
  ok("a second admin sees who asked", seen2 && seen2.mine === false && seen2.name === "Owner", seen2);
  ok("the admin who asked cannot confirm it", (await admin("admin/end/confirm", { confirm: "END" })).status === 403);
  ok("a second admin cannot ask on top of a pending ask", (await asSecond("admin/end/request", { confirm: "END" })).status === 409);
  ok("confirming without typing END is refused", (await asSecond("admin/end/confirm", { confirm: "" })).status === 400);
  await sql("UPDATE config SET v = json_set(v, '$.exp', 1) WHERE k = 'endask'");
  ok("an ask that ran out cannot be confirmed", (await asSecond("admin/end/confirm", { confirm: "END" })).status === 409);
  await admin("admin/end/request", { confirm: "END" });
  await asSecond("admin/end/cancel");
  ok("any admin can cancel an ask", (await adminGet("admin/state")).d.endReq === null);
  await admin("admin/end/request", { confirm: "END" });
  r = await asSecond("admin/end/confirm", { confirm: "END" });
  ok("a different admin confirms, and it ends", r.d.ok && r.d.config.ended === 1 && r.d.config.open === 0 && r.d.config.freeze === 0, r.d);
  ok("it records both admins", JSON.stringify(r.d.config.endedBy) === JSON.stringify(["Owner", "Second"]), r.d.config.endedBy);
  s = await state(tA.code);
  ok("every team is told it ended, on its very next poll", s.config.ended === 1);
  ok("ending lifts the freeze, so the final standings are the true ones", s.solves.some((x) => x.teamId === tB.id && x.chalId === cW));
  ok("after the end, flags are refused", (await submit(tA.code, cW, "sctf{wc}")).d.reason === "The event has ended.");
  await admin("admin/config", { ...CONFIG, open: true });
  ok("saving the event settings does not undo the end", (await cfgNow()).ended === 1 && (await submit(tA.code, cW, "x")).d.reason === "The event has ended.");
  ok("it cannot be ended twice", (await admin("admin/end/request", { confirm: "END" })).status === 409);
  ok("undo needs REOPEN typed", (await asSecond("admin/end/undo", { confirm: "END" })).status === 400);
  r = await asSecond("admin/end/undo", { confirm: "reopen" });
  ok("undo reopens it the way it was before the end", r.d.ok && !r.d.config.ended && r.d.config.freeze === 1 && r.d.config.open === 1, r.d);
  ok("after undo, teams are back to playing", !(await state(tA.code)).config.ended);

  // The master key: a super admin can end it alone, and only a super admin with it can reset.
  const boss = (await admin("admin/admin/add", { name: "Boss", super: true })).d.admin;
  const asBoss = (route, body) => call("POST", route, { body: body || {}, headers: { "x-admin-key": boss.code } });
  const guesser = (await admin("admin/admin/add", { name: "Guesser", super: true })).d.admin;
  const asGuesser = (route, body) => call("POST", route, { body: body || {}, headers: { "x-admin-key": guesser.code } });
  await admin("admin/note/add", { body: "a note to be wiped" });
  ok("an ordinary admin cannot end it alone, even with the key", (await asSecond("admin/end/force", { confirm: "END", master: ADMIN })).status === 403);
  ok("a super admin needs END typed", (await asBoss("admin/end/force", { confirm: "", master: ADMIN })).status === 400);
  r = await asBoss("admin/end/force", { confirm: "END", master: "not the key" });
  ok("a wrong master key is refused", r.status === 403 && /not the master key/.test(r.d.reason), r.d);
  ok("a refused try changes nothing", !(await cfgNow()).ended);
  r = await asBoss("admin/end/force", { confirm: "END", master: ADMIN });
  ok("a super admin with the master key ends it alone", r.d.ok && r.d.config.ended === 1 && r.d.config.open === 0, r.d);
  ok("it says who ended it, and how", JSON.stringify(r.d.config.endedBy) === JSON.stringify(["Boss (master key)"]), r.d.config.endedBy);
  ok("every team sees the end", (await state(tA.code)).config.ended === 1);
  for (let i = 0; i < 5; i++) await asGuesser("admin/reset", { confirm: "RESET", master: "guess" + i });
  r = await asGuesser("admin/reset", { confirm: "RESET", master: ADMIN });
  ok("after five wrong master keys even the right one waits", r.status === 429, r.status);
  // A burst cannot outrun the limit: four wrong, then forty at once, and only one more is tried.
  const racer = (await admin("admin/admin/add", { name: "Racer", super: true })).d.admin;
  const asRacer = (body) => call("POST", "admin/reset", { body, headers: { "x-admin-key": racer.code } });
  for (let i = 0; i < 4; i++) await asRacer({ confirm: "RESET", master: "slow" + i });
  const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => asRacer({ confirm: "RESET", master: "fast" + i })));
  const tried = burst.filter((x) => x.status === 403).length;
  ok("a burst of master-key guesses gets exactly one more try", tried === 1 && burst.filter((x) => x.status === 429).length === 39, { tried });
  r = await asBoss("admin/reset", { confirm: "RESET", master: "not it" });
  const used = (await sql(`SELECT COUNT(*) AS n FROM entry_failures WHERE ip = 'master:${boss.id}'`))[0].n;
  ok("each admin has its own count", r.status === 403 && used === 2, { used });
  ok("an ordinary admin cannot reset any more", (await asSecond("admin/reset", { confirm: "RESET", master: ADMIN })).status === 403);
  ok("a reset needs RESET typed", (await asBoss("admin/reset", { master: ADMIN })).status === 400);
  ok("a reset needs the master key", (await asBoss("admin/reset", { confirm: "RESET" })).status === 403);
  const before = await sql("SELECT (SELECT COUNT(*) FROM teams) AS t, (SELECT COUNT(*) FROM challenges) AS c, (SELECT COUNT(*) FROM dashboards) AS d, (SELECT COUNT(*) FROM admins) AS a");
  // Give it a clock first: a start, an end, a freeze, and a pending ask to start.
  await admin("admin/config", { ...CONFIG, startsAt: Date.now() - 60e3, endsAt: Date.now() + 600e3, freeze: true });
  // (The event is ended here, so the ask to start is put in by hand.)
  await sql(`INSERT INTO config (k, v) VALUES ('startask', '${JSON.stringify({ by: "x", name: "Second", at: Date.now(), exp: Date.now() + 600e3, delay: 30 })}') ON CONFLICT(k) DO UPDATE SET v = excluded.v`);
  { const c0 = await cfgNow(), q0 = (await adminGet("admin/state")).d.startReq;
    ok("(before the reset: a clock, a freeze and a pending ask)", c0.startsAt > 0 && c0.endsAt > 0 && c0.freeze === 1 && !!q0, { c0, q0 }); }
  r = await asBoss("admin/reset", { confirm: "reset", master: ADMIN });
  ok("a super admin with the master key resets the event", r.d.ok, r.d);
  const left = await sql("SELECT (SELECT COUNT(*) FROM solves) AS s, (SELECT COUNT(*) FROM attempts) AS at, (SELECT COUNT(*) FROM notes) AS n, (SELECT SUM(wrong) FROM teams) AS w, (SELECT COUNT(*) FROM teams) AS t, (SELECT COUNT(*) FROM challenges) AS c, (SELECT COUNT(*) FROM dashboards) AS d, (SELECT COUNT(*) FROM admins) AS a");
  ok("it clears solves, guesses, announcements and wrong counts", left[0].s === 0 && left[0].at === 0 && left[0].n === 0 && !left[0].w, left);
  ok("it keeps teams, challenges, dashboards and admins", left[0].t === before[0].t && left[0].c === before[0].c && left[0].d === before[0].d && left[0].a === before[0].a, { before, left });
  const fresh = await cfgNow();
  ok("it un-ends the event and opens it again, unfrozen", !fresh.ended && fresh.open === 1 && fresh.freeze === 0, fresh);
  ok("it resets the clock: no start, no end, no freeze, on hold until START", !fresh.startsAt && !fresh.endsAt && !fresh.frozenAt && fresh.waiting === 1, fresh);
  ok("it drops a pending ask to start", !(await adminGet("admin/state")).d.startReq);
  const held = await state(tA.code);
  ok("teams wait for the start, with nothing scored", !held.config.ended && held.myWrong === 0 && held.config.waiting === 1);
  r = await admin("admin/start/now", { delay: 0 });
  ok("START after a reset starts it again", r.d.ok && !(await cfgNow()).waiting, r.d);
  await admin("admin/config", { ...CONFIG, startsAt: 0 });
}

// ================= once it is over, the challenges are put away =================
{
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  const tP = (await admin("admin/team/add", { name: "Put Away" })).d.team;
  const cQ = await addChal({ title: "Shelved One", category: "Shelf", points: 7, flag: "sctf{pa}", description: "THE-QUESTION-TEXT", links: [{ label: "LINK-LABEL", url: "https://example.com/put-away" }], hints: [{ body: "HINT-TEXT-OPENED", cost: 0 }] });
  const cE = await addChal({ title: "Shelved Essay", category: "Shelf", points: 5, flag: "", review: 1, description: "ESSAY-QUESTION" });
  await admin("admin/file/add", { challengeId: cQ, name: "put-away.txt", data: b64("file data") });
  const hintP = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cQ).hints[0].id;
  const fileP = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cQ).files[0].id;
  await call("POST", "hint", { body: { code: tP.code, hintId: hintP } });
  await submit(tP.code, cE, "MY-WRITTEN-ANSWER");
  await submit(tP.code, cQ, "sctf{pa}");
  const getFile = () => call("GET", "file/" + fileP, { headers: { "x-code": tP.code } });
  let s = JSON.stringify(await state(tP.code));
  ok("while it runs, a team has the question, its opened hint and its written answer", /THE-QUESTION-TEXT/.test(s) && /HINT-TEXT-OPENED/.test(s) && /MY-WRITTEN-ANSWER/.test(s) && /put-away\.txt/.test(s));
  ok("while it runs, a team can download a file", (await getFile()).status === 200);

  // The clock runs out with no write at all: the cached board has to notice by itself.
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: Date.now() + 1500 });
  await state(tP.code); await state(dash.code);   // both cached, built before the end
  await new Promise((done) => setTimeout(done, 1700));
  const sv = await state(tP.code), sd = await state(dash.code);
  s = JSON.stringify(sv);
  ok("when the clock runs out, a team is sent none of the challenge text, links, files, opened hints or written answers",
    !/THE-QUESTION-TEXT|ESSAY-QUESTION|LINK-LABEL|put-away|HINT-TEXT-OPENED|MY-WRITTEN-ANSWER/.test(s), s.slice(0, 300));
  const shelf = sv.challenges.find((c) => c.id === cQ);
  ok("it keeps each challenge's category, title and points", shelf && shelf.category === "Shelf" && shelf.title === "Shelved One" && shelf.points === 7, shelf);
  ok("and the team's own solves", (sv.mine || []).some((x) => x.chalId === cQ));
  ok("a dashboard is sent no challenge text either", !/THE-QUESTION-TEXT|ESSAY-QUESTION/.test(JSON.stringify(sd)));
  r = await call("POST", "hint", { body: { code: tP.code, hintId: hintP } });
  ok("a hint cannot be opened once it is over", r.status === 409, r.status);
  ok("a file cannot be downloaded once it is over", (await getFile()).status === 409);
  ok("the organizer still has everything", /THE-QUESTION-TEXT/.test(JSON.stringify((await adminGet("admin/state")).d)));
  await admin("admin/time", { op: "shift", minutes: 5 });
  ok("adding minutes back brings it all back", /THE-QUESTION-TEXT/.test(JSON.stringify(await state(tP.code))) && (await getFile()).status === 200);

  // Ended by the admins, with time still on the clock: put away just the same.
  await admin("admin/end/force", { confirm: "END", master: ADMIN });
  s = JSON.stringify(await state(tP.code));
  ok("once the admins end it, the challenges are put away too", !/THE-QUESTION-TEXT|HINT-TEXT-OPENED|MY-WRITTEN-ANSWER/.test(s) && /Shelved One/.test(s));
  await admin("admin/end/undo", { confirm: "REOPEN" });
  ok("undoing the end brings them back", /THE-QUESTION-TEXT/.test(JSON.stringify(await state(tP.code))));
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
}

// ================= the clock never runs over itself =================
{
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  const tK = (await admin("admin/team/add", { name: "Clock Keeper" })).d.team;
  const cK = await addChal({ title: "Clocked", category: "Clock", points: 3, flag: "sctf{ck}", description: "CLOCK-QUESTION" });
  const kay = (await admin("admin/admin/add", { name: "Kay" })).d.admin;
  const asKay = (route, body) => call("POST", route, { body: body || {}, headers: { "x-admin-key": kay.code } });
  const cfgNow = async () => (await adminGet("admin/state")).d.config;
  const bumpRev = () => sql("UPDATE config SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT) WHERE k = 'rev'");

  // The state the room was left in: time ran out, then it was put on hold and a START
  // countdown set, so the start sits after the end. Over has to win everywhere.
  const t0 = Date.now();
  await sql(`UPDATE config SET v = json_set(v, '$.waiting', 1, '$.startsAt', ${t0 + 60000}, '$.endsAt', ${t0 - 60000}) WHERE k = 'event'`);
  await bumpRev();
  let st = await state(tK.code);
  const kept = (st.challenges || []).find((c) => c.id === cK);
  ok("time up, on hold and a start after the end: a team is shown the event as over (challenges put away), not as not started",
    kept && kept.title === "Clocked" && !/CLOCK-QUESTION/.test(JSON.stringify(st)), (st.challenges || []).length);
  r = await submit(tK.code, cK, "sctf{ck}");
  ok("and a flag is refused as ended, not as not started", r.status !== 200 && /ended/.test(r.d.reason || ""), r.d);

  await admin("admin/config", { ...CONFIG, startsAt: t0 - 120000, endsAt: t0 - 1000 });
  ok("once the time is up, HOLD is refused until minutes are added", (await admin("admin/start/hold", { confirm: "HOLD" })).status === 409);
  ok("once the time is up, START is refused until minutes are added", (await admin("admin/start/now", { delay: 0 })).status === 409);
  ok("once the time is up, Start now on the clock is refused too", (await admin("admin/time", { op: "start" })).status === 409);
  r = await admin("admin/config", { ...CONFIG, startsAt: t0 + 600000, endsAt: t0 + 300000 });
  ok("an end time before the start time cannot be saved", r.status === 400, r.d);

  // A countdown that would finish after the end time is refused, asked or started alone.
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  await admin("admin/start/hold", { confirm: "HOLD" });
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: Date.now() + 20000 });
  ok("(on hold, with an end time 20 seconds away)", (await cfgNow()).waiting === 1 && (await cfgNow()).endsAt > Date.now());
  ok("START with a 60-second countdown past the end time is refused", (await admin("admin/start/now", { delay: 60 })).status === 409);
  ok("so is asking for it", (await asKay("admin/start/request", { delay: 60 })).status === 409);
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });

  // Minutes taken away cannot put the end before a start that is still ahead.
  await admin("admin/start/now", { delay: 600 });
  await admin("admin/time", { op: "shift", minutes: 15 });
  let c = await cfgNow();
  ok("minutes added before the start count from the start", c.endsAt >= c.startsAt + 15 * 60000 - 1000, c);
  ok("taking away more than there is between start and end is refused", (await admin("admin/time", { op: "shift", minutes: -20 })).status === 400);

  // Two admins at the same moment: turning an ask down and confirming it. Whichever lands
  // first wins; the other is refused. A turned-down ask never starts the event.
  let bad = 0, both = 0;
  for (let i = 0; i < 12; i++) {
    await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
    await admin("admin/start/hold", { confirm: "HOLD" });
    await asKay("admin/start/request", { delay: 30 });
    const [conf, canc] = await Promise.all([admin("admin/start/confirm"), asKay("admin/start/cancel")]);
    const after = await cfgNow();
    const startedNow = !after.waiting && after.startsAt > 0;
    if (conf.d.ok && canc.d.ok) both++;
    if (canc.d.ok && startedNow) bad++;
  }
  ok("confirm and turn-down at the same moment: a turned-down ask never leaves the event started", bad === 0, { bad, both });

  // A save and a START at the same moment: one of them is told to look again, never both kept
  // half each.
  let lost = 0;
  for (let i = 0; i < 8; i++) {
    await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
    await admin("admin/start/hold", { confirm: "HOLD" });
    const [save, go] = await Promise.all([admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0, name: "Saved " + i }), admin("admin/start/now", { delay: 0 })]);
    const after = await cfgNow();
    if (go.d.ok && save.d.ok && after.waiting) lost++;   // START said yes, but the save put it back on hold
  }
  ok("a settings save and a START at the same moment never undo each other silently", lost === 0, { lost });
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  if ((await cfgNow()).waiting) await admin("admin/start/now", { delay: 0 });
}

// ================= START: on hold, two admins or a super admin, a countdown =================
{
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  const tS = (await admin("admin/team/add", { name: "Starter Team" })).d.team;
  const ann = (await admin("admin/admin/add", { name: "Ann" })).d.admin;
  const ben = (await admin("admin/admin/add", { name: "Ben" })).d.admin;
  const asAnn = (route, body) => call("POST", route, { body: body || {}, headers: { "x-admin-key": ann.code } });
  const asBen = (route, body) => call("POST", route, { body: body || {}, headers: { "x-admin-key": ben.code } });
  const anyChal = (await adminGet("admin/state")).d.challenges.find((c) => c.visible).id;
  ok("HOLD has to be typed", (await asAnn("admin/start/hold", { confirm: "yes" })).status === 400);
  r = await asAnn("admin/start/hold", { confirm: "hold" });
  ok("any admin can put the event on hold until START", r.d.ok && r.d.config.waiting === 1, r.d);
  let s = await state(tS.code);
  ok("on hold, a team is sent no challenges", s.challenges.length === 0 && s.config.waiting === 1);
  ok("on hold, flags are refused", (await submit(tS.code, anyChal, "x")).d.reason === "The event has not started yet.");
  await admin("admin/config", { ...CONFIG, startsAt: Date.now() - 1000 });
  ok("saving a start time in the settings does not lift the hold", (await state(tS.code)).challenges.length === 0 && (await adminGet("admin/state")).d.config.waiting === 1);
  ok("an ordinary admin cannot start it alone", (await asAnn("admin/start/now", { delay: 0 })).status === 403);
  ok("nor with the old start button", (await asAnn("admin/time", { op: "start" })).status === 403);
  ok("a countdown longer than an hour is refused", (await asAnn("admin/start/request", { delay: 4000 })).status === 400);
  r = await asAnn("admin/start/request", { delay: 60 });
  ok("an admin can ask to start, with a countdown", r.d.ok && r.d.startReq.delay === 60 && r.d.startReq.mine === true, r.d);
  const seen = (await call("GET", "admin/state", { headers: { "x-admin-key": ben.code } })).d.startReq;
  ok("a second admin sees who asked and the countdown", seen && seen.mine === false && seen.name === "Ann" && seen.delay === 60, seen);
  ok("the admin who asked cannot confirm it", (await asAnn("admin/start/confirm")).status === 403);
  ok("a team is told nothing about the ask", !/startask|startReq/.test(JSON.stringify(await state(tS.code))));
  const t0 = Date.now();
  r = await asBen("admin/start/confirm");
  ok("a different admin confirms, and the countdown starts", r.d.ok && !r.d.config.waiting && Math.abs(r.d.config.startsAt - (t0 + 60000)) < 3000, r.d.config);
  s = await state(tS.code);
  ok("every team gets the moment it starts, and no challenges yet", s.config.startsAt === r.d.config.startsAt && s.challenges.length === 0);
  r = await asAnn("admin/start/cancel");
  ok("any admin can stop a countdown, back on hold", r.d.ok && r.d.config.waiting === 1 && !r.d.config.startsAt, r.d.config);
  r = await admin("admin/start/now", { delay: 1 });
  ok("a super admin can start it alone, with a countdown", r.d.ok && !r.d.config.waiting && r.d.config.startsAt > Date.now() - 200, r.d.config);
  ok("during the countdown there are still no challenges", (await state(tS.code)).challenges.length === 0);
  await new Promise((done) => setTimeout(done, 1300));
  ok("at zero every team has the challenges, with no write at all", (await state(tS.code)).challenges.length > 0);
  ok("once it has started, START is refused", (await admin("admin/start/now", { delay: 0 })).status === 409);
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
}

// ================= sign everyone out; the full game log =================
{
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  const tK = (await admin("admin/team/add", { name: "Kick Team" })).d.team;
  const ent = (await call("POST", "enter", { body: { code: tK.code } })).d;
  ok("a token says when it was handed out", /^[0-9a-z]+\.\S+$/.test(ent.token), ent.token);
  const pollK = (tok) => call("GET", "state", { headers: { "x-code": ent.code, "x-token": tok } });
  ok("a signed-in team polls as before", (await pollK(ent.token)).status === 200);
  const dashEnt = (await call("POST", "enter", { body: { code: dash.code } })).d;
  const plain = (await admin("admin/admin/add", { name: "Plain" })).d.admin;
  const plainEnt = (await call("POST", "enter", { body: { code: plain.code } })).d;
  const kicker = (await admin("admin/admin/add", { name: "Kicker", super: true })).d.admin;
  const kickEnt = (await call("POST", "enter", { body: { code: kicker.code } })).d;
  const asKicker = (body) => call("POST", "admin/kick", { body, headers: { "x-admin-key": kickEnt.code, "x-token": kickEnt.token } });
  ok("an ordinary admin cannot sign everyone out",
    (await call("POST", "admin/kick", { body: { confirm: "LOGOUT" }, headers: { "x-admin-key": plainEnt.code, "x-token": plainEnt.token } })).status === 403);
  ok("LOGOUT has to be typed", (await asKicker({ confirm: "bye" })).status === 400);
  r = await asKicker({ confirm: "logout" });
  ok("a super admin signs everyone out", r.d.ok && typeof r.d.token === "string" && r.d.token.length > 10, r.d);
  const k = await pollK(ent.token);
  ok("a team's device is signed out, and told thanks for playing", k.status === 401 && /Thanks for playing/.test(k.d.reason), k.d);
  ok("so is a dashboard", (await call("GET", "state", { headers: { "x-code": dashEnt.code, "x-token": dashEnt.token } })).status === 401);
  ok("and every other admin", (await call("GET", "admin/state", { headers: { "x-admin-key": plainEnt.code, "x-token": plainEnt.token } })).status === 401);
  ok("the admin who did it stays in, on the token it was handed",
    (await call("GET", "admin/state", { headers: { "x-admin-key": kickEnt.code, "x-token": r.d.token } })).status === 200);
  const back = (await call("POST", "enter", { body: { code: tK.code } })).d;
  ok("the same code gets straight back in", back.ok && (await pollK(back.token)).status === 200);
  ok("the online counts start again from zero", (await sql("SELECT COUNT(*) AS n FROM presence"))[0].n === 0);

  const cL = await addChal({ title: "Logged One", category: "Log", points: 9, flag: "sctf{log-answer}" });
  await submit(tK.code, cL, "sctf{typo-one}");
  await submit(tK.code, cL, "sctf{log-answer}");
  await admin("admin/adjust/add", { teamId: tK.id, points: 3, reason: "Great teamwork" });
  await admin("admin/note/add", { body: "LOGGED-NOTE" });
  const lg = (await adminGet("admin/results")).d;
  ok("the game log has the event, the standings, the challenges and a timeline",
    lg.format === "sctactf-results" && lg.event && Array.isArray(lg.standings) && Array.isArray(lg.challenges) && Array.isArray(lg.timeline), Object.keys(lg || {}));
  const row = lg.standings.find((x) => x.team === "Kick Team");
  ok("it has each team's final points, rank, solves and wrong guesses", row && row.points === 12 && row.rank >= 1 && row.solves === 1 && row.wrongGuesses === 1, row);
  const tl = JSON.stringify(lg.timeline);
  ok("every wrong guess is in it, with what was typed", /"wrong guess"/.test(tl) && /sctf\{typo-one\}/.test(tl));
  ok("every solve, point given by hand and announcement too", /"solve"/.test(tl) && /Great teamwork/.test(tl) && /LOGGED-NOTE/.test(tl));
  ok("the timeline is in time order", lg.timeline.every((x, i, all) => !i || (all[i - 1].at || 0) <= (x.at || 0)));
  const whole = JSON.stringify(lg);
  ok("it holds no join codes and no answers", !whole.includes(tK.code) && !whole.includes(kicker.code) && !whole.includes("log-answer"));
  ok("a team cannot get it", (await call("GET", "admin/results", { headers: { "x-admin-key": tK.code } })).status >= 400);

  // A written answer turned down and sent again: both answers and the marking are in the log.
  const tW = (await admin("admin/team/add", { name: "Rewriter" })).d.team;
  const cW = await addChal({ title: "Essay Twice", category: "Essays", points: 6, flag: "", review: 1, description: "write" });
  await submit(tW.code, cW, "FIRST-DRAFT");
  const at1 = ((await adminGet("admin/state")).d.answers.find((x) => x.teamId === tW.id && x.chalId === cW) || {}).at;
  await admin("admin/answer/decide", { teamId: tW.id, challengeId: cW, accept: false, comment: "Too short", at: at1 });
  await sql(`UPDATE answers SET at = at - 60000 WHERE team_id = '${tW.id}'`);   // past the few-second wait between answers
  await submit(tW.code, cW, "SECOND-DRAFT");
  const lw = (await adminGet("admin/results")).d.timeline.filter((x) => x.team === "Rewriter");
  const kinds = lw.map((x) => x.type + ":" + x.detail).join(" | ");
  ok("the log keeps a turned-down answer, its marking and the one sent after it", /answer sent:FIRST-DRAFT/.test(kinds) && /answer rejected:Too short/.test(kinds) && /answer sent:SECOND-DRAFT/.test(kinds), kinds);
  // An answer sent before the log existed, marked after: its marking shows once.
  await sql(`DELETE FROM answer_log WHERE team_id = '${tW.id}'`);
  await sql(`UPDATE answers SET status = 'pending', comment = '', decided_at = 0 WHERE team_id = '${tW.id}'`);
  const at2 = ((await adminGet("admin/state")).d.answers.find((x) => x.teamId === tW.id && x.chalId === cW) || {}).at;
  await admin("admin/answer/decide", { teamId: tW.id, challengeId: cW, accept: false, comment: "Still short", at: at2 });
  const lw2 = (await adminGet("admin/results")).d.timeline.filter((x) => x.team === "Rewriter" && x.type === "answer rejected" && x.detail === "Still short");
  ok("an answer from before the log, marked after it, shows its marking once", lw2.length === 1, lw2.length);
  await admin("admin/team/delete", { id: tW.id });
  ok("deleting a team takes its answer history with it", (await sql(`SELECT COUNT(*) AS n FROM answer_log WHERE team_id = '${tW.id}'`))[0].n === 0);
}

// ================= a flag given only as its SHA-256 =================
{
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  if ((await adminGet("admin/state")).d.config.waiting) await admin("admin/start/now", { delay: 0 });
  const hex = (await import("node:crypto")).createHash("sha256").update("CTF{only-a-hash}").digest("hex");
  r = await admin("admin/challenge/add", { title: "Hashed", category: "Hash", points: 9, flag: "sha256:" + hex.slice(0, 60), ignoreCase: false });
  ok("a sha256: line that is not 64 hex characters is refused", !r.d.ok && /64-character/.test(r.d.reason || ""), r.d);
  const cH = await addChal({ title: "Hashed", category: "Hash", points: 9, flag: "sha256:" + hex.toUpperCase(), ignoreCase: false });
  const tH = (await admin("admin/team/add", { name: "Hash Team" })).d.team;
  r = await submit(tH.code, cH, "sha256:" + hex);
  ok("typing the stored hash itself is not the flag", r.d.ok !== true && r.d.wrong === true, r.d);
  r = await submit(tH.code, cH, "ctf{only-a-hash}");
  ok("case counts for a hashed flag", r.d.ok !== true && r.d.wrong === true, r.d);
  const wrongs = (await sql(`SELECT value FROM attempts WHERE team_id = '${tH.id}' ORDER BY id`)).map((x) => x.value);
  ok("a wrong guess on a hashed flag is still logged as typed", wrongs.includes("ctf{only-a-hash}") && !wrongs.includes("(being checked)"), wrongs);
  r = await submit(tH.code, cH, "  CTF{only-a-hash}\n");
  ok("the flag, trimmed at the two ends, scores", r.d.ok === true, r.d);
  const leftover = await sql(`SELECT COUNT(*) AS n FROM attempts WHERE team_id = '${tH.id}' AND value LIKE '%only-a-hash%' AND value NOT LIKE 'ctf{%'`);
  ok("the right flag is not kept in the guess log", leftover[0].n === 0, leftover);
  ok("the flag text is in no reply to the team", !JSON.stringify(await state(tH.code)).includes("CTF{only-a-hash}"));
}

// ================= what a team and a dashboard are sent (site audit) =================
{
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  if ((await adminGet("admin/state")).d.config.waiting) await admin("admin/start/now", { delay: 0 });
  const tA = (await admin("admin/team/add", { name: "Audit Team" })).d.team;
  const dA = (await admin("admin/dashboard/add", { name: "Audit Wall" })).d.dashboard;
  const cA = await addChal({ title: "Audit One", category: "Audit", points: 4, flag: "sctf{audit}", description: "AUDIT-DESCRIPTION", author: "AUDIT-AUTHOR", hints: [{ body: "AUDIT-HINT-TEXT", cost: 0 }] });
  const cW = await addChal({ title: "Audit Essay", category: "Audit", points: 4, flag: "", review: 1, description: "write" });
  const hA = (await adminGet("admin/state")).d.challenges.find((c) => c.id === cA).hints[0].id;
  await call("POST", "hint", { body: { code: tA.code, hintId: hA } });
  await submit(tA.code, cW, "AUDIT-WRITTEN-ANSWER");
  let s = JSON.stringify(await state(tA.code));
  ok("(while it runs, the team has its opened hint and its written answer)", /AUDIT-HINT-TEXT/.test(s) && /AUDIT-WRITTEN-ANSWER/.test(s));
  const sd = JSON.stringify(await state(dA.code));
  ok("a dashboard is sent no challenge description, author or hint list", !/AUDIT-DESCRIPTION|AUDIT-AUTHOR/.test(sd) && /Audit One/.test(sd) && !(await state(dA.code)).challenges.some((c) => (c.hints || []).length || (c.files || []).length), sd.slice(0, 200));
  await admin("admin/start/hold", { confirm: "HOLD" });
  s = JSON.stringify(await state(tA.code));
  ok("on hold, the team's opened hint text and written answer are put away too", !/AUDIT-HINT-TEXT|AUDIT-WRITTEN-ANSWER/.test(s), s.slice(0, 200));
  await admin("admin/start/now", { delay: 0 });
  await admin("admin/end/force", { confirm: "END", master: ADMIN });
  const st = await state(tA.code), sdd = await state(dA.code);
  ok("after the end, a team and a dashboard are not sent who ended it or the settings before", st.config.ended && !("endedBy" in st.config) && !("endPrev" in st.config) && !("endedBy" in sdd.config) && !("endPrev" in sdd.config), st.config);
  ok("an admin still sees who ended it", (((await adminGet("admin/state")).d.config.endedBy) || []).length > 0);
  await admin("admin/end/undo", { confirm: "REOPEN" });

  // Typing a code by hand says nothing about the ADMIN_KEY, and is rate limited.
  const helper = (await admin("admin/admin/add", { name: "Code Helper" })).d.admin;
  const asHelper = (route, body) => call("POST", route, { body: body || {}, headers: { "x-admin-key": helper.code } });
  const tC = (await admin("admin/team/add", { name: "Code Team" })).d.team;
  let lastStatus = 0, sawLimit = false;
  for (let i = 0; i < 22; i++) {
    r = await asHelper("admin/team/code", { id: tC.id, code: "TRY" + String(i).padStart(4, "0") });
    lastStatus = r.status;
    if (r.status === 429) { sawLimit = true; break; }
  }
  ok("typed-in codes are rate limited per admin", sawLimit, lastStatus);
}

// ================= walkthroughs, for organizers only =================
{
  await admin("admin/config", { ...CONFIG, startsAt: 0, endsAt: 0 });
  if ((await adminGet("admin/state")).d.config.waiting) await admin("admin/start/now", { delay: 0 });
  const cG = await addChal({ title: "Guided", category: "Guide", points: 3, flag: "sctf{guided}", description: "q" });
  const tG = (await admin("admin/team/add", { name: "Guide Team" })).d.team;
  const dG = (await admin("admin/dashboard/add", { name: "Guide Wall" })).d.dashboard;
  const helperG = (await admin("admin/admin/add", { name: "Guide Helper" })).d.admin;
  const asHelperG = (route, body) => call("POST", route, { body: body || {}, headers: { "x-admin-key": helperG.code } });
  const helperGet = (route) => call("GET", route, { headers: { "x-admin-key": helperG.code } });
  r = await admin("admin/guide/step", { challengeId: cG, body: "too soon" });
  ok("a step needs the walkthrough set first", r.status === 404, r.d);
  r = await asHelperG("admin/guide/set", { challengeId: cG, summary: "nope" });
  ok("an ordinary admin cannot write a walkthrough", r.status === 403, r.d);
  r = await admin("admin/guide/set", { challengeId: cG, online: true, tools: ["CyberChef"], summary: "GUIDE-SUMMARY-TEXT", stuck: "GUIDE-STUCK-TEXT" });
  ok("a super admin sets a walkthrough", r.d.ok, r.d);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const s1 = await admin("admin/guide/step", { challengeId: cG, body: "GUIDE-STEP-ONE", image: png, imageType: "image/png" });
  const s2 = await admin("admin/guide/step", { challengeId: cG, body: "GUIDE-STEP-TWO" });
  ok("steps are added, with and without a screenshot", s1.d.ok && s2.d.ok, [s1.d, s2.d]);
  r = await admin("admin/guide/step", { challengeId: cG, body: "x", image: "not base64!", imageType: "image/png" });
  ok("a broken picture is refused", r.status === 400, r.d);
  r = await helperGet("admin/guide/" + cG);
  ok("any admin reads it, steps in order, no picture data in the list", r.d.ok && r.d.guide.summary === "GUIDE-SUMMARY-TEXT" && r.d.guide.steps.map((x) => x.body).join(",") === "GUIDE-STEP-ONE,GUIDE-STEP-TWO" && !JSON.stringify(r.d).includes(png), r.d);
  r = await helperGet("admin/guide/image/" + s1.d.id);
  ok("and gets a step's screenshot", r.d.ok && r.d.type === "image/png" && r.d.data === png, r.status);
  const stG = (await adminGet("admin/state")).d.guides.find((g) => g.chalId === cG);
  ok("admin state says which challenges have one, and how many steps", stG && stG.steps === 2 && stG.online === 1, stG);
  r = await call("GET", "admin/guide/" + cG, { headers: { "x-admin-key": tG.code } });
  ok("a team code cannot read a walkthrough", r.status === 401 || r.status === 403, r.status);
  r = await call("GET", "admin/guide/image/" + s1.d.id, { headers: { "x-admin-key": dG.code } });
  ok("a dashboard code cannot fetch a screenshot", r.status === 401 || r.status === 403, r.status);
  const seen = JSON.stringify(await state(tG.code)) + JSON.stringify(await state(dG.code));
  ok("no walkthrough text reaches a team or a dashboard", !/GUIDE-SUMMARY|GUIDE-STEP|GUIDE-STUCK/.test(seen) && !seen.includes(png));
  await admin("admin/guide/set", { challengeId: cG, online: false, tools: [], summary: "again" });
  ok("setting it again starts the steps over", (await adminGet("admin/guide/" + cG)).d.guide.steps.length === 0);
  await admin("admin/challenge/delete", { id: cG });
  ok("deleting the challenge deletes its walkthrough", (await sql(`SELECT (SELECT COUNT(*) FROM guides WHERE challenge_id = '${cG}') + (SELECT COUNT(*) FROM guide_steps WHERE challenge_id = '${cG}') AS n`))[0].n === 0);
}

// ================= the DEMO replay =================
{
  let r = await call("GET", "demo");
  ok("with no saved game the replay answers 404, not an error", r.status === 404 && r.d.ok === false, r.status);
  // A saved game is written by hand into its own table (no route writes it). The test makes
  // one, then removes the table so the shape check against schema.sql still holds.
  await sql("CREATE TABLE archives (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL)");
  const saved = {
    archive: "Test Game", event: { name: "The Final Cut", subtitle: "Period 1", started: "2026-12-17 09:00:00 AM PST", ended: "2026-12-17 09:45:00 AM PST" },
    standings: [{ team: "Alpha", points: 50, code: "TEAMCODE-NEVER" }, { team: "Beta", points: 15, adjust: 15 }],
    challenges: [{ challenge: "Intro", category: "Introduction", difficulty: "", points: 0, flag: "CTF{FLAG-NEVER}" }, { challenge: "Easy One", category: "Crypto", difficulty: "Easy", points: 50, flag: "re:FLAG-PATTERN-NEVER", shownFlag: "CTF{shown}" }],
    solves: [{ team: "Alpha", challenge: "Intro", points: 0, at: "2026-12-17 09:00:05 AM PST" }, { team: "Alpha", challenge: "Easy One", points: 50, at: "2026-12-17 10:01:40 AM PST" }, { team: "Ghost", challenge: "Easy One", points: 50, at: "2026-12-17 09:10:00 AM PST" }],
    wrongGuesses: [{ team: "Beta", challenge: "Easy One", value: "CTF{a-wrong-guess}", at: "2026-12-17 09:20:00 AM PST" }, { team: "Beta", challenge: "Easy One", value: " plain\tguess ", at: "2026-12-17 09:21:00 AM PST" }],
    hintsOpened: [{ team: "Beta", challenge: "Easy One", cost: 5, hint: "HINT-WORDS-NEVER", at: "2026-12-17 09:22:00 AM PST" }],
    announcements: [{ at: "2026-12-17 09:30:00 AM PST", text: "NOTE-NEVER" }],
  };
  await sql(`INSERT INTO archives VALUES ('t1', 'Test Game', 1, '${JSON.stringify(saved).replace(/'/g, "''")}')`);
  r = await call("GET", "demo");
  const raw = JSON.stringify(r.d);
  ok("the replay is open to anyone, no code", r.status === 200 && r.d.ok === true, r.d);
  ok("it carries teams, challenges and times", r.d.teams.join() === "Alpha,Beta" && r.d.challenges.length === 2 && r.d.startsAt === 9 * 3600 && r.d.seconds === 2700, r.d);
  ok("solves are seconds after the start, and a solve by an unknown team is dropped", JSON.stringify(r.d.solves) === "[[5,0,0,0],[3700,0,1,50]]", r.d.solves);
  ok("a wrong guess comes through as typed, trimmed, with control characters made spaces", r.d.wrong.length === 2 && r.d.wrong[0][3] === "CTF{a-wrong-guess}" && r.d.wrong[1][3] === "plain guess", r.d.wrong);
  ok("points given by hand come along, so the podium matches the standings", JSON.stringify(r.d.adjust) === "[0,15]", r.d.adjust);
  ok("a challenge's flag shows only when the saved game sets shownFlag, never its answer pattern", r.d.challenges[0].flag === "" && r.d.challenges[1].flag === "CTF{shown}", r.d.challenges);
  ok("a hint is a cost, never its words", JSON.stringify(r.d.hints) === "[[1320,1,1,5]]", r.d.hints);
  ok("no code, flag, hint text or note reaches the replay", !/NEVER/.test(raw), raw);
  await sql("UPDATE archives SET data = 'not json'");
  r = await call("GET", "demo");
  ok("a damaged saved game is a 404, not a crash", r.status === 404, r.status);
  await sql("DROP TABLE archives");
}

// ================= one more look for leaks, with everything in play =================
const cSecret = await addChal({ title: "Leak check", flag: "sctf{NEVER-IN-A-REPLY}\nre:never-[0-9]+-pattern", hints: [{ body: "HINT-BODY-NEVER-FREE", cost: 9 }] });
const everything = [
  JSON.stringify(await state(A.code)), JSON.stringify(await state(dash.code)),
  JSON.stringify((await submit(A.code, cSecret, "wrong")).d), JSON.stringify((await call("POST", "enter", { body: { code: A.code } })).d),
].join("\n");
ok("answers and unopened hints appear in no reply a team or dashboard can get", !/NEVER-IN-A-REPLY|never-\[0-9\]|HINT-BODY-NEVER-FREE/.test(everything));
ok("the admin export does carry them, for the organiser", /NEVER-IN-A-REPLY/.test(JSON.stringify((await adminGet("admin/export")).d)));
ok("no reply mentions SQL or table names on a refused request", !/sqlite|SELECT|INSERT|challenges WHERE/i.test(JSON.stringify((await call("POST", "hint", { body: { code: A.code, hintId: "x' OR 1=1 --" } })).d)));

return { pass, fail, failures };
}
