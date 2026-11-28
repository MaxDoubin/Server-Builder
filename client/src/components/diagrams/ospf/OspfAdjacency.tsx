/**
 * How two OSPF routers become adjacent, and which ones on a segment do.
 *
 * Canvas 2D, because a handful of lines, cards and labels does not need
 * anything heavier and every browser has it. The figure is a picture of the
 * RFC 2328 neighbor state machine driven by the packets that really cause
 * each change: adjacency.ts runs the protocol, painter.ts draws the result at
 * any time t, and this file is the page contract.
 *
 *   - It plays only while it can be seen: an IntersectionObserver and the
 *     Page Visibility API gate the frame loop. It runs for longer than five
 *     seconds beside text, so a reader can pause it, step through it one
 *     packet at a time in either direction, or jump to a scene.
 *   - With prefers-reduced-motion, Save-Data or a 2g connection there is no
 *     loop. The settled picture is drawn once, and stepping still works: it
 *     jumps between settled frames without animating.
 *   - The canvas carries a text alternative, the caption says in words what
 *     the current packet did, and every control is a real button.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useHeavySceneAllowed } from "@/lib/motion/useHeavySceneAllowed";
import { buildScenes } from "./adjacency";
import { createPainter } from "./painter";
import { readPalette } from "./primitives";
import {
  beatAt,
  createTimeline,
  finalSettle,
  locate,
  nextSettle,
  prevSettle,
  sceneStart,
} from "./timeline";

type Mode = "play" | "pause" | "step";

interface Controls {
  toggle(): void;
  step(): void;
  back(): void;
  scene(index: number): void;
}

declare global {
  interface Window {
    /** Dev only: lets a capture script drive the clock. Compiled out of production. */
    __ospf?: { seek(t: number): void; total: number; scenes: [number, number][]; beats: number[] };
  }
}

export interface OspfAdjacencyProps {
  /** Widest the figure may grow: a px number or any CSS length. */
  maxWidth?: number | string;
}

const SCENE_LABELS = ["Link", "Segment"];

const buttonClass =
  "inline-flex h-8 items-center justify-center rounded border border-[hsl(var(--brand-iron))] px-3 font-mono-tight text-[0.625rem] uppercase tracking-[0.2em] text-[hsl(var(--brand-bone-dim))] transition-colors hover:text-[hsl(var(--brand-bone))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))] aria-pressed:border-[hsl(var(--brand-signal))] aria-pressed:text-[hsl(var(--brand-bone))]";

export function OspfAdjacency({ maxWidth = 760 }: OspfAdjacencyProps) {
  const timeline = useMemo(() => createTimeline(buildScenes()), []);
  const alt = useMemo(() => timeline.tracks.map((track) => track.scene.summary).join(" "), [timeline]);
  const motionAllowed = useHeavySceneAllowed();

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clock = useRef({ t: 0, mode: "play" as Mode, target: 0 });
  const controls = useRef<Controls>({ toggle() {}, step() {}, back() {}, scene() {} });
  const [mode, setMode] = useState<Mode>("play");
  const [view, setView] = useState({ text: "", scene: 0 });

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!wrap || !canvas || !ctx) return;

    const painter = createPainter(ctx, timeline);
    const c = clock.current;
    // A paused figure must still look finished: start past the fade-in, or on
    // the settled picture when nothing is going to move.
    c.t = motionAllowed ? sceneStart(timeline, 0) : finalSettle(timeline, 0);
    c.mode = motionAllowed ? "play" : "pause";
    setMode(c.mode);

    let frame = 0;
    let last = 0;
    let onScreen = typeof IntersectionObserver === "undefined";
    let sized = false;
    let shown = { text: "", scene: -1 };

    const palette = () => painter.setPalette(readPalette(canvas));

    const show = () => {
      painter.draw(c.t);
      const text = beatAt(timeline, c.t)?.text ?? "";
      const scene = locate(timeline, c.t).index;
      if (text !== shown.text || scene !== shown.scene) {
        shown = { text, scene };
        setView(shown);
      }
    };

    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      canvas.dataset.running = "false";
    };

    const tick = (now: number) => {
      // Clamp the step so a resume after a long pause does not jump ahead.
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      if (c.mode === "play") {
        c.t += dt;
        if (c.t >= timeline.total) c.t -= timeline.total;
      } else if (c.mode === "step") {
        c.t = Math.min(c.t + dt, c.target);
        if (c.t >= c.target) {
          c.mode = "pause";
          setMode("pause");
        }
      }
      show();
      if (c.mode === "pause") stop();
      else frame = requestAnimationFrame(tick);
    };

    /** Start or stop the loop to match everything that gates it. */
    const sync = () => {
      const run = motionAllowed && c.mode !== "pause" && onScreen && sized && !document.hidden;
      if (run && !frame) {
        last = performance.now();
        canvas.dataset.running = "true";
        frame = requestAnimationFrame(tick);
      } else if (!run) {
        stop();
      }
    };

    const layout = () => {
      const width = wrap.clientWidth;
      if (width <= 0) return;
      const height = width < 520 ? 300 : Math.min(330, Math.max(290, Math.round(width * 0.4)));
      // Sharp on a phone, but never more than four pixels per CSS pixel.
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      painter.resize(width, height, dpr, rootPx, getComputedStyle(canvas).fontFamily || "monospace");
      palette();
      sized = true;
      // Resizing clears the canvas, so repaint now instead of waiting.
      show();
      sync();
    };

    const jump = (t: number, next: Mode) => {
      c.t = t;
      c.mode = next;
      setMode(next);
      show();
      sync();
    };

    controls.current = {
      toggle: () => jump(c.t, c.mode === "play" ? "pause" : "play"),
      step: () => {
        const target = nextSettle(timeline, c.t);
        // Wrapping round to the first beat, or no motion to show: just land there.
        if (!motionAllowed || target <= c.t + 0.02) {
          jump(target, "pause");
        } else {
          c.target = target;
          jump(c.t, "step");
        }
      },
      back: () => jump(prevSettle(timeline, c.t), "pause"),
      scene: (index) =>
        motionAllowed
          ? jump(sceneStart(timeline, index), "play")
          : jump(finalSettle(timeline, index), "pause"),
    };

    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(layout) : null;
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

    // The site switches theme by class on the root, which the tokens follow.
    const themeObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            palette();
            show();
          })
        : null;
    themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    if (import.meta.env.DEV) {
      window.__ospf = {
        seek: (t) => jump(t, "pause"),
        total: timeline.total,
        scenes: timeline.tracks.map((track) => [track.start, track.end]),
        beats: timeline.beats.map((b) => b.settle),
      };
    }

    return () => {
      stop();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", layout);
      viewObserver?.disconnect();
      themeObserver?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      controls.current = { toggle() {}, step() {}, back() {}, scene() {} };
      if (import.meta.env.DEV) delete window.__ospf;
    };
  }, [timeline, motionAllowed]);

  const style: CSSProperties = { maxWidth: typeof maxWidth === "number" ? `${maxWidth}px` : maxWidth };

  return (
    <figure className="mx-auto w-full" style={style} data-testid="ospf-adjacency">
      {/* The plate is the recessed surface of the theme, so the drawing sits on it in both. */}
      <div
        ref={wrapRef}
        className="overflow-hidden rounded-md border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-void))]"
      >
        <canvas ref={canvasRef} role="img" aria-label={alt} className="block w-full font-mono-tight" />
      </div>

      <figcaption className="mt-3 space-y-3 text-[0.8125rem] leading-relaxed text-[hsl(var(--brand-bone-dim))]">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div role="group" aria-label="Scene" className="flex gap-2">
            {SCENE_LABELS.map((label, i) => (
              <button
                key={label}
                type="button"
                className={buttonClass}
                aria-pressed={view.scene === i}
                onClick={() => controls.current.scene(i)}
              >
                {label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Playback" className="flex gap-2">
            {motionAllowed && (
              <button type="button" className={buttonClass} onClick={() => controls.current.toggle()}>
                {mode === "play" ? "Pause" : "Play"}
              </button>
            )}
            <button type="button" className={buttonClass} onClick={() => controls.current.back()}>
              Back
            </button>
            <button type="button" className={buttonClass} onClick={() => controls.current.step()}>
              Step
            </button>
          </div>
        </div>

        {/* Sized for the longest sentence so the article below does not jump.
            It is announced only when paused or stepping: a loop that spoke every
            packet aloud would be unusable with a screen reader. */}
        <p
          className="min-h-[6.6em] sm:min-h-[3.3em]"
          aria-live={mode === "play" ? "off" : "polite"}
          data-testid="ospf-caption"
        >
          {view.text}
        </p>

        <details className="text-[0.75rem] text-[hsl(var(--brand-ash))]">
          <summary className="cursor-pointer font-mono-tight text-[0.625rem] uppercase tracking-[0.2em] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))]">
            Reading the figure
          </summary>
          <p className="mt-2">
            The circle, square, triangle and diamond are RT1 to RT4, whose router IDs are 1.1.1.1 to 4.4.4.4. A
            Hello lists the routers it has heard as those marks, and its two boxes are the DR field (heavy) and the
            BDR field (light); both are empty while they read 0.0.0.0. The three small squares on a DD are its init,
            more and master bits. The slots under a router are its LSAs: solid is held, dashed is on its request list.
            On the segment, the numeral in each router is its priority, and the line over each pair is that pair's
            neighbor state, drawn from each end: dotted at Init, thin at 2-Way, moving dashes while the adjacency
            forms, heavy at Full.
          </p>
        </details>
      </figcaption>
    </figure>
  );
}

export default OspfAdjacency;
