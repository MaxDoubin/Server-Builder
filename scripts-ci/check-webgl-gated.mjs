#!/usr/bin/env node
/**
 * Every WebGL canvas is reached only through the render capability gate.
 *
 * Why it exists: with WebGL turned off, or only available as a software
 * rasterizer, a react-three-fiber scene does not degrade. It throws while
 * creating its context, or it renders one frame every few seconds, and the
 * visitor gets a blank box where the page's centerpiece was. Before the
 * shared module in client/src/lib/render/ existed, five of the site's seven
 * 3D pages did exactly that, and three of them downloaded three.js anyway.
 *
 * The rule: a file that mounts `<Canvas` or calls `new WebGLRenderer(` may
 * only be reachable from the app through a module that imports from
 * client/src/lib/render/ (RenderGate, WebGLBoundary or capability). This
 * builds the import graph of client/src (static imports, re-exports and
 * dynamic `import()`), then walks upward from each canvas file. Any route to
 * a module nothing imports (the app's roots) that passes no gated module is
 * a failure, printed as the chain so the fix is obvious.
 *
 * Lexical, like the other source gates: it proves the gate is on the path,
 * not that the gating module branches on it correctly. Reviews cover that.
 *
 * Usage: node scripts-ci/check-webgl-gated.mjs
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve("client/src");
const RENDER_DIR = path.join(ROOT, "lib", "render");

/**
 * Canvas files that may mount without the gate, each with its reason. Empty
 * today. An entry for a file that no longer mounts a canvas fails the gate,
 * so the list cannot quietly outlive its reasons.
 */
const ALLOWLIST = {};

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx?|mjs|js)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(full);
  }
  return out;
}

/** Blank out comments so a commented example neither imports nor mounts. */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx", "/index.js"];

function resolve(fromFile, spec) {
  let base;
  if (spec.startsWith("@/")) base = path.join(ROOT, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(fromFile), spec);
  else return null;
  for (const ext of EXTENSIONS) {
    const candidate = base + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
const CANVAS_RE = /<Canvas[\s>]|\bnew\s+(?:THREE\.)?WebGLRenderer\s*\(/;

const files = walk(ROOT);
const importers = new Map(files.map((f) => [f, new Set()]));
const gated = new Set();
const sites = [];

for (const file of files) {
  const src = stripComments(readFileSync(file, "utf8"));
  for (const match of src.matchAll(IMPORT_RE)) {
    const target = resolve(file, match[1]);
    if (!target) continue;
    importers.get(target)?.add(file);
    if (target.startsWith(RENDER_DIR + path.sep) && !file.startsWith(RENDER_DIR + path.sep)) {
      gated.add(file);
    }
  }
  if (!file.startsWith(RENDER_DIR + path.sep) && CANVAS_RE.test(src)) sites.push(file);
}

const rel = (f) => path.relative(process.cwd(), f);
const failures = [];

/** Depth-first upward walk; returns the first ungated chain to a root, or null. */
function ungatedChain(file, seen = new Set()) {
  if (gated.has(file)) return null;
  if (seen.has(file)) return null;
  seen.add(file);
  const up = importers.get(file);
  if (!up || up.size === 0) return [file];
  for (const parent of up) {
    const chain = ungatedChain(parent, seen);
    if (chain) return [file, ...chain];
  }
  return null;
}

for (const site of sites) {
  const key = rel(site);
  if (ALLOWLIST[key]) continue;
  const chain = ungatedChain(site);
  if (chain) failures.push(`${key}\n      reached ungated via: ${chain.map(rel).join(" <- ")}`);
}

const siteKeys = new Set(sites.map(rel));
for (const key of Object.keys(ALLOWLIST)) {
  if (!siteKeys.has(key)) failures.push(`${key}\n      is allowlisted but no longer mounts a canvas; remove the entry`);
}

if (failures.length) {
  console.error(`check-webgl-gated: ${failures.length} WebGL mount(s) outside the render capability gate:\n`);
  for (const f of failures) console.error(`  - ${f}`);
  console.error(
    "\n  Wrap the lazy scene in <RenderGate fallback={...}> (client/src/lib/render/RenderGate.tsx),\n" +
      "  or check useRenderCapability().tier in the module that lazy-loads it, so a browser\n" +
      "  without hardware WebGL gets a fallback instead of a blank canvas.",
  );
  process.exit(1);
}
console.log(`check-webgl-gated: ${sites.length} WebGL mount file(s), all behind the render capability gate.`);
