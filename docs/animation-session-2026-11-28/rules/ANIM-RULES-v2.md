# Rules for every animation agent, second wave (read fully before starting)

You work on maxdoubin.com (React 18, Vite, TypeScript, Tailwind, three 0.160 via @react-three/fiber 8 and drei 9, framer-motion 11, gsap 3, Cloudflare Pages). Repo: MaxDoubin/Server-Builder on GitHub, base branch `main`. The owner will look at each PR's Cloudflare preview and pick what to merge. Read ALSO `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/ANIM-RULES.md` (first-wave rules: engineering, gating, bundle budget, verification). Where the two files conflict, THIS file wins.

## 1. The owner's taste bar (the most important section)

The owner threw out animations that "look like AI slop", for example a power-failover scene full of floating captions. Their words: "get rid of the sloppy ones that look like AI slop, like the power one with words". They liked: the real Dell R760 exploded view (engineering drawing quality), link bring-up lighting up every rack, an animation that looks cinematic and deliberate. So:

- Slop is: floating captions, legends, tag chips and stat boxes on a canvas; generic glow blobs; neon on near-black with a lone accent; symmetric clutter; fake data and invented numbers; text that explains what the picture should show; motion with no purpose; everything pulsing at once.
- Quality is: restraint, real geometry and real protocol facts, one idea per animation, motion with a reason (cause then effect), easing that feels physical, strong composition, a still frame that already looks good, type used sparingly and typeset like the rest of the site (never a floating legend).
- Words on a figure are allowed only where the technical content cannot be read without them (for example the packet names SYN, SYN-ACK, ACK on a TCP diagram, or the state names of an OSPF adjacency). Keep them few, small, aligned to the geometry, and use the site's own type and color tokens. Put explanation in the post copy or a normal `<figcaption>`, not on the canvas. No legend boxes, no 'illustrative' disclaimers drawn inside the canvas.
- Before you open a PR, look at your frames as a design critic: would a good designer call any of it slop? If yes, cut it. A smaller, cleaner animation beats a busy one. Put your honest self-critique in the PR body.

## 2. It must work without the rendering tools (hard requirement)

The owner: "make it so that even if a browser does not have all the rendering tools it can still do my animations." Tiers, best to worst: WebGL 2, WebGL 1, Canvas 2D, SVG/CSS, a static image. Rules:

- Prefer Canvas 2D, SVG or CSS for anything that does not need real 3D. They work in every browser, cost little, and screenshot cheaply here. A 2D animation needs NO WebGL at all.
- If you do use WebGL: never assume it exists. Gate on capability (WebGL 1 compatible shaders unless you gate on `gl.capabilities.isWebGL2`; no `texelFetch`, no `fwidth` without the derivatives extension), survive `webglcontextcreationfailed` and `webglcontextlost` (error boundary), and when it is unavailable show a real fallback (the existing static fallback, an SVG/Canvas 2D version, or a poster frame), never a blank canvas, never a crash, never a console error loop.
- Another agent is building the shared capability module on a branch `claude/render-capability`. If it is already on `origin` when you start, use it. If not, do not wait: keep your own check tiny and local, and note in the PR where it should call the shared module later.
- Also handle: no `IntersectionObserver`, no `ResizeObserver` (guard and degrade), `prefers-reduced-motion` (show the settled, good-looking final frame; no motion), Save-Data and slow connections (no heavy assets), `prefers-color-scheme` light AND dark (use the site's theme tokens, the CI gates `check-themed-colors`, `check-contrast`, `check-css-tokens` enforce this).
- PROVE it: run your page in Chromium with WebGL disabled and show what a visitor sees. This exact launch works on this box and was verified to leave Canvas 2D working and WebGL off: `chromium.launch({ args: ['--disable-webgl', '--disable-3d-apis'] })`. A second working variant is `['--disable-gpu', '--disable-software-rasterizer']`. The software-WebGL launch for normal captures is `['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']`. Capture desktop 1440x900 and phone 390x844 for: normal, WebGL off, reduced motion. Put these in your contact sheet.

## 3. The box: 4 CPUs, no GPU, shared by about 20 agents, tight disk

- Disk: each worktree is about 400 MB. NEVER run `npm install` in your worktree. Link the shared modules once: `ln -s /home/user/Server-Builder/node_modules node_modules` (git-ignored). Delete `dist/` and any build output when you are done. Keep scratch files, logs and screenshots in the scratchpad directory `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/<your-name>/`, not in the repo, and keep screenshots small (1x scale for your own checks).
- Queue heavy work through the slot script so the machine is not flattened:
  - Every `npm run build`: `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/tools/with-slot.sh build 2 -- npm run build`
  - Every Chromium capture run (one node script that opens a browser, takes its shots and closes): `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/tools/with-slot.sh browser 2 -- node your-capture.js`
  It waits for a free slot (2 builds and 2 browsers at a time across all agents) and prints how long it waited. Waiting is normal; do not work around it. Keep each browser session short: open, capture, close. Never leave a browser or dev server running.
- Dev server: use your assigned port only: `npx vite --port <PORT> --strictPort --host 127.0.0.1`, and kill it when done. Your port is given in your prompt.
- Build at most twice in total (once mid-way is fine, once final). Prefer `vite dev` for iteration. Run `tsc --noEmit` and EVERY `run:` step of `.github/workflows/ci.yml` on the FINAL commit and report the result honestly. If a gate fails because of something you did not touch, say so.
- The software WebGL renderer is slow (seconds per frame). Do not claim frame rates. For 2D work this does not matter; for 3D drive frames deterministically (a dev-only `?t=` or progress hook that compiles out of production) and step through them.

## 4. Verification for every animation (frame by frame)

- Drive the animation deterministically (a time or progress parameter you control, dev-only), capture at least 30 evenly spaced frames across the whole animation (more for long ones) at 1440x900 and at least 10 at 390x844, build contact sheets with Pillow (`/usr/bin/python3 -I` has it), and LOOK at every sheet.
- Compute adjacent-frame differences (numpy or Pillow) and investigate every spike that intended motion does not explain. Check easing at stage boundaries for velocity jumps. Check replay and scroll-back behavior.
- Accessibility: purely decorative animation is `aria-hidden`; informative animation has a text alternative (`figcaption` or visually hidden text) and any controls are keyboard operable with visible focus. Nothing flashes more than 3 times per second; no large-area flashing. Respect `prefers-reduced-motion`. No sound.
- Pause when offscreen and when the tab is hidden; dispose everything on unmount (for 3D report `renderer.info.memory` before and after).

## 5. Technical honesty

If your animation depicts a protocol or system, it must be correct. Check against primary sources (RFC text, vendor docs, kernel source, the site's own verified post) and cite them in the PR body. State what you simplified. No invented numbers. If the host post says something different from your animation, fix the animation or flag the post, never leave them contradicting each other.

## 6. Where it goes, how it is built

- Wire it into ONE natural place behind a clear on/off constant in one place. Nothing may load eagerly: ALL new code and data lives in a lazy chunk (`lazy()` or dynamic import), entry bundle delta must be 0 bytes (the ENTRY budget is 690 KB and the actual is 687.7 KB, so there is almost no headroom; `scripts-ci/check-bundle-budget.mjs` enforces it). Look at how the first wave did it. Spine-leaf (PR #330, branch `origin/claude/anim-spine-leaf`) is the reference for a 2D figure inside a blog post (read its files with `git show origin/claude/anim-spine-leaf:<path>`); the tools (`/tools/:slug`, `client/src/pages/tools/`) are the reference for tool pages; add your own files, and keep edits to shared files minimal (one import and one registration line) because other agents edit the same registry files at the same time and the owner will reconcile.
- No new npm dependencies. No remote assets, fonts or network calls at runtime. No inline event handlers. CI bans em dashes and en dashes anywhere (including comments and copy), enforces American spelling, a dead-module check (every module must be imported by something reachable) and registered gates (`check-ci-coverage`).
- TypeScript strict, small readable modules, comments that explain why. No dead code.

## 7. Git, PR, commit rules

- Branch: the name in your prompt, created from `origin/main` (`git fetch origin main`). Commit and push WIP every 10 minutes (`git push origin HEAD:<branch>`, fast-forward only; never force-push, never rebase, never merge anything, never touch `main`). A usage limit can cut you off and unpushed work is lost.
- Open ONE PR against `main` when the work is verified (load the tool with ToolSearch `select:mcp__github__create_pull_request`). Ready for review, not a draft. Body: what it shows, where to see it (the Cloudflare preview URL pattern is `https://claude-<branch with slashes turned into hyphens>.server-builder.pages.dev`, and Cloudflare truncates long names to 28 characters after `claude-`, so confirm with the deploy comment on the PR), the switch, what is shared by import vs new, the technical sources, the fallback behavior in each tier, entry-bundle delta and lazy chunk size, what you verified and what you could NOT verify, your own honest critique. End the body with the line `https://claude.ai/code/session_017vwTXSwvFiSD7GDJKGXLig`. Do not post `@codex review` (the coordinator does). Do not merge.
- Commit trailers on every commit, exactly (use YOUR model's line):
  - `Co-Authored-By: <your model name> <noreply@anthropic.com>` where the name is `Claude Sonnet 5.5`, `Claude Opus 5.5` or `Claude Fable 5.2`
  - `Claude-Session: https://claude.ai/code/session_017vwTXSwvFiSD7GDJKGXLig`
- Time box: about 60 minutes of wall clock excluding time spent waiting for build/browser slots.

## 8. Reporting

Final message ONLY a JSON object: `{"name","branch","prUrl","whereToSeeIt","switch","tiers":{"webgl2":"...","webgl1":"...","canvas2d":"...","none":"..."},"entryClosureDeltaBytes","lazyChunkKB","framesReviewed":n,"maxAdjacentFrameDelta","reducedMotionOk":bool,"webglOffOk":bool,"offscreenPauseOk":bool,"gatesRun":"summary","contactSheet":"absolute path","couldNotVerify":[...],"honestCritique":"2 or 3 sentences: is it striking or slop, what is weak, what you would change"}`.
