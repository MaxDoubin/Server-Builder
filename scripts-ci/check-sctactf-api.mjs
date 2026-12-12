#!/usr/bin/env node
// The CTF at /sctactf has a backend: one Pages Function over a D1 database. Students in a
// classroom use it for real, so this runs the real Function end to end before a change
// can merge. Nothing is mocked except Cloudflare itself (see scripts-ci/sctactf/harness.mjs).
//
// Four passes:
//   1. the core suite on a database made from sctactf/schema.sql
//   2. the core suite on a database shaped like the FIRST release (schema-v1.sql), which
//      the Function has to upgrade by itself on the first request, the way the live one was
//   3. the feature suite on a completely empty database, which the Function has to build
//   4. the three databases, compared column by column with sctactf/schema.sql, so the file
//      people read and the tables the Function makes can never drift apart
//
// Needs Node 22.13 or newer (node:sqlite), so CI runs it in its own job.
import fs from "node:fs";
import path from "node:path";
import { start, shapeOf, REPO } from "./sctactf/harness.mjs";

let DatabaseSync;
try { ({ DatabaseSync } = await import("node:sqlite")); }
catch { console.error("check-sctactf-api needs Node 22.13 or newer (node:sqlite is missing)."); process.exit(1); }

const here = path.join(REPO, "scripts-ci/sctactf");
let failed = 0, passed = 0;
const report = (label, r) => {
  passed += r.pass; failed += r.fail;
  console.log(`${r.fail ? "FAIL" : "ok  "}  ${label}: ${r.pass} passed, ${r.fail} failed`);
  for (const f of r.failures) console.log("        " + f);
};

const reference = new DatabaseSync(":memory:");
reference.exec(fs.readFileSync(path.join(REPO, "sctactf/schema.sql"), "utf8"));
const want = shapeOf(reference);
function sameShape(label, sqlite) {
  const got = shapeOf(sqlite);
  const failures = [];
  let pass = 0;
  for (const k of new Set([...Object.keys(want), ...Object.keys(got)])) {
    if (want[k] === got[k]) pass++;
    else failures.push(`${k}\n          schema.sql: ${want[k]}\n          database:   ${got[k]}`);
  }
  report(label, { pass, fail: failures.length, failures });
}

// 0. Answer patterns are matched by the Function's own engine, not by JavaScript's, so
// that no pattern can hang on a student's guess. It has to mean what JavaScript means,
// though. Thousands of random patterns and inputs go through both; they must always agree.
{
  const src = fs.readFileSync(path.join(REPO, "functions/api/sctactf/[[path]].js"), "utf8");
  const block = src.slice(src.indexOf("/* pattern-engine:start */"), src.indexOf("/* pattern-engine:end */"));
  const failures = [];
  let pass = 0;
  if (!block) failures.push("the pattern engine block was not found in the Function");
  else {
    const E = new Function(block + "\nreturn { compilePattern, patternMatches };")();
    let seed = 20261212;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const pick = (a) => a[rnd(a.length)];
    const ALPHA = ["a", "b", "c", "A", "0", "1", "_", "{", "}", "-", " "];
    const atom = (depth) => {
      const k = rnd(depth > 2 ? 6 : 9);
      if (k < 3) return pick(["a", "b", "c", "A", "0", "1", "_", "-", " ", "}"]);
      if (k === 3) return pick([".", "\\d", "\\w", "\\s", "\\D", "\\W", "\\S", "\\.", "\\{", "\\}", "\\-"]);
      if (k === 4) return "[" + pick(["", "^"]) + pick(["a-c", "abc", "0-9", "a-cA", "\\d_", "b-", "-b", "a\\-c", "\\w", "{}", "A-C0"]) + "]";
      if (k === 5) return pick(["{", "a{", "{a}", "a{,2}"]);   // braces that are not repeats
      if (k === 6) return "(" + alt(depth + 1) + ")";
      if (k === 7) return "(?:" + alt(depth + 1) + ")";
      return "(" + cat(depth + 1) + "|" + cat(depth + 1) + ")";
    };
    const rep = (depth) => atom(depth) + pick(["", "", "", "*", "+", "?", "{2}", "{1,2}", "{0,1}", "{2,}", "*?", "+?"]);
    const cat = (depth) => { let out = ""; for (let n = rnd(3) + (depth ? 0 : 1); n > 0; n--) out += rep(depth); return out; };
    const alt = (depth) => (rnd(4) === 0 ? cat(depth) + "|" + cat(depth) : cat(depth));
    const word = () => { let out = ""; for (let n = rnd(9); n > 0; n--) out += pick(ALPHA); return out; };
    let compared = 0, patterns = 0;
    for (let n = 0; n < 6000 && failures.length < 8; n++) {
      const pattern = alt(0);
      let js;
      try { js = [new RegExp(`^(?:${pattern})$`), new RegExp(`^(?:${pattern})$`, "i")]; } catch { continue; }   // not valid JavaScript either
      let prog;
      try { prog = E.compilePattern(pattern); }
      catch (e) { failures.push(`JavaScript accepts ${JSON.stringify(pattern)} but the engine refuses it: ${e.message}`); continue; }
      patterns++;
      for (let k = 0; k < 8; k++) {
        const input = word();
        for (const ic of [false, true]) {
          compared++;
          const want = js[ic ? 1 : 0].test(input), got = E.patternMatches(prog, input, ic);
          if (want !== got) failures.push(`pattern ${JSON.stringify(pattern)}${ic ? " (ignoring case)" : ""} on ${JSON.stringify(input)}: JavaScript says ${want}, the engine says ${got}`);
        }
      }
    }
    if (patterns < 3000) failures.push(`only ${patterns} random patterns were usable; the generator needs attention`);
    pass = compared;
  }
  report("answer patterns agree with JavaScript's own engine", { pass: failures.length ? 0 : pass, fail: failures.length, failures });
}

const core = await import("./sctactf/api-core.mjs");
const features = await import("./sctactf/api-features.mjs");

// 1
let h = await start({ schema: "file" });
report("core suite, database from schema.sql", await core.run(h.base));
sameShape("that database still matches schema.sql", h.sqlite);
await h.close();

// 2
h = await start({ schema: path.join(here, "schema-v1.sql") });
// Something already in it, so the upgrade is shown to keep what was there.
h.sqlite.exec("INSERT INTO teams (id, name, code, created_at) VALUES ('t-old', 'Old Team', 'OLDCODE', 1)");
h.sqlite.exec("INSERT INTO solves (team_id, challenge_id, points, at) VALUES ('t-old', 'warmup', 1, 5)");
{
  const r = await (await fetch(h.base + "/api/sctactf/state", { headers: { "x-code": "OLDCODE" } })).json();
  const trips = Number((await (await fetch(h.base + "/__queries")).text()).split(" ")[1]);
  const failures = [];
  const ok = (name, cond) => { if (!cond) failures.push(name); };
  // Cloudflare's free plan allows 50 database calls in one request. The upgrade happens
  // inside an ordinary request, so the two together have to fit with room to spare.
  ok(`the upgrade and the request fit the free plan's 50 database calls (used ${trips})`, trips > 0 && trips <= 40);
  ok("the first request after the upgrade answers", r && r.me && r.me.name === "Old Team");
  ok("the solve from before the upgrade still scores", r && Array.isArray(r.solves) && r.solves.length === 1 && r.solves[0].points === 1);
  ok("the one-click challenge from before is still there", r && Array.isArray(r.challenges) && r.challenges.some((c) => c.id === "warmup" && c.click === 1));
  report("first-release database, upgraded on its first request", { pass: 4 - failures.length, fail: failures.length, failures });
  h.sqlite.exec("DELETE FROM solves; DELETE FROM teams; DELETE FROM entry_failures;");
  await fetch(h.base + "/__flush");
}
sameShape("the upgraded database matches schema.sql", h.sqlite);
report("core suite, on the upgraded database", await core.run(h.base));
await h.close();

// 3
h = await start({ schema: "none" });
{
  await fetch(h.base + "/api/sctactf/state");   // refused, but the first request is what builds the database
  const trips = Number((await (await fetch(h.base + "/__queries")).text()).split(" ")[1]);
  report("empty database, built on its first request", {
    pass: trips > 0 && trips <= 40 ? 1 : 0, fail: trips > 0 && trips <= 40 ? 0 : 1,
    failures: trips > 0 && trips <= 40 ? [] : [`building the database used ${trips} database calls; the free plan allows 50 per request`],
  });
  h.sqlite.exec("DELETE FROM entry_failures");
}
report("feature suite, database built by the Function", await features.run(h.base));
sameShape("the database the Function built matches schema.sql", h.sqlite);

// The README shows an import file. Load exactly what it shows, so the example cannot rot.
{
  const readme = fs.readFileSync(path.join(REPO, "sctactf/README.md"), "utf8");
  const block = /```json\n([\s\S]*?)```/.exec(readme);
  const failures = [];
  const ok = (name, cond, extra = "") => { if (!cond) failures.push(name + (extra ? "  " + extra : "")); };
  let example = null;
  try { example = JSON.parse(block[1]); } catch { /* reported just below */ }
  ok("the README's import example is valid JSON", example && Array.isArray(example.challenges));
  if (example) {
    const { TEST_ADMIN_KEY } = await import("./sctactf/harness.mjs");
    const post = async (route, body, headers = {}) => {
      const r = await fetch(h.base + "/api/sctactf/" + route, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
      return { status: r.status, d: await r.json() };
    };
    const adminKey = { "x-admin-key": TEST_ADMIN_KEY };
    let r = await post("admin/import", example, adminKey);
    ok("the Function accepts it", r.d.ok === true && r.d.added === example.challenges.length, JSON.stringify(r.d));
    const team = (await post("admin/team/add", { name: "Readme Readers" }, adminKey)).d.team;
    const st = await (await fetch(h.base + "/api/sctactf/state", { headers: { "x-code": team.code } })).json();
    const first = st.challenges.find((c) => c.title === example.challenges[0].title);
    const second = st.challenges.find((c) => c.title === example.challenges[1].title);
    ok("its second challenge is locked behind its first", first && second && second.requires === first.id && second.description === "");
    r = await post("submit", { code: team.code, challengeId: first.id, flag: "roman_holiday" });
    ok("its first challenge accepts the answer without the wrapper, as the example says", r.d.ok === true, JSON.stringify(r.d).slice(0, 200));
    r = await post("submit", { code: team.code, challengeId: second.id, flag: "sctf{any_lower_case}" });
    ok("its second challenge then accepts an answer that fits its pattern", r.d.ok === true, JSON.stringify(r.d).slice(0, 200));
  }
  report("the import example in the README", { pass: (example ? 5 : 1) - failures.length, fail: failures.length, failures });
}
await h.close();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
