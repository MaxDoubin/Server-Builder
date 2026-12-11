# SCTA CTF scoreboard

Serves `maxdoubin.com/sctactf`: a live capture-the-flag board where teams join with a
code, submit flags, and watch the standings move. Built for a class period.

## Where the pieces live

| Path | What it is |
|---|---|
| `client/public/sctactf/index.html` | the page; Vite copies `client/public` to `dist/public` untouched |
| `client/public/sctactf/app.js` | its script, deliberately a separate file (see below) |
| `functions/api/sctactf/[[path]].js` | the API, a Pages Function on the same origin |
| `sctactf/schema.sql` | D1 tables |
| `sctactf/seed.sql` | optional example teams and challenges |

## The script must stay external

`client/public/_headers` sends, for `/*`:

```
script-src 'self' 'wasm-unsafe-eval' 'sha256-...' https://static.cloudflareinsights.com
```

There is no `'unsafe-inline'`, so an inline `<script>` on this page would be blocked and
`/sctactf` would render as a styled but completely dead shell. Keeping the code in
`app.js` means `'self'` covers it. **Do not inline it.**

Nothing else in the policy needs changing. `connect-src 'self'` already covers the API
because it is same-origin, `style-src` allows the inline styles and Google Fonts, and
`font-src` allows fonts.gstatic.com. This was checked by serving the page locally behind
a copy of the live policy and confirming no CSP violations.

## Setup outside this repo

1. `wrangler d1 create sctactf`, then run `sctactf/schema.sql` against it with
   `wrangler d1 execute sctactf --remote --file=sctactf/schema.sql`.
2. Bind it to the Pages project as **`CTF_DB`** (Settings, Bindings).
3. Set an **`ADMIN_KEY`** secret. That passphrase unlocks the Admin tab. Without it the
   tab stays locked and says so.

## Design notes

**Flags never reach the browser.** They live in the `challenges` table and are compared
inside the Function. The public `/state` response has no flag field at all. Wrong guesses
are rate limited server-side to 5 per team per challenge per minute.

**`/state` is edge-cached for 2 seconds**, and this is load-bearing rather than a
micro-optimisation. The page polls it, so without the cache D1 row reads scale with the
number of students and one 30-student period would nearly exhaust the 5,000,000 daily
free-tier row reads. With it, D1 is read about once every 2 seconds regardless of how
many people are watching: roughly 180,000 rows per period.

**The page only re-renders when the data actually changed.** A poll usually returns what
we already have, and redrawing then would throw away a half-typed flag. Drafts, focus and
caret position are also restored across the redraws that do happen.

## Limits worth knowing

Team identity is the join code and nothing else, so a student who learns another team's
code can submit as them. Fine for a classroom, not something to hang a grade on. Anyone
with the `ADMIN_KEY` can read every flag.
