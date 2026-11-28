# Rules for animation REVIEW agents (read fully before starting)

You review existing, unmerged animation PRs for maxdoubin.com (repo MaxDoubin/Server-Builder, base `main`). You are an independent critic, not the author. The owner wants an honest read on what is good, what is "AI slop", what is broken, and whether it still works in browsers that lack WebGL. You do NOT change code, push, comment on GitHub, or merge. You write a review.

Also read, for context, `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/ANIM-RULES-v2.md` sections 1 (taste bar), 2 (rendering tiers) and 3 (box limits). Those are the standards you judge against.

## What to do for each PR you are assigned

1. Understand it. Work from the main checkout read-only (`/home/user/Server-Builder`; do not edit, do not check out, do not create worktrees). `git fetch origin <branch>` then `git diff origin/main...origin/<branch> --stat` and read the new files and the shared-file edits (`git show origin/<branch>:<path>`). Read the PR body with `mcp__github__pull_request_read` (load with ToolSearch `select:mcp__github__pull_request_read`). The author's own claims are claims, not evidence.
2. Look at it. Existing contact sheets are in `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/` (names like `<name>-contact.png`, `home-unrack-*.png`, `link-bringup-v2-*.png`); Read them. Then capture your own frames from the deployed Cloudflare preview (URL given in your prompt) with Playwright in ONE short browser session per PR (and per mode): 8 to 12 frames across the animation at 1440x900 and 4 to 6 at 390x844, saved small under your own scratch folder. Software WebGL launch: `chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] })`. Run every capture through the slot script: `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/tools/with-slot.sh browser 2 -- node your-capture.js`. The renderer is slow (seconds per frame, wait for the scene to settle after each scroll). LOOK at every frame you capture.
3. Test the fallbacks on the preview, each as its own short capture: (a) WebGL disabled: `chromium.launch({ args: ['--disable-webgl', '--disable-3d-apis'] })`; (b) reduced motion: `browser.newContext({ reducedMotion: 'reduce' })`; (c) light color scheme: `colorScheme: 'light'`. Record exactly what a visitor sees, any console errors, any blank canvas, any layout breakage.
4. Judge against these criteria and give each a one-line finding with evidence (file:line, a frame you saw, a number):
   - TASTE: would a good designer call it slop? (floating captions, legends, glow blobs, clutter, motion without purpose, text that explains the picture) Is a still frame already good? Does the composition work next to the page copy?
   - CORRECTNESS: is the technical depiction right (check against primary sources yourself; say which)? Is anything invented?
   - FALLBACKS: behavior with WebGL off, WebGL 1 only (read the shaders for WebGL 2 only features: `texelFetch`, `fwidth` without derivatives, integer attributes, `#version 300 es`), reduced motion, Save-Data, light theme, phone.
   - PERFORMANCE: draw calls, per-frame allocations, offscreen and hidden-tab pause, disposal on unmount, timers or listeners left behind.
   - ACCESSIBILITY: decorative vs informative, text alternative, keyboard, flashing (3 per second limit), contrast in both themes.
   - CODE: dead code, magic numbers without why-comments, shared-file edits that will collide with other PRs, dev-only hooks left in production, anything that could break the build or another page.
   - CONFLICTS: which other open animation PRs touch the same files (list the files).
5. Verdict per PR: KEEP, FIX (list the fixes), or CUT (say why in one sentence). Rank defects: BLOCKER (broken, wrong, crashes without WebGL), IMPORTANT (clearly hurts quality), MINOR. Each defect has file:line or frame reference and a concrete fix. If you think an idea is good but the execution is slop, say what a good execution would look like.

## Output

- Write one markdown file per PR to `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/reviews/<pr-number>-<name>.md` (create the folder if needed): verdict first, then the criteria table, then ranked defects, then the frames you captured (paths).
- Final message ONLY a JSON object: `{"reviews":[{"pr":n,"name":"...","verdict":"KEEP|FIX|CUT","slopScore":"1 to 5, 5 = clearly slop","summary":"2 sentences","blockers":[...],"important":[...],"webglOff":"what a visitor sees","reducedMotion":"...","conflictsWith":[...],"reviewFile":"absolute path"}],"couldNotVerify":[...]}`.

Be blunt and specific. Praise only what you can justify. Do not soften a CUT recommendation.
