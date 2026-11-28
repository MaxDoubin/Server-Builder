# PR #337 link-negotiation (single-rack link bring-up), review

## Verdict: CUT (close as superseded by #345)

#337's two commits (`c9b088e`, `d07991d`) are ancestors of #345's head (`git merge-base --is-ancestor` confirms), and #345 keeps everything #337 introduced: `useVisibleFrameloop.ts` byte-identical, `cableRunPaths()` identical, the same five-draw-call hero sequence, the same reduced-motion still. Merging both would be redundant; merging #337 alone gives the weaker version with known defects that #345 fixed.

## What #345 changed relative to #337 (nothing lost)

| #337 | #345 | Lost or broken? |
|---|---|---|
| Static `<Cables />` still rendered under the animated cables, so cables "drew on" over cables already there | `Cables runs={false}` while enabled; the animated mesh is the only copy | Fixed in #345 |
| Trigger at 74%, while the "A large-scale home data center" headline sits over the switches | Trigger at 83% (headline is fading) | Improved |
| Pure wall clock (needs ~8 s of dwell) | Scroll sets a floor under the timeline, clock runs on top | Improved |
| Separate halo InstancedMesh (`HALO_VERTEX/FRAGMENT`) | Halos moved into the shared `linkSprites` additive quad mesh, plus faceplate and floor spill | Equivalent; same call count (5) |
| LED box 4.2 x 2.4 mm | 9.8 x 4.2 mm desktop, 11.5 x 5.2 mm phone | Intentional (readability) |
| Hall's cyan link LEDs blink regardless | Hidden while enabled (`liveLinkLeds`) | Fixed |
| Legend "LINK COMING UP" with "Illustrative" disclaimer | Same legend, kept | Not lost, but it is the main defect of both (see #345 review) |

No code path, guard or fallback present in #337 is missing in #345. The one thing #345 dropped is the single-rack restraint itself, which is what the owner asked to change.

## Defects in #337 (all inherited by or fixed in #345)

- IMPORTANT: on-canvas legend box with "Illustrative" disclaimer (`LinkBringUp.tsx` Legend), the exact pattern the taste bar forbids. Still present in #345.
- IMPORTANT: static cables doubled under the animated ones. Fixed in #345.
- MINOR: `useVisibleFrameloop.ts:27` constructs `IntersectionObserver` without a guard. Still present in #345.

## Frames

Not captured separately: #337 has no live preview of its own in my prompt, and #345 contains it. The "BEFORE (PR #337)" column of `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/link-bringup-v2-before-after.png` was reviewed: one rack, ports a few pixels wide, legend at the right.
