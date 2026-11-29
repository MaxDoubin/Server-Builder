#!/usr/bin/env node
/**
 * IndexNow has to stay provable, and it has to stay opt-in.
 *
 * IndexNow (https://www.indexnow.org/documentation) only trusts a submission
 * if the site hosts <key>.txt at its root and that file contains the key.
 * Google does not use IndexNow; this is for Bing, Yandex, Seznam, Naver and
 * the other engines that do.
 *
 * Two ways this goes wrong without anyone noticing:
 *
 *   1. The key file stops being right. It is renamed without its contents, a
 *      second one is added during a rotation, an editor appends a newline, or
 *      the build stops copying it. Every submission then comes back 403 and
 *      nothing here would say why.
 *   2. script/indexnow.ts quietly starts sending. It is a script a person
 *      runs after a deploy, and a default that submits turns a test run, a
 *      typo or a CI step into a real request to a third party.
 *
 * The key is public by design, so reading and printing it here is fine.
 *
 * It also holds the automation to the same rule. .github/workflows/indexnow.yml
 * sends after a deploy of main and on a person's manual run, and nowhere else:
 * a pull request, or a preview deploy, must never announce URLs that are not
 * live yet.
 *
 * Usage: node scripts-ci/check-indexnow.mjs
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const PUBLIC_DIR = "client/public";
const DIST_DIR = "dist/public";
const SCRIPT = "script/indexnow.ts";

/** The documented key: 8 to 128 characters of a-z, A-Z, 0-9 and hyphen. */
const KEY_FILE = /^([A-Za-z0-9-]{8,128})\.txt$/;

const problems = [];

/* 1. Exactly one root key file, and it contains exactly its own name. */

const valid = [];
for (const name of readdirSync(PUBLIC_DIR)) {
  const match = name.match(KEY_FILE);
  if (!match || !statSync(path.join(PUBLIC_DIR, name)).isFile()) continue;
  const body = readFileSync(path.join(PUBLIC_DIR, name), "utf8");
  if (body === match[1]) valid.push(name);
  // Names that merely look like keys (security.txt has eight letters) are
  // ignored. A file whose only fault is stray whitespace is not one of them.
  else if (body.trim() === match[1]) {
    problems.push(`${PUBLIC_DIR}/${name} has whitespace around the key. It must contain the key and nothing else.`);
  }
}

if (valid.length !== 1) {
  problems.push(
    `expected exactly one IndexNow key file in ${PUBLIC_DIR}/ (<key>.txt containing only the key), found ${valid.length}` +
      (valid.length ? `: ${valid.join(", ")}` : "."),
  );
}

/* The build has to carry it to the root of the deployed site. */

let built = "not built, so the deployed copy was not checked";
if (valid.length === 1 && existsSync(DIST_DIR)) {
  const copy = path.join(DIST_DIR, valid[0]);
  if (!existsSync(copy)) problems.push(`${copy} is missing. The build did not copy the key file to the site root.`);
  else if (readFileSync(copy, "utf8") !== valid[0].replace(/\.txt$/, "")) problems.push(`${copy} differs from its source.`);
  else built = "the build copied it to the site root";
}

/* 2. The script sends only on an explicit --submit. */

const script = readFileSync(SCRIPT, "utf8");

if (!/const\s+submit\s*=\s*args\.includes\(\s*"--submit"\s*\)/.test(script)) {
  problems.push(`${SCRIPT} must decide the mode from an explicit --submit flag: const submit = args.includes("--submit").`);
}
if (!/return\s+submit\s*\?\s*"submit"\s*:\s*"dry-run"/.test(script)) {
  problems.push(`${SCRIPT} must default to "dry-run" when --submit is absent.`);
}

// The dry-run early return has to come before the first real send.
const dryRunReturn = script.search(/if\s*\(\s*mode\s*===\s*"dry-run"\s*\)/);
const firstSend = script.search(/\bawait\s+submitBatches\(/);
if (dryRunReturn === -1 || firstSend === -1 || dryRunReturn > firstSend) {
  problems.push(`${SCRIPT} must return from the dry-run branch before it first calls submitBatches.`);
}

const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts ?? {};
for (const name of ["indexnow", "indexnow:dry"]) {
  const command = scripts[name];
  if (typeof command !== "string" || !command.includes(SCRIPT)) {
    problems.push(`package.json script "${name}" must run ${SCRIPT}.`);
  } else if (command.includes("--submit")) {
    problems.push(`package.json script "${name}" must not hard-code --submit. Sending is typed at the prompt.`);
  }
}

/* 3. The explicit send command exists, and the deploy workflow can only send for a real deploy. */

const submitCommand = scripts["indexnow:submit"];
if (typeof submitCommand !== "string" || !submitCommand.includes(SCRIPT) || !submitCommand.includes("--submit")) {
  problems.push(`package.json script "indexnow:submit" must run ${SCRIPT} with --submit, so there is one typed way to send.`);
}

const WORKFLOW = ".github/workflows/indexnow.yml";
if (!existsSync(WORKFLOW)) {
  problems.push(`${WORKFLOW} is missing. It is what announces a deploy's new and changed pages.`);
} else {
  const workflow = readFileSync(WORKFLOW, "utf8");
  // A name can be copied by any app; the slug cannot. And a preview deploy of
  // a pull request is not live at the host, so it must not send.
  if (!workflow.includes("github.event.check_suite.app.slug == 'cloudflare-workers-and-pages'")) {
    problems.push(`${WORKFLOW} must trigger only for the Cloudflare Pages app (github.event.check_suite.app.slug).`);
  }
  if (!workflow.includes("github.event.check_suite.conclusion == 'success'")) {
    problems.push(`${WORKFLOW} must trigger only for a successful deploy (github.event.check_suite.conclusion).`);
  }
  if (!workflow.includes("github.event.check_suite.head_branch == 'main'")) {
    problems.push(`${WORKFLOW} must trigger only for a deploy of main (github.event.check_suite.head_branch).`);
  }
  // A manual run builds the branch it was started from, so one started from a
  // feature branch would announce pages that are not live.
  if (!workflow.includes("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")) {
    problems.push(`${WORKFLOW} must allow a manual run only from main (github.ref == 'refs/heads/main').`);
  }
  // Runs that are not deploys must not share the deploy group: GitHub keeps
  // one waiting run per group, and a pull request run would replace a deploy.
  if (!/group:\s*indexnow-\$\{\{\s*github\.event_name == 'check_suite' && 'deploy' \|\| github\.run_id\s*\}\}/.test(workflow)) {
    problems.push(`${WORKFLOW} must keep deploy runs in their own concurrency group, separate from pull request and manual runs.`);
  }
  // --submit may be added in exactly two places: a person's manual run, unless
  // they asked for a dry run, and a deploy of main. A pull request run adds neither.
  const adders = workflow.split("\n").filter((line) => !line.trim().startsWith("#") && line.includes("--submit"));
  const guarded = (line, pattern) => pattern.test(line.trim());
  const dispatchOk = adders.some((l) => guarded(l, /^\[ "\$DISPATCH_DRY_RUN" = "true" \] \|\| args\+=\(--submit\)$/));
  const deployOk = adders.some((l) => guarded(l, /^\[ "\$EVENT" = "check_suite" \] && args\+=\(--submit\)$/));
  if (adders.length !== 2 || !dispatchOk || !deployOk) {
    problems.push(
      `${WORKFLOW} must add --submit only on a manual run that is not a dry run, and on a check_suite event. Found ${adders.length} line(s) with --submit.`,
    );
  }
}

if (problems.length) {
  console.error(`\ncheck-indexnow: ${problems.length} problem${problems.length === 1 ? "" : "s"}\n`);
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("");
  process.exit(1);
}

console.log(
  `check-indexnow: key file ${valid[0]} holds its own name (${built}); ${SCRIPT} defaults to dry-run; the deploy workflow sends only for main.`,
);
