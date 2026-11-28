# PR #341 led-matrix: port LED strip in the footer bottom bar

**Verdict: FIX** (small, restrained, works without WebGL; but it breaks the 0-byte entry rule for an ornament, and two cheap robustness fixes are missing).

Branch `claude/anim-led-matrix`, head 07666d8. Files: `client/src/components/cinematic/PortLedStrip.tsx` (new, 243 lines), `client/src/components/cinematic/CinematicFooter.tsx` (+27/-1).
Preview checked: https://claude-anim-led-matrix.server-builder.pages.dev/about

## The entry-bundle question (302 bytes)

- **Is +302 B acceptable?** Not under the rules this wave was given. ANIM-RULES-v2 section 6 says the entry delta must be 0 bytes. 302 B is about 13% of the 2.3 KB headroom (2.0 KB left after it), spent on a decoration that every other PR in the wave was told it may not afford. CI passes, so it is not a blocker, but the next PR that needs real bytes pays for this one.
- **Where the bytes go:** the `lazy()` thunk with its `.catch`, the `Suspense` import and the placeholder div, all inside `CinematicFooter.tsx`, which `CinematicLayout.tsx:6` imports statically, so the footer is in the entry closure.
- **Zero-byte (actually negative) alternative, recommended:** lazy-load the whole footer instead of the strip. Put `lazy(() => import("./CinematicFooter"))` in `CinematicLayout.tsx` behind a fixed-height placeholder, and import `PortLedStrip` statically inside the footer. The footer is always below the fold, and its own code (link lists, `PRESS`, the `Magnetic`/stagger wiring) moves out of the entry, so the delta goes negative by more than the 302 B the strip costs. framer-motion stays eager anyway because of `CinematicNav` and `framer-animations` (see the header comment of `scripts-ci/check-bundle-budget.mjs`), so nothing else changes. Second option: drop the canvas and draw the faceplate from CSS on the existing bottom-bar element, with repeating gradients for the LEDs and a keyframe for the link-up. That is 0 JS bytes (the budget only counts JS in the static closure), but you lose the per-port randomness. The lazy footer is the better fix.

## Criteria

| Criterion | Finding |
|---|---|
| TASTE | Good restraint. One 16 px row, flush right, no text, no legend, LEDs 5x4 px. My frames `led/dark-1440-*.png` read as real switch status lights sitting next to the copyright line. Slop score 2: it is ambient motion with no job on every page of the site, but it is tiny, the dips are slow and out of phase, and a still frame already looks good. In dark mode the lime `--brand-signal` on near-black is the site's own accent, so it fits. In light mode (author sheet `led-matrix-contact.png`, rows "light") the green turns muddy olive on off-white and the off LEDs nearly vanish. Acceptable, but it looks dull. |
| CORRECTNESS | Two rows in blocks of 6 columns (12 ports), up to 48 ports, is a believable 48-port faceplate layout. "Dark = no link, steady = link, blink = traffic" is right. "Amber = negotiated below top speed on most access switches" (PortLedStrip.tsx:16-18) is overstated. On SMB and unmanaged switches (Netgear, TP-Link) amber means 10/100. On Cisco Catalyst 9200/9300 in the default STAT mode, amber means the port is blocked by STP and green/amber alternating means a link fault (Catalyst 9300 hardware installation guide, port LED table). Reword the comment to "on many SMB switches". The phone layout breaks the faceplate idea: at 390 px the canvas is 168 px wide and draws 6+6+2 columns (`led/dark-390-full.png`). No real faceplate has a 2-column block. |
| FALLBACKS | **No WebGL: works.** With `--disable-webgl --disable-3d-apis` (probe confirmed webgl and webgl2 both false) the canvas renders and animates the same as the WebGL launch (`led/nowebgl-1440-0..2.png`, `led/nowebgl-390-*.png`, pixels change across 1.5 s). WebGL 1 is not relevant (pure Canvas 2D). Reduced motion, Save-Data and 2g go through `useHeavySceneAllowed`: still frame, no timer (author verified; my reduced-motion run: see frames list). No IntersectionObserver/ResizeObserver guard: `new ResizeObserver` at PortLedStrip.tsx:277 and `new IntersectionObserver` at :279 throw where the API is missing (Safari before 12.1/13.1, old embedded webviews). The throw happens in a `useEffect` with no local error boundary, so it reaches the app-level boundary. That swaps a whole page for the error screen to protect an ornament. The rules (v2 section 2) explicitly require these to be guarded. Theme switch: MutationObserver on `<html class>` repaints. The site defaults to dark whatever the OS scheme is (`ThemeProvider defaultTheme="dark"`, App.tsx:911), so `colorScheme: light` alone leaves the strip dark. Light is reached only through the toggle. |
| PERFORMANCE | Good. One 100 ms interval, repaints only the LEDs whose quantized level changed, zero allocation per tick. Paused offscreen (IO) and in hidden tabs (visibilitychange). DPR is capped at 2. Everything is disconnected on unmount. `getComputedStyle` runs only on layout and theme change. |
| ACCESSIBILITY | `aria-hidden` on both the wrapper and the canvas, no focus stop. Flash: each LED dips at most once per 500 ms slot (2 Hz), well under the 3/s limit, and the area is tiny. Decorative, so there are no contrast requirements, but light-mode off-LEDs are almost invisible. |
| CODE | Clean, commented, no dead code, no dev hooks. Magic numbers have why-comments. `ROW_Y = [2, 10]` with `LED_H = 4` assumes the parent is exactly 16 px (`h-4`). That coupling is stated but not enforced. `.catch(() => ({ default: () => null }))` silently hides chunk failures, which is fine for an ornament. |
| CONFLICTS | None among open animation PRs (#330, #332, #333, #334, #337, #338, #344, #345 checked; none touch `CinematicFooter.tsx` or `CinematicLayout.tsx`). |

## Ranked defects

**BLOCKER:** none.

**IMPORTANT**
1. The entry bundle grows by 302 B against a rule of 0 (`CinematicFooter.tsx:10,29-32,262-273`). Fix: lazy-load the footer from `CinematicLayout.tsx` and import the strip statically inside it (net negative entry), or move to a CSS-only faceplate.
2. ResizeObserver and IntersectionObserver are used unguarded (`PortLedStrip.tsx:277,279`). Fix: `if (typeof ResizeObserver !== "undefined")` observe, else call `layout()` once and on `window` resize. If `IntersectionObserver` is missing, set `onScreen = true` and `sync()`.

**MINOR**
3. A partial faceplate block on phones (`PortLedStrip.tsx:238-245`). Fix: round `cols` down to a multiple of `BLOCK_COLS` (6), with a minimum of one block.
4. Light theme is muddy. Fix: give `--port-led-on` and `--port-led-off` light-theme values in the stylesheet, for example a deeper green and a darker housing gray, so the off LEDs still read.
5. The comment overstates the amber convention (`PortLedStrip.tsx:16-18`). Fix: "on many SMB switches"; cite a vendor table.

## Frames captured (mine)
- Desktop dark, 10 frames over about 2 s: `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/rev-341-342/led/dark-1440-0.png` to `dark-1440-9.png`, plus `dark-1440-full.png`
- Phone dark: `.../rev-341-342/led/dark-390-0..4.png`, `dark-390-full.png`
- WebGL off: `.../rev-341-342/led/nowebgl-1440-0..2.png`, `nowebgl-1440-full.png`, `nowebgl-390-0..1.png`, `nowebgl-390-full.png`
- Light theme and reduced motion: see `.../rev-341-342/led/light-*` and `reduced-*` (LIGHT_NOTE)
- Author sheet reviewed: `/tmp/claude-0/-home-user-Server-Builder/d152a891-7ad7-5dce-892c-5a4e43c79e21/scratchpad/anim/led-matrix-contact.png`
