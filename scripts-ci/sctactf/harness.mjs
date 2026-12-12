// A local stand-in for Cloudflare Pages, for the CTF at /sctactf.
//
// It runs the real Pages Function (functions/api/sctactf/[[path]].js) over a D1 shim backed
// by node:sqlite, with a caches.default shim that honors max-age the way the edge cache
// does, and it serves the static page behind the site's real Content-Security-Policy.
// The API tests run against it (scripts-ci/check-sctactf-api.mjs), and it is also the
// quickest way to try the CTF on your own computer:
//
//   node scripts-ci/sctactf/harness.mjs 8799
//   then open http://127.0.0.1:8799/ctf   (the admin code is printed when it starts)
//
// Needs Node 22.13 or newer for node:sqlite. Nothing here is deployed. The database lives
// in memory and is gone when the process stops.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(here, "../..");
export const TEST_ADMIN_KEY = "correct horse battery staple 42";
let instances = 0;

/** One comparable line per table: its columns with type, null rule, default and key. */
export function shapeOf(sqlite) {
  const out = {};
  for (const { name } of sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    out[name] = sqlite.prepare(`SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('${name}')`).all()
      .map((c) => `${c.name}|${c.type}|${c.nn}|${c.d}|${c.pk}`).sort().join(";");
  }
  out["(indexes)"] = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((x) => x.name).join(",");
  return out;
}

/**
 * schema: "file" loads sctactf/schema.sql, "none" starts empty (the Function must build
 * everything itself), anything else is a path to a .sql file to load, for example the
 * shape an older release created. adminKey: undefined leaves the secret unset.
 */
export async function start({ port = 0, root = REPO, schema = "file", seed = false, adminKey = TEST_ADMIN_KEY, sceneJs = process.env.SCENE_JS } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  const schemaFile = schema === "none" ? null : schema === "file" ? path.join(root, "sctactf/schema.sql") : schema;
  if (schemaFile) sqlite.exec(fs.readFileSync(schemaFile, "utf8"));
  if (seed) sqlite.exec(fs.readFileSync(path.join(root, "sctactf/seed.sql"), "utf8"));

  let queries = 0;   // statements
  let trips = 0;     // round trips: what Cloudflare counts against its per-request allowance
  // Each D1 call is a network round trip in production. Yield to the event loop the same
  // way, so two requests in flight really do interleave between their statements. That is
  // what lets the tests catch a check-then-write race.
  const tick = () => new Promise((r) => setTimeout(r, 1 + Math.random() * 3));
  function stmt(sql, args = []) {
    const run = () => {
      queries++;
      const st = sqlite.prepare(sql);
      if (/^\s*(select|with)/i.test(sql)) return { results: st.all(...args), meta: { changes: 0 } };
      const info = st.run(...args);
      return { results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    };
    return {
      bind: (...a) => stmt(sql, a),
      first: async () => { trips++; await tick(); return run().results[0] ?? null; },
      all: async () => { trips++; await tick(); return run(); },
      run: async () => { trips++; await tick(); return run(); },
      _run: run,
    };
  }
  const db = {
    prepare: (sql) => stmt(sql),
    // A batch is one round trip and one transaction: all of it lands, or none of it.
    batch: async (list) => {
      trips++; await tick();
      sqlite.exec("BEGIN");
      try { const out = list.map((s) => s._run()); sqlite.exec("COMMIT"); return out; }
      catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    },
  };

  // caches.default, honoring max-age like the edge cache does. The Function reads the
  // global, so only one harness can be running in a process at a time.
  const store = new Map();
  globalThis.caches = {
    default: {
      async match(req) {
        const hit = store.get(req.url);
        if (!hit || Date.now() > hit.until) return undefined;
        return new Response(hit.body, { headers: hit.headers });
      },
      async put(req, res) {
        const m = /max-age=(\d+)/.exec(res.headers.get("cache-control") || "");
        store.set(req.url, { body: await res.text(), headers: [...res.headers], until: Date.now() + (m ? Number(m[1]) * 1000 : 0) });
      },
    },
  };

  // A fresh copy of the module each time, so its per-isolate state (the schema check)
  // starts over, exactly as it does when Cloudflare starts a new isolate.
  const fnUrl = pathToFileURL(path.join(root, "functions/api/sctactf/[[path]].js")).href + `?instance=${++instances}-${Date.now()}`;
  const { onRequest } = await import(fnUrl);

  // The live site's policy for /*, copied from client/public/_headers.
  const csp = /Content-Security-Policy:\s*(.+)/.exec(fs.readFileSync(path.join(root, "client/public/_headers"), "utf8"))[1].trim();
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
  const env = { CTF_DB: db };
  if (adminKey !== undefined) env.ADMIN_KEY = adminKey;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${server.address().port}`);
    try {
      // Test hooks. They exist only here, never on the real site.
      if (url.pathname === "/__queries") { res.end(`${queries} ${trips}`); return; }
      if (url.pathname === "/__flush") { store.clear(); res.end("ok"); return; }
      if (url.pathname === "/__sql") {
        const chunks = []; for await (const c of req) chunks.push(c);
        const sql = Buffer.concat(chunks).toString();
        const st = sqlite.prepare(sql);
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(/^\s*select/i.test(sql) ? st.all() : st.run()));
        return;
      }
      if (url.pathname.startsWith("/api/sctactf/")) {
        const chunks = []; for await (const c of req) chunks.push(c);
        const body = Buffer.concat(chunks);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
        if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", headers.get("x-test-ip") || "203.0.113.7");
        const request = new Request(url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
        const pending = [];
        const out = await onRequest({
          request, env,
          params: { path: url.pathname.slice("/api/sctactf/".length).split("/").filter(Boolean) },
          waitUntil: (p) => pending.push(p),
        });
        await Promise.all(pending);
        res.statusCode = out.status;
        out.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await out.arrayBuffer()));
        return;
      }
      if (url.pathname === "/sctactf" || url.pathname === "/ctf" || url.pathname === "/ctf/") {
        res.statusCode = 301; res.setHeader("location", "/sctactf/"); res.end(); return;
      }
      // scene.js is a build output, not a file in client/public. Serve the built one if
      // there is one, or a stand-in named by SCENE_JS, else 404 like a failed download.
      if (url.pathname === "/sctactf/scene.js") {
        const built = path.join(root, "dist/public/sctactf/scene.js");
        const pick = sceneJs || (fs.existsSync(built) ? built : null);
        if (!pick) { res.statusCode = 404; res.end("no scene"); return; }
        res.setHeader("content-type", "text/javascript; charset=utf-8");
        res.setHeader("content-security-policy", csp);
        res.end(fs.readFileSync(pick));
        return;
      }
      if (url.pathname.startsWith("/sctactf/")) {
        const rel = url.pathname === "/sctactf/" ? "index.html" : url.pathname.slice("/sctactf/".length);
        const dir = path.join(root, "client/public/sctactf");
        const file = path.join(dir, path.normalize(rel));
        if (!file.startsWith(dir + path.sep)) { res.statusCode = 404; res.end("not found"); return; }
        const data = fs.readFileSync(file);
        res.setHeader("content-type", types[path.extname(file)] || "application/octet-stream");
        res.setHeader("content-security-policy", csp);
        res.setHeader("cache-control", "no-store");
        res.end(data);
        return;
      }
      res.statusCode = 404; res.end("not found");
    } catch (e) {
      res.statusCode = e && e.code === "ENOENT" ? 404 : 500;
      res.end(res.statusCode === 404 ? "not found" : String((e && e.stack) || e));
    }
  });
  await new Promise((ok, no) => { server.once("error", no); server.listen(port, "127.0.0.1", ok); });
  const at = server.address().port;
  return {
    port: at,
    base: `http://127.0.0.1:${at}`,
    sqlite,
    close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok()); }),
  };
}

// Run directly: node scripts-ci/sctactf/harness.mjs [port] [root]
// SCHEMA=none or SCHEMA=<file.sql> picks the starting database, SEED=1 loads sctactf/seed.sql,
// ADMIN_KEY=- leaves the admin secret unset.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const h = await start({
    port: Number(process.argv[2] || 8799),
    root: process.argv[3] ? path.resolve(process.argv[3]) : REPO,
    schema: process.env.SCHEMA || "file",
    seed: Boolean(process.env.SEED),
    adminKey: process.env.ADMIN_KEY === "-" ? undefined : process.env.ADMIN_KEY || TEST_ADMIN_KEY,
  });
  console.log(`CTF harness on ${h.base}/ctf   admin code: ${process.env.ADMIN_KEY === "-" ? "(none)" : process.env.ADMIN_KEY || TEST_ADMIN_KEY}`);
}
