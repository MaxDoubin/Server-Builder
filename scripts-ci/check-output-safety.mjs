/**
 * Markup in the built HTML that can run, or can break out of its container.
 *
 * Blog posts are markdown rendered with marked, which passes raw HTML through
 * unchanged, and every page carries JSON-LD built from post titles, excerpts
 * and catalog fields. Today all of that is first-party text and none of it is
 * hostile. This gate is here so that stays true when somebody pastes a snippet
 * into a post or adds a field to a schema without thinking about where the
 * string ends up. The CSP is the backstop; this is the thing that tells you
 * before the backstop has to work.
 *
 * Three faults, one gate:
 *
 * 1. A raw "<" inside a JSON-LD block.
 *
 *    An HTML parser ends a script element at the first "</script", whatever
 *    JSON string it happens to sit in, and "<!--" changes how the rest is
 *    tokenized. script/prerender.ts serializes every block through ldJson,
 *    which writes "<" as <: still valid JSON, parses back to the same
 *    string, cannot form either sequence. A block that fails to parse as JSON
 *    is reported here too, because the usual cause is the same string
 *    breaking out and truncating the block.
 *
 * 2. A script-capable URL in a URL attribute.
 *
 *    javascript:, vbscript: and data:text/html in href, src, action or
 *    formaction. Attributes only, never page text: posts about XSS quote
 *    these strings in code samples, where they are escaped and harmless.
 *
 * 3. An element that has no business in a static page of articles.
 *
 *    iframe, object, embed, form and base. A real element, not the escaped
 *    text of one in a code block. The CSP already refuses frames, objects and
 *    form posts to other origins and pins base-uri, so one of these showing up
 *    means someone put it in a post or a template on purpose or by accident,
 *    and either way it should be a decision rather than something nobody
 *    noticed.
 *
 * Event-handler attributes and unhashed inline scripts are check-csp-hash's
 * job and are not repeated here.
 *
 * Usage: node scripts-ci/check-output-safety.mjs [dir]   (after npm run build)
 *        dir defaults to dist/public
 */

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";

const DIST = path.resolve(process.argv[2] ?? "dist/public");

if (!existsSync(DIST)) {
  console.error(`\nFAIL  ${path.relative(process.cwd(), DIST)} not found. Run "npm run build" first.\n`);
  process.exit(1);
}

function* htmlFiles(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* htmlFiles(full);
    else if (name.endsWith(".html")) yield full;
  }
}

const LD_BLOCK = /<script\s+type="application\/ld\+json"\s*>([\s\S]*?)<\/script>/gi;
/** A start tag and its attribute text. Text between tags never matches: code samples
 *  escape "<", so a quoted href="javascript:..." in a post is not inside a tag. Quoted
 *  values are consumed whole, so a ">" inside one (title=">") does not end the tag early
 *  and hide the attributes after it. */
const TAG = /<([a-zA-Z][\w:-]*)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
const URL_ATTR = /\s(href|src|action|formaction|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/gi;
const BAD_SCHEME = /^[\x00-\x20]*(?:(?:javascript|vbscript):|data:text\/html)/i;
const BAD_ELEMENT = /<(iframe|object|embed|form|base)[\s>/]/gi;

/**
 * What a browser would make of an attribute value: decode the entities an
 * attacker would use to hide a scheme, then drop ASCII tab, carriage return and
 * line feed wherever they sit. The URL parser removes those anywhere in the
 * string, so java&#x09;script:alert(1) is a javascript: URL, while a test that
 * only forgives whitespace at the front would call it clean.
 */
const normalize = (s) =>
  s
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;|&newline;/gi, "")
    .replace(/[\t\n\r]/g, "");

const problems = [];
let pages = 0;
let blocks = 0;
let urls = 0;

for (const file of htmlFiles(DIST)) {
  pages += 1;
  const rel = path.relative(DIST, file);
  const html = readFileSync(file, "utf8");

  for (const m of html.matchAll(LD_BLOCK)) {
    blocks += 1;
    const body = m[1];
    if (body.includes("<")) {
      problems.push(`${rel}: a JSON-LD block contains a raw "<" (use ldJson in script/prerender.ts)`);
    }
    try {
      JSON.parse(body);
    } catch (err) {
      problems.push(`${rel}: a JSON-LD block is not valid JSON (${err.message})`);
    }
  }

  for (const tag of html.matchAll(TAG)) {
    for (const m of tag[2].matchAll(URL_ATTR)) {
      urls += 1;
      const value = normalize(m[2] ?? m[3] ?? m[4] ?? "");
      if (BAD_SCHEME.test(value)) {
        problems.push(`${rel}: ${m[1]}="${value.slice(0, 60)}" is a script-capable URL`);
      }
    }
  }

  const seen = new Set();
  for (const m of html.matchAll(BAD_ELEMENT)) {
    const tag = m[1].toLowerCase();
    if (seen.has(tag)) continue;
    seen.add(tag);
    problems.push(`${rel}: contains a real <${tag}> element`);
  }
}

if (pages === 0) {
  console.error(`\nFAIL  no .html files under ${path.relative(process.cwd(), DIST)}\n`);
  process.exit(1);
}

if (problems.length > 0) {
  console.error(`\nFAIL  ${problems.length} problem(s) in the built HTML:\n`);
  for (const p of problems.slice(0, 40)) console.error(`  ${p}`);
  if (problems.length > 40) console.error(`  ... and ${problems.length - 40} more`);
  console.error("");
  process.exit(1);
}

console.log(
  `Checked ${pages} pages: ${blocks} JSON-LD blocks, ${urls} URL attributes.\n\n` +
    "OK  every JSON-LD block is valid JSON with no raw \"<\", no URL attribute carries a\n" +
    "    script-capable scheme, and no iframe, object, embed, form or base element exists.",
);
