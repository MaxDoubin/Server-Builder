# Animation session handoff, 2026-11-28

The owner said "halt, we are done for today". Every agent was stopped, and all work was saved to GitHub branches. Nothing from this session was merged except the earlier article and tool PRs. This file says where everything is so the next session can resume without guessing.

## Important finding (affects the live site today)

With WebGL disabled, the live home page (`/`) and `/teardown` show only a full-page "Application Error" card (found by the PR #338 and #344 reviews; same on `main` and production). The fix is the branch `claude/render-capability` below. It is unfinished and unverified, but it is the highest-value thing to finish: it makes the site work in browsers that lack WebGL.

## Owner decisions made this session

- Closed by the owner as "AI slop": PR #339 (power failover, words on canvas) and PR #343 (RAID heartbeat, words on canvas). Branches `claude/anim-failover` and `claude/anim-raid-heartbeat` still exist and the PRs can be reopened.
- The owner wants the home page exploded view to BE the Teardown page's exploded view (same code, not a lookalike). In progress, see PR #344 below.
- The owner likes link bring-up and wants it on every rack (PR #345, done, review-clean).
- The owner wants animations to work in browsers without full rendering tools. Brief given to the capability branch, plus all new animations were built as 2D (Canvas 2D / SVG / CSS) so they need no WebGL.
- Open question for the owner: make the exploded machine bigger on the home page by fading the headline while it is apart? (It is about half the frame width because the headline owns the top of the screen.)
- Standing: nothing animation-related is merged until the owner picks. The owner earlier approved publishing articles/tools once CI and Codex are clean.

## Open animation PRs (all unmerged)

| PR | Branch | State |
|----|--------|-------|
| #330 spine-leaf ECMP (Canvas 2D, VXLAN post) | claude/anim-spine-leaf | Review: FIX. The figure shows the spines hashing the tenant TCP five-tuple but the post text says the underlay hashes the outer headers; canvas has decoration. See reviews/330-spine-leaf.md |
| #332 boot cascade | claude/anim-boot-cascade | Codex clean, CI green. Independent review NOT finished |
| #333 packet flow | claude/anim-packet-flow | Review: FIX (cut the standing glow; fight with #345 over who owns the cable meshes; textual conflict with #344 in ContinuousRackScene.tsx). See reviews/333-packet-flow.md |
| #334 airflow | claude/anim-airflow | Codex clean. Independent review NOT finished |
| #337 link bring-up v1 | claude/anim-link-negotiation | Review: CUT, superseded by #345 (its commits are ancestors of #345). See reviews/337-link-negotiation.md |
| #338 exploded view (Teardown) | claude/anim-exploded-view | Review: FIX. Fixes in progress (see wip branch below), NOT yet on the PR. See reviews/338-exploded-view.md |
| #341 port LED strip (footer, Canvas 2D) | claude/anim-led-matrix | Review: FIX (recommended: lazy-load the whole footer to get the entry delta to zero or negative; two robustness fixes). See reviews/341-led-matrix.md |
| #342 hall flythrough | claude/anim-flythrough | Codex clean, CI green. Independent review NOT finished. About 13,300 draw calls at the in-aisle peak |
| #344 home unrack + exploded view | claude/anim-home-unrack-explode | Review: FIX (share the Teardown rig by one hook instead of copying; delete the procedural caption chips; phones get about 3,200 draw calls: merge geometry or exclude phones; names print over the headline at p 0.56; frame-rate dependent camera lerp). Fixes NOT started on the PR. See reviews/344-home-unrack-explode.md |
| #345 link bring-up on every rack | claude/anim-link-bringup-all-racks | Codex clean, CI green. Independent review partial (captures were in progress; not written up) |

Preview URL pattern: `https://claude-<branch with slashes as hyphens>.server-builder.pages.dev`, truncated by Cloudflare to 28 characters after `claude-` (for example `claude-anim-home-unrack-expl`, `claude-anim-link-bringup-all`).

## Saved work in progress (branches on GitHub, NO PR opened yet; none was finished or verified)

Pushed at the owner's halt, as WIP commits. No PRs were opened on purpose (each PR would trigger automated review and previews).

| Branch | Head | What it is |
|--------|------|------------|
| claude/render-capability | 6b9a11e | Shared render capability layer (WebGL2/1/none, software renderer detection, error boundary), wiring into the 3D pages, and CI gate `scripts-ci/check-webgl-gated.mjs` (registered in ci.yml). Unverified |
| claude/wip-exploded-view-fixes | e4c9341 | In-progress fixes for PR #338 review (label overlap, scroll-scrub threshold, phone labels). Based on the #338 head. Not yet applied to #338 or #344 |
| claude/anim-tcp-handshake | 3dfd8ec | TCP handshake and teardown sequence diagram (Canvas 2D) |
| claude/anim-tls13-flights | 274ff55 | TLS 1.3 handshake flights |
| claude/anim-dns-recursion | 12d8fe5 | DNS recursive resolution with TTL caching |
| claude/anim-bgp-propagation | c5bb813 | BGP announce/withdraw over a small AS graph (has a test file) |
| claude/anim-ospf-adjacency | 8fcf5b4 | OSPF neighbor states and DR election |
| claude/anim-rstp-convergence | 0e8ea6b | RSTP convergence (agent had barely started; may be empty) |
| claude/anim-netfilter-hooks | 466e8af | Netfilter hook traversal (agent was running final gates; may be nearly done) |
| claude/anim-oom-pressure | b4d77c7 | Memory pressure and OOM kill |
| claude/anim-subnet-bits | ef0c5d6 | Subnet bit-boundary slider for /tools/subnet-calculator (tests passed) |
| claude/anim-cidr-numberline | dd061cc | CIDR overlap number line for /tools/cidr-overlap-checker |

Each was built by a Sonnet agent from `rules/ANIM-RULES-v2.md`; the capability branch by an Opus agent.

## Reviews (independent, Opus)

Written: 330, 333, 337, 338, 341, 344 (in `reviews/`). Not finished: 332, 334, 342, 345.

## Not done / next steps

1. Finish `claude/render-capability`, verify with Chromium launched with `--disable-webgl --disable-3d-apis`, open the PR, get Codex clean, merge (it fixes a real production bug).
2. Apply the #338 fixes (from `claude/wip-exploded-view-fixes`) to `claude/anim-exploded-view`, merge it into `claude/anim-home-unrack-explode`, then do the #344 fix list.
3. Finish the four unfinished reviews, then dispatch fixes per review.
4. For each new 2D animation branch: finish, verify frames (30+ desktop, 10+ phone, normal / WebGL-off / reduced-motion), open the PR, handle Codex.
5. Wave 2 (not started): 3D teardown animations (airflow through the R760, hot-swap drive pull) and a scroll-scrubbed frame-sequence fallback so the home rack and exploded view animate without WebGL.
6. Owner picks which animations to merge; the home-scene ones (#332, #333, #334, #344, #345) edit the same file `ContinuousRackScene.tsx` and need reconciling into one change.
7. IndexNow submission got a 403 earlier; needs a look at Cloudflare WAF/bot events with the owner.
8. The UniFi article's Ubiquiti claims were flagged earlier as needing human verification.

## How to resume (box notes)

- The box has 4 CPUs, no GPU (software WebGL only, seconds per frame), and a per-session disk allowance (about 9 GB free at halt). Each worktree is about 400 to 700 MB: never `npm install` in a worktree, symlink `node_modules` from the main checkout, delete `dist/` after builds.
- `tools/with-slot.sh` queues builds (2 at a time) and browser sessions (2 at a time). `tools/webgl-probe.js` proves which Chromium flags turn WebGL off.
- Rules for agents: `rules/ANIM-RULES.md` (first wave), `rules/ANIM-RULES-v2.md` (second wave, wins on conflicts), `rules/REVIEW-RULES.md`.
- `gallery/` holds the gallery builder and the last built page (also published as a private claude.ai Artifact: https://claude.ai/artifact/PAqeyhftdp3JLeHbZDvkeU). The builder reads sheet images from the scratchpad, which is temporary; the HTML has them embedded.
- `saved/articles-recovered-7-staged.patch` is a leftover staged diff from an old, already merged articles worktree (dell-r630-vs-r640 cover and index). It was never verified; keep or discard.
- Commit trailers: `Co-Authored-By: <model name> <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_017vwTXSwvFiSD7GDJKGXLig`.
