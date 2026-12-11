# SCTA CTF

Serves `maxdoubin.com/sctactf` (and the short alias `/ctf`): a capture-the-flag board for
a class period. The page opens on one box that asks for a code. Nothing about the event is
shown, or sent, until a code is accepted.

## The three codes

| Code | Who gets it | What it opens |
|---|---|---|
| **Team join code** | every device on a team | the scoreboard, the challenges, flag submission, renaming the team |
| **Dashboard code** | the projector, or anyone who should only watch | the big leaderboard and nothing else |
| **Admin code** | the organiser | every code, every flag, every solve and wrong guess, and every setting |

Team and dashboard codes are six characters, made by the server, and listed in the Admin
tab. The organiser can replace one (which signs out every device that used it) or set a
custom one of 5 to 12 letters and digits. The admin code is not stored in the database at
all: it is the `ADMIN_KEY` secret on the Cloudflare Pages project.

A team or dashboard code is remembered by the browser that typed it. The admin code is
kept for the tab only and is gone when the tab closes. **Leave** forgets the code and
empties the page.

## Where the pieces live

| Path | What it is |
|---|---|
| `client/public/sctactf/index.html` | the page; Vite copies `client/public` to `dist/public` untouched |
| `client/public/sctactf/app.js` | its script, deliberately a separate file (see below) |
| `functions/api/sctactf/[[path]].js` | the API, a Pages Function on the same origin |
| `sctactf/schema.sql` | D1 tables, plus a one-click placeholder challenge worth one point |
| `sctactf/seed.sql` | optional example data. Its codes and flags are public: never load it for a real event |

## Setup outside this repo

All of this is in the Cloudflare dashboard. Nothing here needs a terminal.

1. **Create the database.** Storage & databases, D1 SQL database, Create. Name it `sctactf`.
2. **Create the tables.** Open the database, Console, paste the whole of
   `sctactf/schema.sql`, Execute. It is safe to run again later.
3. **Bind it.** Workers & Pages, the Pages project, Settings, Bindings, Add, D1 database.
   Variable name **`CTF_DB`**, database `sctactf`. Do it for Production and for Preview.
4. **Set the admin code.** Same Settings page, Variables and Secrets, Add. Type **Secret**,
   name **`ADMIN_KEY`**, value a long passphrase that nobody could guess. Production and
   Preview.
5. **Redeploy.** Bindings and secrets only reach a deployment made after they were saved.

Then open `/ctf`, type the admin code, add teams and a dashboard, and hand out the codes.

## The script must stay external

`client/public/_headers` sends a Content-Security-Policy for `/*` whose `script-src` has no
`'unsafe-inline'`, so an inline `<script>` on this page would be blocked and `/sctactf`
would render as a styled but dead shell. Keeping the code in `app.js` means `'self'` covers
it. **Do not inline it.** The page builds everything with `textContent` and DOM calls, so a
team name or challenge description can never run as markup.

## Design notes

**Nothing is public.** `/state` needs a team or dashboard code and `/admin/*` needs the
admin code. Flags are compared inside the Function and are only ever sent to the admin.
Codes are only ever sent to the admin.

**Guessing is throttled per network.** Every route that tests a code goes through one
function. A wrong code is recorded against a salted hash of the caller's IP (never the
address), and after 100 wrong codes in ten minutes that network gets `429` for any new
code, right or wrong, until the window passes. The limit is generous because a whole class
usually shares one school IP. Wrong flags have their own limit: 5 per team per challenge
per minute.

**Devices that are already in are not throttled.** `/enter` hands back a token: an HMAC of
the code under a random secret that the first successful entry creates in D1 and that
never leaves it.
A request carrying the right token for its code is not a guess, so it skips the throttle.
One student hammering wrong codes can therefore stop new devices on that network joining
for a few minutes, but cannot freeze the teams that are playing or the organiser who is
already signed in. A token is useless without its code and cannot be forged without the
secret.

**The state payload is edge-cached for 2 seconds, behind the code check.** The check is
four small indexed lookups in one round trip; the four-table read that builds the board
happens about once every 2 seconds however many devices are polling. A change the admin
makes can therefore take up to 2 seconds to show on other screens.

**The page only re-renders when the data changed**, and puts half-typed text back when it
does, so a poll never eats a flag someone is typing.

**Polling is gentle.** Teams poll every 6 seconds (their own solves come straight back in
the submit reply), the dashboard every 3, the admin every 4, and a hidden tab not at all.
Thirty team devices for a 50-minute period is roughly 15,000 Function requests, against a
free-plan allowance of 100,000 a day.

## Limits worth knowing

- A team is whoever holds its code. A student who learns another team's code can submit
  as them and rename them. Replace the code from the Admin tab if that happens. Fine for
  a classroom, not something to hang a grade on.
- Anyone with the `ADMIN_KEY` can read every flag and every code. Use a long passphrase,
  and type it on a screen that is not being projected (the box masks it by default).
- Custom codes are as guessable as you make them. `TEAM1` will be tried.
- The free plan's daily allowances (Function requests, D1 rows written) are shared with
  whatever else the account runs. Someone outside the class who floods the API from many
  networks could use them up for the day. A Cloudflare rate-limiting rule on
  `/api/sctactf/` is the fix if that ever matters.
