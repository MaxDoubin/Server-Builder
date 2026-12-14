import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile } from "fs/promises";
import { execSync } from "child_process";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "cors",
  "date-fns",
  "express",
  "express-rate-limit",
  "jsonwebtoken",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "stripe",
  "uuid",
  "xlsx",
  "zod",
];

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  // The archive round trips. Markdown edits go up into the source first,
  // then the source comes back down into markdown and the metadata index.
  // Without the first half, editing the file that actually holds the article
  // is silently undone by the second half, which is exactly what happened.
  console.log("syncing post bodies...");
  const { syncPostBodies } = await import("./syncPostBodies.ts");
  await syncPostBodies();

  // Regenerate before Vite runs, so an edit to blogPosts.source.ts cannot
  // ship with a stale index or a missing body.
  console.log("generating post index...");
  execSync("npx tsx script/generatePostIndex.ts", { stdio: "inherit" });

  console.log("building client...");
  await viteBuild();

  // After Vite, never before: Vite empties dist/public as it starts, and
  // this writes into it. It is its own esbuild run and shares no chunk with
  // the app, so nothing the client build produced changes.
  console.log("building CTF rack scene...");
  const { buildCtfScene } = await import("./buildCtfScene.ts");
  await buildCtfScene();

  // Last thing that touches dist/public/sctactf: its version covers every file in it,
  // scene.js included, so an open CTF page knows when a newer one has gone live.
  console.log("stamping CTF version...");
  const { stampCtfVersion } = await import("./stampCtfVersion.ts");
  await stampCtfVersion();

  console.log("prerendering pages for SEO...");
  execSync("npx tsx script/prerender.ts", { stdio: "inherit" });

  console.log("building data pack...");
  const { generateDataPack } = await import("./generateDataPack.ts");
  await generateDataPack();

  console.log("building search index...");
  const { generateSearchIndex } = await import("./generateSearchIndex.ts");
  await generateSearchIndex();

  console.log("building llms.txt...");
  const { generateLlmsTxt } = await import("./generateLlmsTxt.ts");
  await generateLlmsTxt();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
