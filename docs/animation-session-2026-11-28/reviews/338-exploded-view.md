# PR #338: exploded view on /teardown (branch `claude/anim-exploded-view`)

## Verdict: FIX (keep the idea and almost all of the code)

This is the best kind of animation on the site: Dell's own geometry with drafting on top. The dashed center lines, stepped leaders and small dark name plates read as an engineering drawing, not as AI slop. One BLOCKER needs fixing before merge: with WebGL off, /teardown shows a full-page "Application Error" card. That bug is already on `main` (I reproduced it on maxdoubin.com/teardown), but this PR puts more weight on the canvas and adds no fallback, and the rules in ANIM-RULES-v2 §2 make a fallback a hard requirement. Also needed: the label collision at full explode, and a decision on scroll hijacking the slider.

## Criteria

| Criterion | Finding |
| --- | --- |
| TASTE | Good. At progress 0.6 to 1 (frames `tdd-0.6/0.75/0.9/1.png`) it reads as a service manual drawing: thin dashed center lines, signal-green step numbers matching the list, 6 to 14 names, no legend, no glow. The still frame is already good. The one ugly spot: "05 PERC CONTROLLER" prints over "01 FRONT BEZEL" from 0.6 on (looks like strikethrough text, frames `tdd-0.6` to `tdd-1`). The power-supply leaders hang long and loose at lower left. |
| CORRECTNESS | Anchors are measured bounding-box centers of Dell's assemblies (`explodedView.ts:83-104`), and travel is carried through the parent's matrix, so lines follow the parts (verified visually: lines end at the parts in every frame). The labels are Dell assembly names (System cover, Air shroud, Drive carriers, PERC controller, BOSS-N1, OCP card), and they match R760 service terminology as I know it. I did not re-open the Dell R760 Installation and Service Manual in this session. The `authoredName()` fix (`TeardownScene.tsx` +`authoredName`) is real: GLTFLoader's `sanitizeNodeName` turns spaces into underscores and drops dots, so before the fix main matched almost no parts. That is a genuine bug fix worth having on its own. |
| FALLBACKS | **WebGL off: full-page "Application Error" (BLOCKER).** `--disable-webgl --disable-3d-apis` at 1440x900 and 390x844: R3F throws "Error creating WebGL context", which falls through to `RouteChunkBoundary` (App.tsx), retries once, then replaces the whole page. 18 to 20 console errors. Main does the same (`main-teardown-nogl-0.png`, `main-nogl_maxdoubin.com_teardown.png`), so this is pre-existing, but it is unfixed here. WebGL 1: shaders use `texture2D`, `gl_FragColor`, `attribute` and `varying`, with no `texelFetch`, no `fwidth` and no integer attributes, so they are fine. Reduced motion: scroll scrub is off (`CinematicTeardown.tsx` `!reducedMotion`) and the layer has no clock. Good. Light theme: the canvas background is hard-coded `#0b0d10`, so it stays a dark card. Acceptable, because the page's card is dark too. |
| PERFORMANCE | +2 draw calls, 99 line segments, 66 triangles. Zero per-frame allocation (`ExplodedCallouts.tsx:443-447` writes 3 uniforms). The offscreen and hidden-tab pause (`TeardownViewer.tsx useOnScreen`) is a real improvement over main. Disposal on unmount is covered (`ExplodedCallouts.tsx:410-416`). Model cost is unchanged (about 1,600 calls, which predates this PR). |
| ACCESSIBILITY | The labels on the canvas duplicate the "Order of removal" list, which stays the accessible text. Nothing flashes. Wheel zoom is disabled while the switch is on (`TeardownViewer.tsx enableZoom={!EXPLODED_VIEW_ENABLED}`). `enableZoom=false` also kills pinch zoom on touch, and the PR does not mention that. |
| CODE | Clean and well commented, one switch (`EXPLODED_VIEW_ENABLED`). The shared pacing constants are exported once (`WAVE_SPAN`/`WAVE_STEP`). Magic numbers in the shader (`40.0`, `118.0`, `0.9`, `26` px leader steps) have reasons in comments only partly. No dev hooks are left in production. |
| CONFLICTS | No other open animation PR touches the teardown files. #344 contains all of #338's commits and edits four of them further (`ExplodedCallouts.tsx`, `TeardownScene.tsx`, `TeardownViewer.tsx`, `teardownParts.ts`). Merge #338 first, then #344. |

## Ranked defects

**BLOCKER**
1. No WebGL means no page. `CinematicTeardown.tsx` mounts `<TeardownViewer>` inside a `Suspense` with no error boundary and no capability check, and the Canvas constructor error takes down the route. Fix: gate on a WebGL probe before lazy-loading the viewer (the shared `claude/render-capability` module, or a 5-line `canvas.getContext('webgl2')||getContext('webgl')` check). Wrap the viewer in a local error boundary that also catches `webglcontextcreationfailed`. Render a poster in the 16:10 box: a static PNG of the exploded drawing at progress 1, which this PR can produce from its own frames. The order-of-removal list already carries the content. Pre-existing on main, but this is the PR that makes the canvas the point of the page.

**IMPORTANT**
2. Label collision: "PERC controller" sits over "Front bezel" from progress 0.6 onward (frames `tdd-0.6` to `tdd-1`, also the author's own sheet). That is the single thing that makes it look machine-made. Fix: give the two a different reach in the stepped rotation (`ExplodedCallouts.tsx:385-386`), or add a one-pass screen-space nudge on the CPU, which is 14 labels and cheap.
3. Scroll hijacks progress. Just scrolling the canvas into view opened the machine. My frame `tdd-0.png` was taken with the slider at 0 and shows it about 45% open, because `scrollIntoViewIfNeeded` moved the page while the viewer was 50% visible (`useScrollScrub.ts:43-48`). Readers who scroll to the model will never see it closed, and on a phone the canvas leaves view at about 56% (author's note). Fix: engage only once the viewer is fully in view or pinned (`intersectionRatio >= 0.95`), or start the scrub from the viewer's top edge instead of "50% visible".

4. Phone labels are unreadable at 0.6 and 1. All the names clamp onto one row at the canvas top and print over each other ("05 GPU 1 E 06 MEMORY EATSINKS NTROLLER" in `tdp-1.png`, the same in `tdp-0.6.png`). Fix: below about 480 px canvas width, name only 3 or 4 parts (the home PR already has a `PORTRAIT_CALLOUTS` set that does exactly this), and stagger the ceiling per leader length as #344's `topInset` code does.

**MINOR**
5. `enableZoom={false}` also removes pinch zoom on touch. Keep `enableZoom` on for `pointer: coarse`.
5b. More evidence for defect 3: in the light-scheme run the slider was set to 0.6, but the frame shows a full explode (system board out, `tdlight-0.6.png`), because scrolling the canvas into view pushed progress further. Light scheme otherwise looks identical to dark. The canvas is a fixed dark card, which is fine.
6. The 33 center lines include sealed internals that are never named. At 1.0 the dashed lines under the system board add clutter. Consider drawing center lines only for parts that travel more than about 40 mm.

## Frames captured (mine)
- Desktop, software WebGL, slider 0 to 1: `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/rev-ev/tdd-{0,0.15,0.3,0.45,0.6,0.75,0.9,1}.png`, sheet `.../rev-ev/sheet-teardown-desktop.png`
- Phone 390x844: `.../rev-ev/tdp-{0,0.3,0.6,1}.png`, sheet `.../rev-ev/sheet-teardown-phone.png`
- Light scheme: `.../rev-ev/tdlight-0.6.png`
- WebGL off: `.../rev-ev/td-nogl-top.png`, `.../rev-ev/td338-nogl-phone-0.png`; main for comparison: `.../rev-ev/main-teardown-nogl-0.png`, `.../rev-ev/main-nogl_maxdoubin.com_teardown.png`
