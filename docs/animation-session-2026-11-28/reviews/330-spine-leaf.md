# PR #330: Spine-leaf ECMP flows (Canvas 2D, VXLAN post)

Branch `claude/anim-spine-leaf` (head 358128e). Preview: https://claude-anim-spine-leaf.server-builder.pages.dev/blog/vxlan-network-virtualization

## Verdict: FIX

Keep the idea. It is the right tool (Canvas 2D, 13.9 KB lazy chunk, no WebGL), it sits under the right paragraph, and the hash-threshold logic is a faithful RFC 2992 implementation. Two things are wrong, though. First, in a VXLAN post it shows the spines hashing the tenant's TCP five-tuple. The paragraph it sits under says the underlay hashes the outer headers. Second, the canvas carries the kinds of decoration the owner has already thrown out: a glow blob behind every spine, two floating tag chips ("large flow", "link down") and unlabeled load bars driven by an invented 8x weight. Fix those and it is a keeper.

Slop score: 3 of 5. The structure is restrained and real. The decoration is not.

## Criteria

| Criterion | Finding |
|---|---|
| TASTE | A still frame already reads well: real Clos geometry and per-port cabling. The slop is on top of it. `drawGlows()` (fabric.ts:620-628) puts a radial glow sprite behind each spine. Additive neon is laid on a forced near-black panel. Plated tag chips "large flow" and "link down" float on the canvas (fabric.ts:115-116, 542, 546-556, 631-638). Load bars sit over the spines with no scale (fabric.ts:566-573). The figcaption rewrites itself every phase and adds a mono readout line, so the text under the figure changes while the reader is reading it. S1-S4 and L1-L5 are justified because the caption refers to them. |
| CORRECTNESS | `pickNextHop` (ecmp.ts) matches RFC 2992 sec. 2 (`regionsize = keyspace.size / #{nexthops}; region = key / regionsize`, 16-bit key). The disruption claim "(1/4, 1/2]" is RFC 2992's own wording for flows outside the removed region (rfc2992.txt lines 271-275, 328). With N=4 the exact range is 1/3 to 1/2, which still sits inside it. The failure model matches RFC 7938 sec. 7.4: the spine withdraws L1's prefixes, so only flows to or from L1 lose S1. **Wrong for this post:** the spines are shown hashing tenant TCP (`10.0.1.11:40212 to 10.0.4.20:443 tcp, hash key 0x046c`, fabric.ts:209-215, SpineLeafFlows.tsx:266-271). In a VXLAN underlay the switches hash the OUTER headers: VTEP loopback IPs, UDP, dst 4789, and a src port the VTEP derived from the inner headers. Sources: RFC 7348 sec. 5 ("Source Port ... calculated using a hash of fields from the inner packet ... entropy for the ECMP"). The anchor paragraph itself, vxlan-network-virtualization.md:27. NVIDIA Cumulus Linux ECMP docs (inner-header hash fields are off by default, so the default hash uses outer headers). The figure contradicts the sentence directly above it. |
| FALLBACKS | WebGL off (`--disable-webgl --disable-3d-apis`, page-side `getContext('webgl')` false): the figure renders and animates exactly as normal. 3 distinct canvas hashes in 5 s, 5848 lit samples, Pause present (shots/nogl-d-0*.png). Reduced motion: the loop never starts, the canvas is identical across 1.5 s, there is no Pause button, the static caption shows and the still frame is good (shots/reduced-d-00.png). Phone 390: no horizontal overflow (scrollWidth 390), aspect switches to 1.15. Save-Data goes through `useHeavySceneAllowed` (read in the code, not run). No `IntersectionObserver`/`ResizeObserver` guard (SpineLeafFlows.tsx:182, 187), so it throws where those are missing. Light theme: see the light-theme row below. |
| PERFORMANCE | Fine. About 65 comets x 4 trail strokes, roughly 260 strokes a frame. Fixed flow pool, scratch arrays, label metrics cached in `resize`. Paused off screen (IO, 80 px margin) and on a hidden tab. Glow sprites are zeroed on destroy. Listeners and observers are removed in cleanup. |
| ACCESSIBILITY | `role="img"` with a full `aria-label`. Pause is a real `<button>` with `aria-pressed`, and Enter toggles it (running went true to false in my run). Nothing flashes. The failure is an eased colour change plus one 1.4 s ring. The canvas labels are about 11 px mono on dark. They are readable but small on a phone (shots/normal-p-0*.png). |
| CODE | Clean split (ecmp.ts pure, fabric.ts drawing, component lifecycle). The portal-after-paragraph mount copies the CodeCopyButtons pattern and leaves the Markdown untouched. The figure is client-only, so it is not in the prerendered HTML, and it vanishes silently if the anchor phrase "ECMP hashing in the underlay" is edited. Colours are hard-coded rgb strings (fabric.ts:97-113) rather than read from the site tokens. |
| CONFLICTS | None with other open animation PRs. `client/src/components/blog/PostFigures.tsx` (new) and `client/src/pages/cinematic/CinematicBlogPost.tsx` (+2 lines) are touched by no other `claude/anim-*` branch. |

## Defects

### BLOCKER
None. It works with WebGL off, under reduced motion and on a phone.

### IMPORTANT
1. **It hashes the wrong headers for a VXLAN post.** fabric.ts:209-230, SpineLeafFlows.tsx:266-271. Fix: model what the leaf (VTEP) does. Inner flow, then the src port is a hash of the inner headers, then the underlay key is a hash of the outer (VTEP IPs, 17, src port, 4789), then the region. Show at most "inner flow to outer UDP src port" in the figcaption, or drop the readout. Then two tenant flows between the same pair of VTEPs visibly take different spines only because their entropy ports differ. That is the point the paragraph makes, and the figure currently misses it.
2. **Glow blobs behind every spine.** fabric.ts:620-628 and `makeGlow` (140-155). Fix: delete `drawGlows`. The coloured spine outline already identifies each spine.
3. **Floating tag chips on the canvas.** "large flow" (fabric.ts:631-638) and "link down" (fabric.ts:542). The thick band already says large, and the red dashed line and X already say down. Fix: remove both. The figcaption already names the large flow and the failed link.
4. **Load bars rest on invented data.** `ELEPHANT_WEIGHT = 8` (fabric.ts:85) feeds bars that have no scale and no label (fabric.ts:566-573). Fix: drop the bars. Alternatively, size the large flow's band width from the same weight and say so in the caption, so there is one visual for volume instead of a second, unexplained one.

### MINOR
5. The figcaption changes per phase and also shows a mono readout. It is text that explains the picture, and it moves under the reader. Fix: one static figcaption, like the reduced-motion one. If anything is kept live, keep only the moved/collateral count.
6. The "restored" caption says "N flows change spine a second time" (SpineLeafFlows.tsx:79-82). That is false for flows spawned during the down phase, which move only once. Fix: "N flows move back".
7. The "link down" plate is drawn inside `drawLinks`, before the comets, so packets cut through it during the cross-fade (shots/normal-p-02.png). This becomes moot if defect 3 is fixed.
8. No guard for missing `IntersectionObserver`/`ResizeObserver` (SpineLeafFlows.tsx:182, 187). Fix: `if (typeof ResizeObserver === 'undefined')` call layout once and listen to `resize`; without IO, treat the figure as on screen.
9. Hard-coded colours (fabric.ts:97-113, 233). Read `--brand-signal` etc. from computed style once in `layout()`.

## Frames captured
- Normal 1440 (10 frames, two full loops): /tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/rv-spine/sheet-normal-d.png (sources in rv-spine/shots/normal-d-00..09.png)
- Normal 390 (4 frames): /tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/rv-spine/sheet-normal-p.png
- WebGL off: rv-spine/shots/nogl-d-00..02.png, nogl-p-00..01.png (full page context: nogl-d-01.png)
- Reduced motion: rv-spine/shots/reduced-d-00..01.png, reduced-p-00.png
- OS light preference: rv-spine/shots/light-d-00.png, light-p-00.png. The site stays dark on an OS light preference (body rgb(20,20,21)).
- Site light theme (localStorage `hyperscale-theme=light`): rv-spine/shots/sitelight-d.png
- Fallback strip: /tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/rv-spine/sheet-fallbacks.png
- Console in every mode: only the Cloudflare Insights CORS error from the preview host, nothing from this code.
