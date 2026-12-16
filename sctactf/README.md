# SCTA CTF

Serves `maxdoubin.com/sctactf` (and the short alias `/ctf`): a capture-the-flag board for
a class period. The page opens on one box that asks for a code. Nothing about the event is
shown, or sent, until a code is accepted.

## The three codes

| Code | Who gets it | What it opens |
|---|---|---|
| **Team join code** | every device on a team | the scoreboard, the challenges, flag submission, renaming the team |
| **Dashboard code** | the projector, or anyone who should only watch | the big leaderboard and nothing else |
| **Admin code** | the people running the event | every code, every flag, every solve and wrong guess, and every setting |

Team and dashboard codes are six characters, made by the server, and listed in the Admin
tab. An admin can replace one (which signs out every device that used it) or set a custom
one of 5 to 12 letters and digits.

Admin codes come in three levels:

| Level | What it is | What it adds |
|---|---|---|
| **Owner** | the `ADMIN_KEY` secret on the Cloudflare Pages project. Never stored in the database. | everything, including making and changing super admins |
| **Super admin** | a row in `admins` with `super = 1` | adding, renaming, re-coding and removing ordinary admin codes |
| **Admin** | a row in `admins` | nothing beyond running the event. It cannot manage admin codes and is never sent them |

An admin code shows every flag, so a leaked one has to be revocable and must not be able to
mint more. That is why an ordinary admin cannot touch admin codes at all, and why a super
admin cannot create, change or remove a super admin, itself included. Admin codes are 8 to
24 letters and digits (generated ones are 10).

A team or dashboard code is remembered by the browser that typed it. The admin code is
kept for the tab only and is gone when the tab closes. **Leave** forgets the code and
empties the page.

## Where the pieces live

| Path | What it is |
|---|---|
| `client/public/sctactf/index.html` | the page; Vite copies `client/public` to `dist/public` untouched |
| `client/public/sctactf/js/` | its scripts, one per view, loaded in order: `core`, `board`, `dash`, `play`, `admin`, `main`. Deliberately separate files (see below) |
| `client/public/sctactf/css/` | its styles: `base.css` is the shared design system in the site's own tokens, then one file per view |
| `client/src/sctactf/` | the 3D rack, built from the home page's rack parts (`components/cinematic/rack3d`) |
| `script/buildCtfScene.ts` | bundles that into `dist/public/sctactf/scene.js` after the Vite build |
| `functions/api/sctactf/[[path]].js` | the API, a Pages Function on the same origin |
| `sctactf/schema.sql` | the D1 tables written out to read (the Function creates them itself), plus a one-click placeholder challenge worth one point |
| `scripts-ci/sctactf/` | a local stand-in for Cloudflare that runs the real Function, and the API checks that use it |
| `sctactf/seed.sql` | optional example data. Its codes and flags are public: never load it for a real event |
| `sctactf/example-challenges.json` | a starter set of challenges to import from the Admin tab and edit |

## Setup outside this repo

All of this is in the Cloudflare dashboard. Nothing here needs a terminal.

1. **Create the database.** Storage & databases, D1 SQL database, Create. Name it `sctactf`.
2. **Tables: nothing to do.** The Function creates every table the first time it runs, and
   adds columns by itself when a later release needs them. (`sctactf/schema.sql` is the same
   shape written out to read. Pasting it into the database Console still works, and also
   adds the one-click placeholder challenge.)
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
would render as a styled but dead shell. Keeping the code in files under `js/` means
`'self'` covers it. **Do not inline it.** The page builds everything with `textContent` and
DOM calls, so a team name or challenge description can never run as markup.

## The 3D rack

The rack behind the code screen and beside the dashboard is the home page's own rack: the
same frame, chassis, PDU, cable and LED parts, bundled on their own (with React, fiber and
the part of three.js they use) into `scene.js`, about 180 KB gzipped. It is a separate
esbuild run and shares no chunk with the app, so the app's bundles and their budget do not
move.

On the dashboard the rack is the leaderboard: one server per team, ranked from the top down,
each with a light in the team's colour, and lines from each server to its row.

The page never depends on it. `js/core.js` fetches `scene.js` only on the two screens that
show it, after the page is usable. It skips it on Save-Data, and on the code screen it also
skips small devices (under 4 GB or 4 cores), because every student opens that screen. Where
it is skipped, fails to load, or WebGL is missing, a line drawing of the rack stands in its
place. It renders at most 30 frames a second, not at all while hidden, and holds still under
`prefers-reduced-motion`.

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

**The board is rebuilt once per change, not once per poll.** Every write that changes what
anyone sees raises a counter in the database (the revision). Every request reads that
counter in the same round trip that checks its code, and a cached copy of the board is
reused only while the revision it was built at is still the current one. So a change shows
on the very next poll, and a room where nothing is happening costs the database one small
round trip per poll and no rebuild. A team's own part (its solves, the hints it has opened,
the guesses it has used) is cached the same way, per team and revision. The cache sits
behind the code check, and its address is derived from the secret in D1, so it cannot be
guessed. This matters on the free plan, which stops answering database queries for the
rest of the day once 5 million rows have been read: a projector left on overnight makes
about 29,000 polls, and under this scheme that is about 100,000 rows instead of several
million.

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
- Any admin code can read every flag and every team code. Use a long passphrase for
  `ADMIN_KEY`, give out admin codes sparingly, and type them on a screen that is not being
  projected (the box masks typing by default).
- Custom codes are as guessable as you make them. `TEAM1` will be tried.
- The free plan's daily allowances (Function requests, D1 rows written) are shared with
  whatever else the account runs. Someone outside the class who floods the API from many
  networks could use them up for the day. A Cloudflare rate-limiting rule on
  `/api/sctactf/` is the fix if that ever matters.

## What a challenge can be

Every option is a field on the challenge. None of them is required: a title and a flag is
still a complete challenge.

| Option | Field | What it does |
|---|---|---|
| Several answers | `flag`, one per line | any line is accepted |
| A pattern | a `flag` line starting `re:` | the whole answer must match the pattern. Follows the ignore-case setting. See below for what a pattern may contain |
| A hashed flag | a `flag` line `sha256:` and the 64-character hex SHA-256 of the flag | for a flag you were given only as a hash. Matches when the SHA-256 of exactly what was typed, trimmed at the two ends, is that hash. Case always counts. The flag itself is never stored |
| Forgiving wrapper | `lenient` | `sctf{abc}` also accepts `abc`, and a bare `abc` also accepts `flag{abc}` |
| One click | `click` | no flag: pressing the button scores it |
| Hints | `hints` | up to six, each with a cost. Opening one costs the team that many points once. Free after the team has solved the challenge |
| Links | `links` | up to eight. Only `https` addresses are kept |
| Files | Admin tab | up to five per challenge, 1 MB each, stored in the database and only sent to a team that can open the challenge. They travel as base64 inside JSON, so a browser never receives a response it could run or display |
| Opens later | `opensAt` | not on the board, and not solvable, until that time. A challenge behind one that has not opened yet waits with it |
| Locked behind another | `requires` | teams see the title but no text, links, hints or files until they have solved the other one. Hiding the one in front opens what was behind it |
| Limited guesses | `maxAttempts` | a team gets that many wrong guesses in total, then is locked out of it |
| Decaying value | `decay`, `minPoints` | worth `points` to the first solver, falling to `minPoints` once `decay` teams have it. Everyone who solved it holds the current value |
| Marked by hand | `review` | no flag: the team writes an answer (up to 2,000 characters), it waits, and an organiser accepts it or turns it down with a comment. Accepting it is the solve. A team that is turned down may write again |
| Labels | `difficulty`, `author`, `sort` | shown on the card; `sort` orders challenges within a category |

Event-wide: a **start time** (`startsAt`, no challenge is sent to anyone before it), an end
time, and a **first-blood bonus** (`firstBlood`, extra points kept by the first team to
solve each challenge). The organiser can also post short **notes** that every team and
dashboard shows.

An organiser can also give a team points or take some away by hand, with a reason that
everyone sees: a bonus for the best write-up, a penalty for sharing flags. These count in
the standings like solves do, and are frozen with them.

While the board is frozen the shared standings stand still, but a team is always told what
its own solves are really worth.

A hint's cost comes off what that one challenge is worth to the team that opened it, and
never takes it below zero. So a 100-point challenge solved after a 15-point hint scores 85
for that team and 100 for a team that did not need the hint, and no score can go negative.
The `solves` in the state reply already carry each team's own value.

### Patterns

A pattern is written like a regular expression and means what it would mean in JavaScript,
but it is not run by JavaScript's engine. That engine backtracks, and an innocent-looking
pattern such as `(a|aa)+` can take minutes on forty characters of the wrong input, with a
student's guess as the input. The Function compiles each pattern into a small state machine
that reads the guess once, so no pattern can hang, whatever a student types.

Supported: literals, `.`, `[a-z]` and `[^a-z]`, `\d` `\w` `\s` (and `\D` `\W` `\S`), groups,
`|`, and the repeats `*` `+` `?` `{n}` `{n,}` `{n,m}`. A brace that is not a repeat is just a
brace, so `re:sctf{[0-9a-f]{8}}` works as written. Not supported, and refused with a reason
when you save: backreferences, lookahead and lookbehind, `\b`, and `^` or `$` anywhere but
the two ends (the whole answer always has to match, so they are never needed).

## Loading challenges from a file

Admin, Challenges, Import takes a JSON file, and Export writes one. The file is a list of
challenges with the fields above:

```json
{
  "challenges": [
    { "title": "Caesar Salad", "category": "Crypto", "points": 50,
      "description": "Shift the letters back.\n\nWKH IODJ LV ...",
      "flags": ["sctf{roman_holiday}"], "lenient": true,
      "hints": [{ "body": "Julius used a shift of three.", "cost": 10 }] },
    { "title": "Second Course", "category": "Crypto", "points": 100,
      "flags": ["re:sctf\\{[a-z_]+\\}"], "requires": "Caesar Salad" }
  ]
}
```

`requires` names the other challenge by its title. A challenge whose title already exists
is updated in place, so the solves it has are kept, a field the file leaves out is left as
it is, and a hint whose text has not changed
stays the same hint, so teams keep what they opened and what they paid. A file whose
challenges would sit behind each other in a loop is refused. The whole file is checked before
anything is written, and it is written in one transaction: one bad entry refuses the file
and says which entry it was. A file holds up to 500 challenges and about 1.4 MB.

An exported file also carries each challenge's `id` (and `requiresId`). When a file with
ids comes back, the id decides which challenge an entry means, so two challenges may share
a title and a title may be edited in the file. An entry whose id is not in the event is a
new challenge, even if its title is already taken. A file written by hand needs no ids; it goes
by titles, and is refused with the reason if a title it names belongs to more than one
challenge.

An export of an ordinary event is one file. An event too large to come back through one
import is exported in parts (`GET /admin/export?part=2`, and the reply says how many there
are). Each part is small enough to import (in size and in number of challenges), and lists
every challenge after the one it sits behind, so importing the parts in order always works. Attachments are not part of an
export; attach them again by hand.

`sctactf/example-challenges.json` is a starter set you can import as it is: nine real
puzzles, one for each kind of option above, each with an answer that works. The API checks
load it, decode every puzzle and play it through, so it cannot go stale.

## Trying it on your own computer

```
node scripts-ci/sctactf/harness.mjs 8799
```

runs the real Function over an in-memory database and serves the page at
`http://127.0.0.1:8799/ctf`. It prints the admin code. Needs Node 22.13 or newer and
nothing installed. `node scripts-ci/check-sctactf-api.mjs` runs the API checks the same
way; CI runs them on every pull request.

## More limits

- Files live in the D1 database as text. Five files of 1 MB on each of forty challenges is
  about 270 MB of a 5 GB free allowance, so it is fine for a class and not a file server.
  Link to anything bigger.
- Hint costs and first-blood bonuses are counted at the time they happen. Changing a cost
  later does not re-charge teams that already opened the hint. Removing a hint, or the
  Refund button, gives the points back.
