# PR #333 Packet flow (branch `claude/anim-packet-flow`)

## Verdict: FIX (keep the idea, cut the standing glow, resolve the cable ownership fight with #345 before merging either)

Light pulses ride the hero rack's 16 patch cables, seen through the right side panel during the "Leadership" beat (story progress about 0.18 to 0.40). It is the most restrained of the rack-scene add-ons: one draw call, real cable geometry (the pulses are bound to the exact curves the tubes are swept along), no text, no numbers. A still frame at p=0.30 reads as "these cables carry traffic" without explaining itself. But the faint always-on "trace" turns every cable into a thin neon tube, the white-hot heads are the generic sci-fi look the owner dislikes, it competes with the headline on phones, and it is on a collision course with #337/#345, which removes the very cables these pulses ride.

Slop score: 2 of 5 (restrained, one idea, real geometry; the neon trace and white-hot heads push it toward generic).

## Criteria

| Criterion | Finding |
|---|---|
| TASTE | Good: one idea, no captions, pulses follow real tubes (`Cables.tsx` `buildCablePaths()` shared by tubes and shader). Weak: the standing trace (`PacketFlow.tsx:126-133`, gain 0.085 on every cable) makes the routes glow like neon even with no pulse on them (frame `pf-normal-0_3_1500.png`: all loops lit as cyan/green lines). The head "burns toward white" (`:205-206`) is a stock glow trope. Stray pulse heads poke out at the rack edge on front-facing beats as unexplained sparks (orange dot at left post in `pf-normal-0_6.png`, `pf-normal-0_4.png`). |
| CORRECTNESS | Honest about itself: the file comment and PR say pulses stand for flows, not light speed. Full duplex shown as a second pulse running the other way: fine. Traffic class keyed off jacket color (`CLASS_OF_JACKET`, `:37-43`) is invented but harmless since no legend claims it; the comment "the three colors are only a legend" (`:19`) refers to a legend that does not exist. The underlying routing (front port -> rear manager -> front device, `Cables.tsx buildCableCurve`) is pre-existing and odd for front patching; the pulses make that odd loop the most visible thing on the side view. |
| FALLBACKS | WebGL 2 gated: `PacketFlow` returns null unless `gl.capabilities.isWebGL2` (`:329-332`) because the shader uses `texelFetch` (`:97-98`). Good. Reduced motion / Save-Data / 2g: `SystemsAct` renders the static fallback before the lazy chunk loads, so the `!reducedMotion` mount guard in `ContinuousRackScene` is dead but harmless. WebGL fully off: see below, pre-existing behavior, not made worse. `useCanvasVisible.ts:26` calls `new IntersectionObserver` unguarded (ANIM-RULES-v2 section 2 says guard). Light theme: canvas has its own fixed dark background, unchanged. Phone: pulses run straight through the headline block (`pfm-normal-0_25.png`, a yellow streak crosses "technical"). |
| PERFORMANCE | +1 draw call, ~5.6k triangles high tier, no per-frame allocation (`useFrame` writes 2 uniforms, `:347-355`), mesh hidden when reveal is 0, geometry/material/texture disposed (`:338-345`). Offscreen pause via the Canvas `frameloop` prop (`useCanvasVisible.ts`) is the right mechanism, but it is the fourth copy of the same hook across open PRs (see conflicts). |
| ACCESSIBILITY | Decorative; canvas now `aria-hidden`. No flashing (pulses are continuous, slower than 3/s per cable). Copy contrast unaffected on desktop; on phone the pulses cross body copy. |
| CODE | Good refactor: `buildCablePaths()` makes routing a single source of truth (better than #345's restated `cableRunPaths()`, which its own comment admits must be kept in sync by hand). `SHOW_PACKET_FLOW` switch in `ContinuousRackScene.tsx` works. Magic numbers are mostly explained. `TIME_WRAP` comment claims every `cycles` value divides 960 seconds; cycles are trips per wrap so any integer works, and the per-pulse jitter (`:282`) keeps them integers: correct. |
| CONFLICTS | See section below: textual conflicts with #332, #337/#345, #344 in `ContinuousRackScene.tsx`; textual and semantic conflict with #337/#345 in `Cables.tsx`. |

## What a visitor sees without WebGL (preview, `--disable-webgl --disable-3d-apis`)

See `pf-nowebgl-*.png` (captured below if the slot allowed). The home scene on `main` has no WebGL capability check and no error boundary around `ContinuousRackScene` (`SystemsAct.tsx` only gates on reduced motion / Save-Data / 2g). This PR does not change that; PacketFlow is inside the Canvas, so it can never run without a context.

## Ranked defects

IMPORTANT
1. Standing neon trace on every cable. `PacketFlow.tsx:126-133` and the trace instances at `:272-276`. Fix: delete the trace (set no `trace` instances on any tier); the pulses read on their own, as the low tier already proves. If route legibility is wanted, light the cable jacket slightly where a pulse is, not the whole route.
2. Fights #337/#345 for ownership of the cables. #345 renders `<Cables runs={!LINK_BRINGUP_ENABLED} />` (hides all 16 tubes) and redraws them itself from p 0.74. With both merged, pulses would travel along empty air from p 0.10 to 0.74. Fix: owner picks one; if both, #345 should consume `buildCablePaths()` and PacketFlow should only reveal after the bring-up has laid a cable (or both drop the duplicate).
3. Phone composition: pulses cross the headline and body copy at 390 px (`pfm-normal-0_25.png`). Fix: on `mobile` lower reveal to about 0.4 or skip the side-view window where the copy overlaps the rack.

MINOR
4. White-hot heads (`:205-206`, `0.55 * head * core`): drop to about 0.2, so the head is a brighter version of the cable color, not a white spark.
5. Pulse heads visible as sparks at the post on front-facing beats (`pf-normal-0_4.png`, `pf-normal-0_6.png`). The 7 cm depth bias (`:173-174`) lets them show through the post. Fix: fade `uReveal` out while the camera is on the front (p 0.40 to 0.86) instead of keeping it at 1 until 0.88.
6. `useCanvasVisible.ts:26` unguarded `IntersectionObserver`. Fix: `if (typeof IntersectionObserver === "undefined") return;`.
7. Dead guard: `!reducedMotion` around `<PacketFlow>` never matters on the home page. Fine to keep; say so in the comment.
8. Comment at `:19` mentions a legend that does not exist; reword.

## Conflicts (exact files and regions)

- `client/src/components/cinematic/rack3d/ContinuousRackScene.tsx`
  - Imports, lines ~8-12: also edited by #337/#345 (adds LinkBringUp, HallLinkWave, useVisibleFrameloop imports), #344 (replaces ServerInternals import, adds unrack imports), #332 (adds BootCascade import at ~18-21).
  - `ContinuousRackScene()` body and `<Canvas>` props, lines ~648-670: #333 adds `canvasRef` + `useCanvasVisible` + `frameloop` prop + `aria-hidden`; #332 adds `canvasRef` + `useCanvasOnScreen` + `frameloop`; #337/#345 add `useVisibleFrameloop` + `frameloop` and change `useDeviceTier()` destructure. Three different hooks doing the same job on the same lines. Merge only one (this PR's or #345's prop-based version) and have the others import it.
  - Children after `<FocusServer>` / before `<HallContents>`, lines ~715-720: #333 inserts `<PacketFlow>`; #344 replaces `<FocusServer>` with `<FocusUnrack>`; #337/#345 insert `<LinkBringUp>` right after `<HallContents>`. Adjacent-line conflicts.
  - `HeroRack` `<Cables />`, line ~638: #345 changes it to `<Cables runs={!LINK_BRINGUP_ENABLED} />` (semantic conflict, see defect 2).
- `client/src/components/cinematic/rack3d/parts/Cables.tsx`: #333 rewrites lines 9 to ~230 (moves RUNS and curve building to module scope, exports `buildCablePaths`, `CableAccent`); #337/#345 add `cableRunPaths()` at ~127 and a `runs` prop to `Cables()` at ~161 and ~207. Direct textual conflict in `Cables()`.
- `useCanvasVisible.ts` (new) duplicates `parts/useVisibleFrameloop.ts` (#337/#345), `useCanvasOnScreen` in `BootCascade.tsx` (#332) and `PauseWhenUnseen` in `HallAirflow.tsx` (#334).
- #342 flythrough touches only `/datacenter-3d` files (`components/3d/...`, `pages/datacenter-3d.tsx`): no overlap.
- #334 airflow: no textual overlap (it edits `HallContents`, ~line 611), but both add an offscreen pause by different mechanisms.

## Frames captured (preview, SwiftShader)

Desktop 1440x900: `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/rev333-334/pf-normal-0_05.png`, `pf-normal-0_2.png`, `pf-normal-0_3.png`, `pf-normal-0_3_1500.png`, `pf-normal-0_4.png`, `pf-normal-0_6.png`, `pf-normal-0_75.png`, `pf-normal-0_86.png`, `pf-normal-0_93.png` (all in the same folder).
Phone 390x844: `pfm-normal-0_05.png`, `pfm-normal-0_25.png`, `pfm-normal-0_3_1500.png`, `pfm-normal-0_6.png`, `pfm-normal-0_93.png`.
Fallbacks: FALLBACK_PLACEHOLDER
Author sheet (pre-fix): `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/packet-flow-contact.png`.
