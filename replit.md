# Max Doubin - Personal Website

A professional personal website for Max Doubin, focused on enterprise networking, cybersecurity, and systems engineering. The site positions Max as a nationally ranked cybersecurity specialist. Key features include his server, storage, and network infrastructure work and high-level cybersecurity achievements.

## Features
- Nationally ranked cybersecurity specialist branding ("nationally recognized" is banned by scripts-ci/check-meta.mjs)
- Youth coding camps page describes a past role: volunteer instructor at Code Central in 2022
- Stats focusing on technical excellence: Top 1% NCL Fall 2025 Individual Game, #3 nationally among high schools in the Fall 2026 Cyber Power Rankings, #7 in Fall 2025 (a school ranking, not a team one), #1 Percussionist, All-State 2023, 2024, and 2026
- Full-viewport 3D datacenter hero animation with gradient overlays
- Typing animation cycling through specialties
- Scroll-reveal animations with staggered timing on all sections
- Card hover effects with glow and lift
- Floating grid background effect
- "Scroll" indicator with bounce animation
- Blog: a post per day, 236 published, paginated 24 at a time with tag filtering
- Every post carries a distinct cover: sourced CC photos with attribution where one exists, otherwise a generated rack elevation
- Projects showcase with category filtering
- Contact page with validated mailto form
- Dark/light mode toggle with localStorage persistence
- SEO: every page prerendered to static HTML with its own title, description, canonical, Open Graph and JSON-LD
- sitemap.xml and feed.xml generated at build from the real post list, never hand-maintained
- Error boundaries for WebGL fallback
- prefers-reduced-motion support
- No em dashes anywhere in the codebase

## Things that are easy to break again
- The route wrapper fade is CSS, not Framer. It was a `motion.div` animating opacity, and because every route except `/` is a lazy chunk behind Suspense, the child suspended before the enter animation started and the page stayed at `opacity: 0` forever. Every nav link led to a blank screen. Do not move this back into JavaScript.
- `client/src/pages/Home.tsx` imports `blogPosts`. Keep it lazy. As a static import it pulled the whole 1.2 MB archive into the entry chunk.
- Post bodies are one markdown file each in `client/src/content/posts`, loaded on demand via `loadPostContent`. `client/src/lib/postIndex.ts` (metadata, generated) and those files are both build artifacts of `script/generatePostIndex.ts`, which the build runs before Vite. Add and edit posts in `client/src/lib/blogPosts.source.ts` and never import that file from app code: it holds every body inline, so importing it puts all 1.1 MB into whatever chunk reaches it.
- Listing pages show a read time. Take it from `readMinutes(post)`, which uses the precomputed `wordCount`. Calling `post.content.split()` is what made a page of titles need every word of every article.
- `script/prerender.ts` imports `postIndex`, not `blogPosts`. The latter uses `import.meta.glob`, which does not exist outside a Vite build, so the prerenderer reads bodies off disk instead.
- `AnimatedGradientText` clips a gradient to glyphs with `background-clip: text`. Its children must be plain text. Nesting `WordReveal` inside it puts the glyphs in child boxes outside the gradient and they render as a washed-out ghost.
- The game must render with `hideNav`. Its own header is in normal flow and the site nav is `fixed top-0`, so both land in the same strip and the text overlaps.
- `ScrollTrigger.refresh()` is the forced variant. Call `refresh(true)` from observers so it defers past an in-flight gesture.
- Nothing in the entry graph may import `@/lib/asset-pool` (or anything else that imports `three`). App.tsx did, for one cleanup function, and it linked 681 KB of WebGL into every route. Use `@/lib/asset-pool-dispose`, which is three-free and gets its disposer registered by asset-pool when 3D actually loads.
- `manualChunks` in vite.config.ts pins React, Vite's preload helper and Rollup's CommonJS interop helpers to the `react` chunk. Without those rules Rollup parked `jsx()`, `__vitePreload` and `getDefaultExportFromCjs` inside the `r3f` chunk, so the entry statically imported react-three-fiber (and therefore three) just to render any JSX at all. Symptom: `/contact` downloads 950 KB of WebGL and has no canvas on it. Check with the static closure of the entry chunk, not with the chunk sizes, which look fine either way.

## Telling search engines about new pages (IndexNow)
- IndexNow is a push protocol. After a deploy, the site POSTs its new and changed URLs to one endpoint (`https://api.indexnow.org/indexnow`) and the participating engines (Bing, Yandex, Seznam, Naver and others) hear about them at once. It is a hint to come and crawl, not a ranking signal.
- **Google does not use IndexNow.** Google finds pages through `sitemap.xml` and its own crawl, and nothing here changes that.
- The key file is `client/public/031b31fc844b1f556f870cf029180228.txt`. It holds only the key, no newline, and is served at the site root. The key is public by design, since the protocol needs it readable at that URL, so it is committed. To rotate it, run `openssl rand -hex 16`, add the new `<key>.txt` containing exactly that key, and delete the old file in the same commit. `scripts-ci/check-indexnow.mjs` fails unless there is exactly one valid key file.
- **It runs by itself after a deploy.** `.github/workflows/indexnow.yml` runs on every push to `main`. It builds the pushed commit, waits for Cloudflare Pages' check run on that commit to report success (a failed deploy announces nothing), then sends only what changed: sitemap URLs that are new or re-dated compared with the previous deploy's sitemap (kept in the Actions cache), plus the posts whose markdown changed since the previous deploy's commit. With no earlier sitemap it sends URLs dated in the last two days. A pull request that edits the workflow or the script runs it as a dry run. It does not use Cloudflare's check suite as the trigger because GitHub runs such workflows with a read-only cache, so the baseline could not be saved. Pages with no `lastmod` (tools, labs, study pages) can be noticed when added but not when edited.
- **By hand.** Commands: `npm run indexnow:dry` previews every URL in the sitemap and sends nothing; `npm run indexnow:submit` sends every URL in the sitemap; `npm run indexnow:submit -- /blog/some-post /tools/some-tool` sends only the URLs or paths you list, and needs no build. `npm run indexnow` is a dry run too, so a typo cannot send. `dist/public/sitemap.xml` is what a no-argument run reads, so `npm run build` first. From the Actions tab, run "IndexNow" with a space-separated URL list (empty sends the whole sitemap), or tick the dry run box.
- The key file must be live at `https://maxdoubin.com/<key>.txt` before submitting. A send fetches it first and stops if it is missing, redirected or wrong, because an engine that cannot read it answers 403.
- Selectors for a partial run: `--since 2026-11-01` (sitemap `lastmod` on or after that date; pages with no `lastmod` are left out), `--diff-from old-sitemap.xml` (new or re-dated since that sitemap), `--changed-posts-in HEAD^..HEAD` (posts whose markdown changed in that git range, drafts excluded). They can be combined, and listed URLs are added to them. `--sitemap <path>` reads a different sitemap. `scripts-ci/check-indexnow-args.ts` tests all of this without touching the network.
- 200 and 202 are success. 400 is a malformed request, 403 a key the engine could not verify, 422 a URL not on the host, and 429 means stop and wait. Submit what changed, once per deploy.

## Hyperscale Game Equipment System
- Equipment placement uses force-placement: clicking any slot (empty or occupied) opens the picker, and placing equipment auto-removes anything in the way
- `addEquipmentToRack` in game-context.tsx handles overlap by removing existing equipment in the target U-range before placing new equipment
- Save system (save-system.ts) has versioned autosave that auto-clears stale data on version bump
- `normalizeRack` deduplicates overlapping installed equipment entries on load
- Source of truth for rack state is `rack.installedEquipment` (not `rack.slots`)
