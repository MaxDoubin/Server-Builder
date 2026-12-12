/**
 * Builds the CTF page's 3D rack as one classic script.
 *
 * The CTF page (client/public/sctactf) is static HTML with no bundler behind
 * it and a CSP that only runs same-origin script files, so it cannot import
 * the home page's rack. This bundles the same rack parts, with React, fiber
 * and the part of three.js they need, into dist/public/sctactf/scene.js,
 * which the page loads with an ordinary script tag and reaches through
 * window.SctaRack.
 *
 * It is a separate esbuild run, not a Vite entry, on purpose: nothing here
 * shares a chunk with the app, so the app's bundles and their budget do not
 * move. Vite empties dist/public before it writes, so this has to run after
 * the client build; script/build.ts calls it there.
 *
 * Usage: npx tsx script/buildCtfScene.ts
 */
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "fs/promises";
import { createRequire } from "module";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { gzipSync } from "zlib";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "client", "src");
const ENTRY = path.join(SRC, "sctactf", "scene.tsx");
const CATALOG = path.join(SRC, "sctactf", "catalog.ts");
const OUT = path.join(ROOT, "dist", "public", "sctactf", "scene.js");

/** The lowercase JSX tags in a file: for fiber, each one names a three.js class. */
function threeTags(file: string, source: string): string[] {
  const tags: string[] = [];
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.ES2020, false, ts.ScriptKind.TSX);
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(tree);
      if (/^[a-z]/.test(name)) tags.push(name);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return tags;
}

export async function buildCtfScene() {
  // react-reconciler and fiber each install their own copy of scheduler,
  // the same version. Point both at one so the bundle carries it once.
  const scheduler = createRequire(
    createRequire(ENTRY).resolve("@react-three/fiber"),
  ).resolve("scheduler");

  const result = await build({
    entryPoints: [ENTRY],
    outfile: OUT,
    absWorkingDir: ROOT,
    bundle: true,
    minify: true,
    format: "iife",
    platform: "browser",
    target: "es2020",
    jsx: "automatic",
    alias: {
      "@": SRC,
      scheduler,
    },
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    metafile: true,
    // Held in memory until the check below has passed, so a failed build
    // never leaves a bundle behind that would throw in the browser.
    write: false,
    logLevel: "warning",
  });

  // The scene registers a short list of three.js classes with fiber instead
  // of the whole namespace (see client/src/sctactf/catalog.ts). A rack part
  // that starts using a class outside that list still works on the home
  // page and would only fail here in a browser, at render time, with the
  // CTF page losing its rack. Catch it now instead.
  const { CATALOG: registered } = (await import(pathToFileURL(CATALOG).href)) as {
    CATALOG: Record<string, unknown>;
  };
  const missing = new Map<string, string>();
  for (const input of Object.keys(result.metafile.inputs)) {
    if (!input.endsWith(".tsx") || input.includes("node_modules")) continue;
    const source = await readFile(path.join(ROOT, input), "utf8");
    for (const tag of threeTags(input, source)) {
      const name = tag[0].toUpperCase() + tag.slice(1);
      if (tag !== "primitive" && !(name in registered) && !missing.has(name)) {
        missing.set(name, input);
      }
    }
  }
  if (!("ColorManagement" in registered)) missing.set("ColorManagement", "fiber itself");
  if (missing.size > 0) {
    const lines = [...missing].map(([name, file]) => `  ${name} (used in ${file})`);
    throw new Error(
      `The CTF rack scene uses three.js classes it does not register:\n${lines.join("\n")}\n` +
        "Add them to CATALOG in client/src/sctactf/catalog.ts.",
    );
  }

  const bytes = result.outputFiles[0].contents;
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, bytes);
  const gzipBytes = gzipSync(bytes).length;
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  console.log(
    `  ${path.relative(ROOT, OUT)}  ${kb(bytes.length)} minified, ${kb(gzipBytes)} gzipped`,
  );
  return { file: OUT, bytes: bytes.length, gzipBytes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  buildCtfScene().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
