/**
 * What script/indexnow.ts does with the arguments it is given.
 *
 * The script is what announces a new page to Bing, Yandex, Seznam and Naver, so
 * a wrong URL list is a wrong request to a third party. Four things are held
 * here:
 *
 *   1. A URL typed as an argument is made absolute, and anything that is not on
 *      https://maxdoubin.com is refused instead of sent. IndexNow answers 422
 *      to a whole batch that holds one foreign URL.
 *   2. The selectors (--diff-from, --changed-posts-in) pick exactly what
 *      changed: new URLs and re-dated ones, and posts whose markdown changed.
 *   3. A POST carries the documented JSON body, and the first non-200/202 stops
 *      the run instead of repeating a failure.
 *   4. Through the real command line, with no --submit nothing is sent whatever
 *      the arguments are, and bad arguments exit non-zero.
 *
 * No test here touches the network: the POST and the key fetch use a fake
 * fetch, and the command-line runs are all dry runs.
 *
 *     npx tsx scripts-ci/check-indexnow-args.ts
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  changedFrom,
  keyIsLive,
  normalizeUrl,
  parseSitemap,
  postUrlsFromPaths,
  splitArgs,
  submitBatches,
  type Payload,
} from "../script/indexnow";

let checks = 0;
const check = (name: string, fn: () => void | Promise<void>) =>
  Promise.resolve().then(fn).then(
    () => {
      checks += 1;
    },
    (err) => {
      console.error(`FAIL ${name}\n  ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    },
  );

const SITE = "https://maxdoubin.com";

await check("splitArgs keeps a flag's value out of the URL list", () => {
  const { flags, urls } = splitArgs(["--submit", "/a", "--since", "2026-01-01", `${SITE}/b`, "--diff-from", "old.xml"]);
  assert.deepEqual(flags, ["--submit", "--since", "--diff-from"]);
  assert.deepEqual(urls, ["/a", `${SITE}/b`]);
});

await check("normalizeUrl makes paths absolute and drops fragments", () => {
  assert.equal(normalizeUrl("/blog/x"), `${SITE}/blog/x`);
  assert.equal(normalizeUrl(SITE), `${SITE}/`);
  assert.equal(normalizeUrl(`${SITE}/tools/y#top`), `${SITE}/tools/y`);
  assert.equal(normalizeUrl(`  ${SITE}/z  `), `${SITE}/z`);
});

await check("normalizeUrl refuses anything off the host", () => {
  for (const bad of [
    "http://maxdoubin.com/x",
    "https://example.com/x",
    "https://maxdoubin.com.evil.example/x",
    "https://www.maxdoubin.com/x",
    "https://maxdoubin.com:8443/x",
    "https://user@maxdoubin.com/x",
    "maxdoubin.com/x",
    "blog/x",
    "",
  ]) {
    assert.throws(() => normalizeUrl(bad), undefined, `should refuse ${JSON.stringify(bad)}`);
  }
});

const sitemap = (rows: Array<[string, string?]>) =>
  `<urlset>${rows
    .map(([loc, lastmod]) => `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`)
    .join("")}</urlset>`;

await check("changedFrom reports new and re-dated URLs, never removed ones", () => {
  const before = parseSitemap(sitemap([[`${SITE}/a`, "2026-01-01"], [`${SITE}/b`], [`${SITE}/c`, "2026-01-01"], [`${SITE}/e`]]));
  const after = parseSitemap(
    sitemap([[`${SITE}/a`, "2026-01-02"], [`${SITE}/b`], [`${SITE}/d`], [`${SITE}/e`, "2026-02-01"]]),
  );
  const result = changedFrom(after, before);
  assert.deepEqual(result.kept.map((e) => e.loc), [`${SITE}/d`, `${SITE}/a`, `${SITE}/e`]);
  assert.equal(result.added, 1);
  assert.equal(result.redated, 2);
  assert.equal(changedFrom(after, after).kept.length, 0, "an unchanged sitemap selects nothing");
});

await check("postUrlsFromPaths maps post markdown to /blog and ignores everything else", () => {
  assert.deepEqual(
    postUrlsFromPaths([
      "client/src/content/posts/ospf-hello-to-full.md",
      "client/src/content/posts/nested/x.md",
      "client/src/lib/blogPosts.source.ts",
      "client/src/content/posts/Upper.md",
      "client/src/content/posts/rstp.md",
    ]),
    [`${SITE}/blog/ospf-hello-to-full`, `${SITE}/blog/rstp`],
  );
});

const payload: Payload = {
  host: "maxdoubin.com",
  key: "k".repeat(32),
  keyLocation: `${SITE}/${"k".repeat(32)}.txt`,
  urlList: [`${SITE}/`],
};

await check("submitBatches sends the documented POST and stops at the first failure", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const statuses = [200, 403, 200];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(null, { status: statuses[calls.length - 1] });
  }) as unknown as typeof fetch;
  const lines: string[] = [];
  const ok = await submitBatches([payload, payload, payload], fake, (line) => lines.push(line));
  assert.equal(ok, false);
  assert.equal(calls.length, 2, "the third batch must not be sent after a 403");
  assert.equal(calls[0].url, "https://api.indexnow.org/indexnow");
  assert.equal(calls[0].init.method, "POST");
  assert.equal((calls[0].init.headers as Record<string, string>)["Content-Type"], "application/json; charset=utf-8");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), payload);
  assert.match(lines[1], /HTTP 403/);
});

await check("submitBatches treats 200 and 202 as success", async () => {
  for (const status of [200, 202]) {
    const fake = (async () => new Response(null, { status })) as unknown as typeof fetch;
    assert.equal(await submitBatches([payload], fake, () => {}), true);
  }
});

await check("keyIsLive accepts the key with a trailing newline and rejects anything else", async () => {
  const reply = (status: number, body: string) => (async () => new Response(body, { status })) as unknown as typeof fetch;
  assert.equal(await keyIsLive(payload, reply(200, payload.key)), null);
  assert.equal(await keyIsLive(payload, reply(200, `${payload.key}\n`)), null);
  assert.match((await keyIsLive(payload, reply(200, "other"))) ?? "", /does not contain the key/);
  assert.match((await keyIsLive(payload, reply(404, ""))) ?? "", /answered 404/);
});

/* The real command line. Dry runs only, so nothing leaves this machine. */

const run = (...args: string[]) =>
  spawnSync("node_modules/.bin/tsx", ["script/indexnow.ts", ...args], { encoding: "utf8" });

await check("URLs as arguments are listed, normalized and not sent without --submit", () => {
  const r = run("/blog/one", `${SITE}/blog/two`, "/blog/one");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /IndexNow DRY RUN/);
  assert.match(r.stdout, /2 in 1 batch/, "the repeated URL is listed once");
  assert.match(r.stdout, new RegExp(`${SITE}/blog/one`));
  assert.match(r.stdout, /nothing was sent/);
});

await check("a URL on another host stops the run", () => {
  const r = run("https://example.com/x");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not on https:\/\/maxdoubin\.com/);
});

await check("--submit with --dry-run is refused", () => {
  const r = run("--submit", "--dry-run", "/x");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /contradict/);
});

await check("--sitemap with URL arguments is refused, since the sitemap is not read", () => {
  const r = run("--sitemap", "x.xml", "/x");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no effect/);
});

await check("--diff-from selects only what changed, and adds listed URLs", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "indexnow-"));
  const oldMap = path.join(dir, "old.xml");
  const newMap = path.join(dir, "new.xml");
  writeFileSync(oldMap, sitemap([[`${SITE}/a`, "2026-01-01"], [`${SITE}/b`]]));
  writeFileSync(newMap, sitemap([[`${SITE}/a`, "2026-01-02"], [`${SITE}/b`], [`${SITE}/c`]]));
  const r = run("--sitemap", newMap, "--diff-from", oldMap, "/tools/extra");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 new and 1 re-dated/);
  assert.match(r.stdout, /3 in 1 batch/, "c, a and the listed URL, and not b");
  assert.doesNotMatch(r.stdout, new RegExp(`${SITE}/b\\b`));
});

await check("--changed-posts-in with an empty range adds no posts and does not fail", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "indexnow-"));
  const map = path.join(dir, "s.xml");
  writeFileSync(map, sitemap([[`${SITE}/a`]]));
  const r = run("--sitemap", map, "--changed-posts-in", "HEAD..HEAD");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /0 post\(s\) whose markdown changed/);
  assert.match(r.stdout, /0 in 0 batch/);
});

console.log(process.exitCode ? "\ncheck-indexnow-args: FAILED" : `check-indexnow-args: ${checks} checks passed.`);
