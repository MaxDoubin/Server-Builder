/**
 * An animated figure of a BGP announcement spreading, a link failing, and a
 * bogus origin being stopped by RPKI origin validation.
 *
 * Canvas2D, a few KB, no WebGL anywhere, so it runs in every browser the
 * site does. The model is engine.ts (a small real BGP), the takes are in
 * story.ts, and render.ts paints one moment of them. This file only owns the
 * lifecycle, the same contract as the site's other 2D figures:
 *
 *   - It only animates while it can be seen: an IntersectionObserver and the
 *     Page Visibility API both gate the frame loop. Without either API it
 *     simply runs, and without ResizeObserver it listens for window resize.
 *   - With prefers-reduced-motion, Save-Data or a slow connection there is no
 *     loop and no autoplay. It shows the settled picture, and Step and Back
 *     move between settled pictures with no motion at all.
 *   - The canvas is a picture, so it has role="img" and a text alternative.
 *     The controls are ordinary buttons. The table under the picture is the
 *     same information as the canvas, so it is hidden from assistive
 *     technology, and the caption (which says what changed) is announced
 *     only when a reader steps, never during autoplay.
 *   - Colors come from the site's theme tokens, read again whenever the
 *     theme changes, so it follows light and dark.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useHeavySceneAllowed } from "@/lib/motion/useHeavySceneAllowed";
import { PREFIX } from "./engine";
import { createScene, type Palette, type Scene } from "./render";
import {
  FOCUS,
  TOPOLOGY,
  buildStory,
  captionAt,
  frameAt,
  readoutAt,
  type Readout,
  type Story,
} from "./story";

export interface BgpPropagationProps {
  /** Widest the figure may grow: a px number or any CSS length. */
  maxWidth?: number | string;
  className?: string;
}

const ROGUE_ASN = TOPOLOGY.ases[TOPOLOGY.rogue].asn;

const ALT =
  "Diagram of eight autonomous systems joined in a ring, with the owner of a prefix at the left. " +
  "The announcement spreads along a chain of short hops across the top, and each AS adds its own number to the front of the AS_PATH. " +
  "A slow long link along the bottom delivers last, but it carries the shortest AS_PATH, so the ASes on that side switch to it. " +
  "When that long link fails, those ASes withdraw the route and fall back to the longer paths they already held. " +
  "In the last part a rogue AS announces the same prefix, the ASes next to it choose its shorter path, and then origin validation drops the route because its origin is not the one the ROA names, and they return to the real path.";

function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    ground: token("--brand-graphite", "220 10% 9%"),
    edge: token("--brand-ash", "220 5% 56%"),
    node: token("--brand-ash", "220 5% 56%"),
    label: token("--brand-ash", "220 5% 56%"),
    labelFocus: token("--brand-bone", "40 16% 92%"),
    legit: token("--brand-cyan", "180 85% 62%"),
    rogue: token("--brand-amber", "36 100% 54%"),
    fail: token("--brand-danger", "358 88% 66%"),
    ring: token("--brand-bone-dim", "40 10% 72%"),
  };
}

interface View {
  caption: string;
  readout: Readout;
}

function viewKey(view: View): string {
  return `${view.caption}|${view.readout.rows.map((r) => `${r.best ? ">" : ""}${r.rogue ? "!" : ""}${r.path.join(".")}`).join(";")}`;
}

interface Controls {
  toggle(): void;
  step(): void;
  back(): void;
}

/** Dev-only handle for stepping the figure to an exact moment from a test. */
interface DevHandle {
  seek(g: number): void;
  duration: number;
  stops: { g: number; take: number }[];
}

export function BgpPropagation({ maxWidth = 760, className }: BgpPropagationProps) {
  const story: Story = useMemo(buildStory, []);
  const motionAllowed = useHeavySceneAllowed();

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controls = useRef<Controls>({ toggle() {}, step() {}, back() {} });
  const playingRef = useRef(true);
  const [playing, setPlaying] = useState(true);
  const [view, setView] = useState<View>(() => {
    // Before the effect runs: the picture a reader gets with no script at all.
    const frame = frameAt(story, motionAllowed ? story.stops[0].g : story.stops[1].g);
    return { caption: captionAt(story, frame), readout: readoutAt(frame) };
  });

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!wrap || !canvas || !ctx) return;

    const scene: Scene = createScene(ctx, TOPOLOGY, FOCUS, ROGUE_ASN);
    scene.setPalette(readPalette(canvas));

    const { stops, leads, duration } = story;
    // With motion the figure opens on the quiet network and plays; without it, on the settled one.
    let g = motionAllowed ? stops[0].g : stops[1].g;
    let target: number | null = null;
    let frame = 0;
    let last = 0;
    let onScreen = typeof IntersectionObserver === "undefined";
    let sized = false;
    let shown = "";

    const publish = (key: string, next: View) => {
      if (key === shown) return;
      shown = key;
      setView(next);
    };

    const render = () => {
      const f = frameAt(story, g);
      scene.draw(f);
      const next = { caption: captionAt(story, f), readout: readoutAt(f) };
      publish(viewKey(next), next);
    };

    const running = () =>
      motionAllowed &&
      sized &&
      onScreen &&
      !document.hidden &&
      (playingRef.current || target !== null);

    const tick = (now: number) => {
      // Clamp the step so a resume after a long pause does not jump ahead.
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      g += dt;
      if (target !== null && g >= target) {
        g = target;
        target = null;
      } else if (target === null && g >= duration) {
        g -= duration;
      }
      render();
      frame = running() ? requestAnimationFrame(tick) : 0;
      canvas.dataset.running = frame ? "true" : "false";
    };

    const sync = () => {
      if (running()) {
        if (!frame) {
          last = performance.now();
          canvas.dataset.running = "true";
          frame = requestAnimationFrame(tick);
        }
      } else if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
        canvas.dataset.running = "false";
      }
    };

    const layout = () => {
      const width = wrap.clientWidth;
      if (width <= 0) return;
      // Wide on a desktop column, tall enough on a phone to turn the graph on its side.
      const height = Math.round(width < 520 ? width * 1.25 : width / 1.9);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      // Labels follow the reader's text size, not a fixed pixel count.
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const family = getComputedStyle(canvas).fontFamily || "monospace";
      scene.resize(width, height, dpr, rootPx * 0.6875, family);
      sized = true;
      // Resizing clears the canvas, so paint now rather than wait for a tick.
      render();
      sync();
    };

    controls.current = {
      toggle() {
        playingRef.current = !playingRef.current;
        if (playingRef.current) target = null;
        setPlaying(playingRef.current);
        sync();
      },
      step() {
        playingRef.current = false;
        setPlaying(false);
        const next = stops.find((s) => s.g > g + 0.05);
        if (!next) {
          g = stops[0].g;
          target = null;
        } else if (!motionAllowed) {
          g = next.g;
          target = null;
        } else {
          // Into a new take, start a beat before its first change; within one, carry on from here.
          if (next.take !== frameAt(story, g).take) g = leads[next.take];
          target = next.g;
        }
        render();
        sync();
      },
      back() {
        playingRef.current = false;
        setPlaying(false);
        const before = stops.filter((s) => s.g < g - 0.05);
        g = (before.length ? before[before.length - 1] : stops[stops.length - 1]).g;
        target = null;
        render();
        sync();
      },
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(layout) : null;
    resizeObserver?.observe(wrap);
    if (!resizeObserver) window.addEventListener("resize", layout);
    layout();

    const viewObserver =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              onScreen = entries[entries.length - 1]?.isIntersecting ?? false;
              sync();
            },
            { rootMargin: "80px" },
          )
        : null;
    viewObserver?.observe(canvas);
    document.addEventListener("visibilitychange", sync);

    // The theme can change while the page is open. Colors are read from tokens, so read them again.
    const themeObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            scene.setPalette(readPalette(canvas));
            render();
          })
        : null;
    themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    // Development only: drive the figure to an exact moment. Vite replaces
    // import.meta.env.DEV with false in a build, so none of this ships.
    let devWindow: (Window & { __bgp?: DevHandle }) | null = null;
    if (import.meta.env.DEV) {
      devWindow = window;
      const seek = (value: number) => {
        playingRef.current = false;
        setPlaying(false);
        target = null;
        g = value;
        render();
        sync();
      };
      devWindow.__bgp = { seek, duration, stops };
    }

    return () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      resizeObserver?.disconnect();
      if (!resizeObserver) window.removeEventListener("resize", layout);
      viewObserver?.disconnect();
      themeObserver?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      if (devWindow) delete devWindow.__bgp;
      controls.current = { toggle() {}, step() {}, back() {} };
    };
  }, [story, motionAllowed]);

  const style: CSSProperties = {
    maxWidth: typeof maxWidth === "number" ? `${maxWidth}px` : maxWidth,
  };

  const button =
    "shrink-0 rounded border border-[hsl(var(--brand-iron))] px-3 py-2 font-mono-tight text-[0.625rem] uppercase tracking-[0.2em] text-[hsl(var(--brand-bone-dim))] transition-colors hover:text-[hsl(var(--brand-bone))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))]";

  return (
    <figure className={`mx-auto w-full ${className ?? ""}`} style={style} data-testid="bgp-propagation">
      <div
        ref={wrapRef}
        className="overflow-hidden rounded-md border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-graphite))]"
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={ALT}
          className="block w-full font-mono-tight"
        />
        {/* The routes one AS holds, in the form a router prints them. */}
        <div
          aria-hidden="true"
          className="border-t border-[hsl(var(--brand-iron))] px-4 py-3 font-mono-tight text-[0.6875rem] leading-[1.7] text-[hsl(var(--brand-ash))]"
          data-testid="bgp-readout"
        >
          <div className="flex items-baseline justify-between gap-4">
            <span className="text-[hsl(var(--brand-bone))]">AS{view.readout.as}</span>
            <span>{PREFIX}</span>
          </div>
          <div>AS_PATH</div>
          <div className="min-h-[5.1em]">
            {view.readout.rows.map((row) => (
              <div
                key={row.path.join(".")}
                className={
                  row.rogue
                    ? "text-[hsl(var(--brand-amber))]"
                    : row.best
                      ? "text-[hsl(var(--brand-bone))]"
                      : undefined
                }
              >
                <span className="inline-block w-[2ch]">{row.best ? ">" : ""}</span>
                {row.path.join(" ")}
              </div>
            ))}
          </div>
        </div>
      </div>

      <figcaption className="mt-3 space-y-2 text-[0.8125rem] leading-relaxed text-[hsl(var(--brand-bone-dim))]">
        <div className="flex items-start justify-between gap-4">
          <span className="font-mono-tight text-[0.625rem] uppercase tracking-[0.3em] text-[hsl(var(--brand-ash))]">
            BGP convergence, time compressed
          </span>
          <span className="flex shrink-0 gap-2">
            <button type="button" onClick={() => controls.current.back()} className={button} data-testid="bgp-back">
              Back
            </button>
            {motionAllowed && (
              <button
                type="button"
                onClick={() => controls.current.toggle()}
                aria-pressed={!playing}
                className={button}
                data-testid="bgp-play"
              >
                {playing ? "Pause" : "Play"}
              </button>
            )}
            <button type="button" onClick={() => controls.current.step()} className={button} data-testid="bgp-step">
              Step
            </button>
          </span>
        </div>
        {/* Sized for the longest caption so the article below does not move. */}
        <span
          className="block min-h-[8.6em] sm:min-h-[5.1em]"
          aria-live={playing && motionAllowed ? "off" : "polite"}
          data-testid="bgp-caption"
        >
          {view.caption}
        </span>
      </figcaption>
    </figure>
  );
}

export default BgpPropagation;
