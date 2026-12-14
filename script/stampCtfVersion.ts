/**
 * Gives each published copy of the CTF page (dist/public/sctactf) a version of its own, so
 * a page that is already open can tell that a newer one has gone live and refresh itself
 * with a countdown instead of carrying on with old code (see client/public/sctactf/js/update.js).
 *
 * The version is a hash of every file in the folder, so it changes exactly when something
 * the browser loads changes, and a release that touches nothing here reloads nobody. It is
 * written twice: into index.html (data-build on <html>, what the open page was loaded as)
 * and into version.json (what is live now, which open pages check every half minute).
 *
 * The version also goes on the address of every stylesheet and script the page loads
 * (css/base.css?v=..., js/core.js?v=...). The site's Cloudflare settings let a browser keep
 * a script or stylesheet for four hours without asking, while the page itself is always
 * fetched fresh; without a new address, a reload in those four hours pairs the new page
 * with the old code. A new address per release means a reload always gets the release.
 *
 * Runs after the rack scene is built, because scene.js is one of the files it covers.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const DIR = path.join("dist", "public", "sctactf");
const PLACEHOLDER = 'data-build="dev"';

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

export async function stampCtfVersion(): Promise<string> {
  const files = (await walk(DIR))
    .filter((f) => path.basename(f) !== "version.json")
    .sort();
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(path.relative(DIR, file).split(path.sep).join("/"));
    hash.update("\0");
    hash.update(await readFile(file));
    hash.update("\0");
  }
  const version = hash.digest("hex").slice(0, 16);

  const index = path.join(DIR, "index.html");
  const html = await readFile(index, "utf8");
  if (!html.includes(PLACEHOLDER)) {
    throw new Error(`${index} has no ${PLACEHOLDER} to stamp. The update check would never fire.`);
  }
  let stamped = html.replace(PLACEHOLDER, `data-build="${version}"`);
  let assets = 0;
  stamped = stamped.replace(/(<link rel="stylesheet" href="css\/[\w.-]+\.css)(")/g, (_m, a, b) => { assets++; return `${a}?v=${version}${b}`; });
  stamped = stamped.replace(/(<script src="js\/[\w.-]+\.js)(")/g, (_m, a, b) => { assets++; return `${a}?v=${version}${b}`; });
  if (assets < 2) throw new Error(`${index}: found only ${assets} stylesheets and scripts to stamp.`);
  await writeFile(index, stamped);
  await writeFile(path.join(DIR, "version.json"), JSON.stringify({ v: version }) + "\n");
  console.log(`  CTF version ${version} (${files.length} files, ${assets} addresses stamped)`);
  return version;
}
