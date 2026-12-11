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
 *    javascript:, vbscript: and data:text/html in href, src, action,
 *    formaction or xlink:href. The value is read the way a browser reads it:
 *    entities decoded, then ASCII tab, CR and LF removed wherever they sit
 *    (java&#x09;script: is a javascript: URL), then leading control characters
 *    and spaces trimmed. The scheme has to be followed by its colon, so a
 *    relative link like javascript-guide.html is fine.
 *
 * 3. An element that has no business in a static page of articles.
 *
 *    iframe, object, embed, form and base. The CSP already refuses frames,
 *    objects and form posts to other origins and pins base-uri, so one of
 *    these showing up means someone put it in a post or a template on purpose
 *    or by accident, and either way it should be a decision rather than
 *    something nobody noticed.
 *
 * All three are decided on tokens, not on patterns over the raw document. The
 * tokenizer (scripts-ci/lib/html-scan.mjs) skips comments, consumes each
 * attribute value whole and treats script and style bodies as text, so none of
 * these fire on text a browser never turns into a tag: a commented-out
 * <iframe>, an example href="javascript:..." quoted inside a title attribute,
 * or a code sample (which escapes "<" anyway).
 *
 * Event-handler attributes and unhashed inline scripts are check-csp-hash's
 * job and are not repeated here.
 *
 * This is a lint, not a sanitizer. It catches the ways markup gets into a post
 * by accident and the ordinary ways of hiding a scheme; the CSP in _headers is
 * what actually refuses to run it. A gap here is a reason to extend this file,
 * not a hole in the site.
 *
 * Usage: node scripts-ci/check-output-safety.mjs [dir]   (after npm run build)
 *        dir defaults to dist/public
 */

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { scanTags } from "./lib/html-scan.mjs";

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

const URL_ATTRS = new Set(["href", "src", "action", "formaction", "xlink:href"]);
const BAD_ELEMENTS = new Set(["iframe", "object", "embed", "form", "base"]);
/**
 * A script-capable URL scheme at the start of the value, after any leading
 * control characters and spaces (the URL parser trims them). "javascript:" and
 * "vbscript:" need their colon, so a relative link such as javascript-guide.html
 * is fine. For "data:" the whitespace after the colon is allowed too: the data
 * URL processor trims whitespace around the media type, so "data: text/html,..."
 * is the same document as "data:text/html,...".
 */
const BAD_SCHEME = /^[\x00-\x20]*(?:(?:javascript|vbscript):|data:[\x00-\x20]*text\/html)/i;

/**
 * Named character references that matter when reading a URL. There is no named
 * reference for an ASCII letter or digit, so the only characters an attacker
 * can hide behind a name in "javascript:", "vbscript:" or "data:text/html" are
 * the punctuation and whitespace below (":" and "/" are the ones in those
 * schemes and media type; tab and newline are stripped by the URL parser).
 * The rest are here so that a decoded "&" or quote is not mistaken for text.
 * A name that is not in the table is left as written, which is what a browser
 * does with an unknown reference.
 */
const NAMED = {
  colon: ":", sol: "/", Tab: "\t", NewLine: "\n", period: ".", comma: ",", semi: ";",
  lpar: "(", rpar: ")", equals: "=", quest: "?", num: "#", percnt: "%", plus: "+",
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: String.fromCharCode(0xa0),
};
/** The few references a browser decodes even without the closing semicolon. */
const LEGACY = new Set(["amp", "lt", "gt", "quot", "nbsp"]);

/**
 * Decode character references once, in a single pass, as a browser does in an
 * attribute value. One pass matters: "&amp;colon;" is the text "&colon;", not a
 * colon, and decoding in several passes would turn it into one. A numeric
 * reference outside Unicode, or a surrogate, or zero, becomes U+FFFD instead of
 * throwing.
 */
function decodeEntities(s) {
  return s.replace(/&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z][A-Za-z0-9]*));?/g, (whole, hex, dec, name) => {
    if (name !== undefined) {
      const ch = NAMED[name];
      return ch !== undefined && (whole.endsWith(";") || LEGACY.has(name)) ? ch : whole;
    }
    const cp = hex !== undefined ? parseInt(hex, 16) : parseInt(dec, 10);
    return cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)
      ? String.fromCharCode(0xfffd)
      : String.fromCodePoint(cp);
  });
}

/**
 * What a browser would make of an attribute value: decode the character
 * references, then drop ASCII tab, carriage return and line feed wherever they
 * sit. The URL parser removes those anywhere in the string, so
 * java&#x09;script:alert(1) is a javascript: URL, while a test that only
 * forgives whitespace at the front would call it clean.
 */
const normalize = (s) => decodeEntities(s).replace(/[\t\n\r]/g, "");

const problems = [];
let pages = 0;
let blocks = 0;
let urls = 0;

for (const file of htmlFiles(DIST)) {
  pages += 1;
  const rel = path.relative(DIST, file);
  const seen = new Set();

  for (const tag of scanTags(readFileSync(file, "utf8"))) {
    if (tag.close) continue;

    if (BAD_ELEMENTS.has(tag.name) && !seen.has(tag.name)) {
      seen.add(tag.name);
      problems.push(`${rel}: contains a real <${tag.name}> element`);
    }

    for (const attr of tag.attrs) {
      if (!URL_ATTRS.has(attr.name)) continue;
      urls += 1;
      const value = normalize(attr.value);
      if (BAD_SCHEME.test(value)) {
        problems.push(`${rel}: ${attr.name}="${value.slice(0, 60)}" is a script-capable URL`);
      }
    }

    if (tag.name === "script") {
      const type = tag.attrs.find((a) => a.name === "type")?.value.trim().toLowerCase();
      if (type === "application/ld+json") {
        blocks += 1;
        const body = tag.body ?? "";
        if (tag.unterminated) {
          problems.push(`${rel}: a JSON-LD block is never closed`);
        }
        if (body.includes("<")) {
          problems.push(`${rel}: a JSON-LD block contains a raw "<" (use ldJson in script/prerender.ts)`);
        }
        try {
          JSON.parse(body);
        } catch (err) {
          problems.push(`${rel}: a JSON-LD block is not valid JSON (${err.message})`);
        }
      }
    }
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
