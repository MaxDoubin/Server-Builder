/**
 * One packet's path through the Linux netfilter hooks, as a drawing.
 *
 * SVG on purpose. It is lines, bars and one moving dot, so it needs no WebGL
 * and no canvas, it is typeset by the browser in the site's own face, and it
 * takes its colors from the --brand-* tokens, which means the light theme, the
 * high-contrast setting and a theme switch all apply with no code here.
 *
 * The contract with the page:
 *
 *   - The journey plays once when the figure first comes into view, then
 *     rests with its path inked in. Nothing loops, so there is nothing to
 *     pause. Replay, or choosing a journey, runs it again.
 *   - It advances only while it can be seen: an IntersectionObserver and the
 *     Page Visibility API both gate the frame loop.
 *   - With prefers-reduced-motion there is no loop at all. Every journey is
 *     shown as its settled frame, and the journey buttons still work.
 *   - The drawing is one image with a text alternative that follows the
 *     chosen journey. The controls are a radio group (arrow keys move and
 *     select) and a Replay button.
 *
 * Geometry is in layout.ts, timing in motion.ts, the facts in hooks.ts.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useReducedMotion } from "@/lib/motion/useReducedMotion";
import {
  describeJourney,
  JOURNEY_ORDER,
  JOURNEYS,
  type HookId,
  type JourneyId,
} from "./hooks";
import { layout, type DiamondGeom, type Geometry, type Pt, type Rect } from "./layout";
import { buildMotion, LEAD, litLevel, type Motion } from "./motion";

/* The size of label text, as a fraction of the root size. */
const LABEL_REM = 0.6875;
const HOOK_ORDER: readonly HookId[] = ["prerouting", "input", "forward", "output", "postrouting"];

/* Everything is painted from the site's tokens, so both themes work. */
const INK = "hsl(var(--brand-iron))";
/* Wires carry the path, so they sit a step above the outlines of the things they join. */
const WIRE_INK = "hsl(var(--brand-ash) / 0.5)";
const PLATE = "hsl(var(--brand-graphite))";
const BAR = "hsl(var(--brand-carbon))";
const SIGNAL = "hsl(var(--brand-signal))";
const SIGNAL_WASH = "hsl(var(--brand-signal) / 0.2)";
const CYAN = "hsl(var(--brand-cyan))";
const CYAN_WASH = "hsl(var(--brand-cyan) / 0.2)";
const TEXT = "hsl(var(--brand-bone))";
const TEXT_DIM = "hsl(var(--brand-bone-dim))";

const LABEL_STYLE = { fontSize: `${LABEL_REM}rem` } as const;

/** Seconds a finished run is kept before the loop stops. */
const REST = 0.4;

function polyline(points: readonly Pt[]): string {
  return points.map((p) => `${round(p.x)},${round(p.y)}`).join(" ");
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function diamondPoints(d: DiamondGeom): string {
  return polyline([
    { x: d.cx, y: d.cy - d.r },
    { x: d.cx + d.r, y: d.cy },
    { x: d.cx, y: d.cy + d.r },
    { x: d.cx - d.r, y: d.cy },
  ]);
}

interface PaintTargets {
  lit: Map<string, SVGElement>;
  trail: SVGPolylineElement;
  packet: SVGGElement;
}

function collect(svg: SVGSVGElement): PaintTargets | null {
  const trail = svg.querySelector<SVGPolylineElement>("[data-trail]");
  const packet = svg.querySelector<SVGGElement>("[data-packet]");
  if (!trail || !packet) return null;
  const lit = new Map<string, SVGElement>();
  svg.querySelectorAll<SVGElement>("[data-lit]").forEach((el) => lit.set(el.dataset.lit ?? "", el));
  return { lit, trail, packet };
}

/**
 * Write one frame. `t` past the end of the run paints the settled picture:
 * the path inked, every row it passed softly lit, no packet.
 */
function paint(targets: PaintTargets, motion: Motion, t: number, em: number, endsInProcess: boolean) {
  for (const [key, el] of targets.lit) {
    const level = litLevel(t, motion.markTimes.get(key));
    const value = level.toFixed(3);
    if (el.style.opacity !== value) el.style.opacity = value;
  }

  const settled = t >= motion.duration + REST;
  const { x, y, s } = motion.at(Math.min(t, motion.duration));
  targets.trail.style.strokeDasharray = `${round(s)} ${round(motion.total + 1)}`;

  // Born fading in; leaves by the plate's edge, or is absorbed by the process.
  const lead = Math.min(1, Math.max(0, t / LEAD));
  const out = endsInProcess
    ? Math.min(1, Math.max(0, (t - motion.duration) / 0.3))
    : Math.min(1, Math.max(0, (s - (motion.total - 22 * (em / 11))) / (22 * (em / 11))));
  const opacity = settled ? 0 : lead * (1 - out);
  targets.packet.style.opacity = opacity.toFixed(3);
  targets.packet.setAttribute("transform", `translate(${round(x)} ${round(y)})`);
}

function Wires({ geometry }: { geometry: Geometry }) {
  return (
    <g fill="none" stroke={WIRE_INK} strokeWidth={1.25}>
      {geometry.wires.map((points, i) => (
        <polyline key={i} points={polyline(points)} />
      ))}
      <circle cx={geometry.merge.x} cy={geometry.merge.y} r={2.5} fill={WIRE_INK} stroke="none" />
    </g>
  );
}

function Arrowheads({ geometry }: { geometry: Geometry }) {
  return (
    <g fill={WIRE_INK}>
      {geometry.arrows.map(({ at }, i) => (
        <polygon key={i} points={polyline([{ x: at.x - 3.5, y: at.y - 6 }, { x: at.x + 3.5, y: at.y - 6 }, at])} />
      ))}
    </g>
  );
}

function LitRect({ rect, litKey, wash, edge }: { rect: Rect; litKey: string; wash: string; edge: string }) {
  return (
    <rect
      x={rect.x}
      y={rect.y}
      width={rect.w}
      height={rect.h}
      rx={2.5}
      fill={wash}
      stroke={edge}
      strokeWidth={1.25}
      opacity={0}
      data-lit={litKey}
    />
  );
}

function Stacks({ geometry }: { geometry: Geometry }) {
  return (
    <g>
      {HOOK_ORDER.map((hook) => {
        const stack = geometry.stacks[hook];
        return (
          <g key={hook}>
            <rect
              x={stack.title.x}
              y={stack.title.y}
              width={stack.title.w}
              height={stack.title.h}
              rx={2.5}
              fill={BAR}
              stroke={INK}
              strokeWidth={1.25}
            />
            <LitRect rect={stack.title} litKey={stack.titleKey} wash={SIGNAL_WASH} edge={SIGNAL} />
            <text
              x={stack.cx}
              y={stack.title.y + stack.title.h / 2}
              dy="0.35em"
              textAnchor="middle"
              fill={TEXT}
              style={LABEL_STYLE}
            >
              {hook}
            </text>
            {stack.rows.map((row) => {
              const conntrack = row.stage.kind === "conntrack";
              return (
                <g key={row.key}>
                  <rect
                    x={row.rect.x}
                    y={row.rect.y}
                    width={row.rect.w}
                    height={row.rect.h}
                    rx={2.5}
                    fill={PLATE}
                    stroke={INK}
                    strokeWidth={1.25}
                  />
                  {conntrack && (
                    <rect
                      x={row.rect.x + 3}
                      y={row.rect.y + 3.5}
                      width={2}
                      height={row.rect.h - 7}
                      rx={1}
                      fill={CYAN}
                      opacity={0.8}
                    />
                  )}
                  <LitRect
                    rect={row.rect}
                    litKey={row.key}
                    wash={conntrack ? CYAN_WASH : SIGNAL_WASH}
                    edge={conntrack ? CYAN : SIGNAL}
                  />
                  <text
                    x={row.rect.x + row.rect.w / 2}
                    y={row.cy}
                    dy="0.35em"
                    textAnchor="middle"
                    fill={TEXT_DIM}
                    style={LABEL_STYLE}
                  >
                    {row.stage.name}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
}

function Decision({ d }: { d: DiamondGeom }) {
  return (
    <g>
      <polygon points={diamondPoints(d)} fill={PLATE} stroke={INK} strokeWidth={1.25} strokeLinejoin="miter" />
      <polygon
        points={diamondPoints(d)}
        fill={SIGNAL_WASH}
        stroke={SIGNAL}
        strokeWidth={1.25}
        strokeLinejoin="miter"
        opacity={0}
        data-lit={d.key}
      />
    </g>
  );
}

function Process({ geometry }: { geometry: Geometry }) {
  const { rect, key, cx, cy } = geometry.process;
  // A shell prompt, drawn rather than written: a process, with no word on it.
  const s = rect.h / 26;
  const prompt = polyline([
    { x: cx - 11 * s, y: cy - 5 * s },
    { x: cx - 5 * s, y: cy },
    { x: cx - 11 * s, y: cy + 5 * s },
  ]);
  return (
    <g>
      <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={3} fill={PLATE} stroke={INK} strokeWidth={1.25} />
      <polyline points={prompt} fill="none" stroke={INK} strokeWidth={1.5} strokeLinejoin="miter" />
      <line x1={cx} x2={cx + 11 * s} y1={cy + 5 * s} y2={cy + 5 * s} stroke={INK} strokeWidth={1.5} />
      <rect
        x={rect.x}
        y={rect.y}
        width={rect.w}
        height={rect.h}
        rx={3}
        fill={SIGNAL_WASH}
        stroke={SIGNAL}
        strokeWidth={1.25}
        opacity={0}
        data-lit={key}
      />
    </g>
  );
}

export default function NetfilterHooks() {
  const reduced = useReducedMotion();
  const [journey, setJourney] = useState<JourneyId>("inbound");
  const [size, setSize] = useState<{ width: number; em: number } | null>(null);

  const plateRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const radioRefs = useRef<Partial<Record<JourneyId, HTMLButtonElement | null>>>({});

  // The run lives in refs: pausing, resizing or re-rendering must not restart it.
  const journeyRef = useRef(journey);
  const clockRef = useRef(0);
  const playingRef = useRef(false);
  const startedRef = useRef(false);
  const syncRef = useRef<() => void>(() => {});
  const repaintRef = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const plate = plateRef.current;
    if (!plate) return;
    const measure = () => {
      const width = Math.floor(plate.clientWidth);
      if (width <= 0) return;
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const em = Math.round(rootPx * LABEL_REM * 100) / 100;
      setSize((prev) => (prev && prev.width === width && prev.em === em ? prev : { width, em }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(plate);
    return () => observer.disconnect();
  }, []);

  const geometry = useMemo(() => (size ? layout(size.width, size.em) : null), [size]);

  const motions = useMemo(() => {
    if (!geometry || !size) return null;
    const make = (id: JourneyId) =>
      buildMotion(geometry.tracks[id], size.em, JOURNEYS[id].from === "process", JOURNEYS[id].to === "process");
    return { inbound: make("inbound"), forwarded: make("forwarded"), generated: make("generated") };
  }, [geometry, size]);

  /** Start the chosen journey from the top. */
  const restart = () => {
    clockRef.current = 0;
    playingRef.current = true;
    startedRef.current = true;
    // Repaint before the loop's first frame, so a new journey never shows
    // for one frame with the last one's lit rows on it.
    repaintRef.current();
    syncRef.current();
  };

  // Before paint, for the same reason: the new path is already in the markup.
  useLayoutEffect(() => {
    journeyRef.current = journey;
    if (reduced) {
      // Nothing to play: the settled frame of this journey, drawn by frameNow.
      clockRef.current = 0;
      playingRef.current = false;
      repaintRef.current();
    } else if (startedRef.current) {
      restart();
    } else {
      clockRef.current = 0;
      repaintRef.current();
    }
  }, [journey, reduced]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !motions || !size) return;
    const targets = collect(svg);
    if (!targets) return;

    const em = size.em;
    let frame = 0;
    let last = 0;
    let onScreen = typeof IntersectionObserver === "undefined";

    const frameNow = () => {
      const id = journeyRef.current;
      const motion = motions[id];
      const t = reduced ? motion.duration + REST : clockRef.current;
      paint(targets, motion, t, em, JOURNEYS[id].to === "process");
    };

    const tick = (now: number) => {
      // Clamp the step so a resume after a long pause does not jump ahead.
      clockRef.current += Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      frameNow();
      if (clockRef.current >= motions[journeyRef.current].duration + REST) {
        playingRef.current = false;
        stop();
        return;
      }
      frame = requestAnimationFrame(tick);
    };

    function stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      svg!.dataset.running = "false";
    }

    /** Run the loop only while everything that gates it allows. */
    const sync = () => {
      if (reduced) return;
      if (onScreen && !startedRef.current) {
        // First time in view: play from the top.
        clockRef.current = 0;
        playingRef.current = true;
        startedRef.current = true;
      }
      const run = playingRef.current && onScreen && !document.hidden;
      if (run && !frame) {
        last = performance.now();
        svg!.dataset.running = "true";
        frame = requestAnimationFrame(tick);
      } else if (!run) {
        stop();
      }
    };

    syncRef.current = sync;
    repaintRef.current = frameNow;
    // A resize replaces the markup: put the run's current frame back.
    frameNow();

    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          onScreen = entries[entries.length - 1]?.isIntersecting ?? false;
          sync();
        },
        { threshold: 0.3 },
      );
      observer.observe(svg);
    } else {
      sync();
    }
    document.addEventListener("visibilitychange", sync);

    // Dev only: drive the clock by hand so frames can be captured exactly.
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__netfilterSeek = (seconds: number) => {
        playingRef.current = false;
        stop();
        clockRef.current = seconds;
        startedRef.current = true;
        frameNow();
        return motions[journeyRef.current].duration + REST;
      };
    }

    return () => {
      stop();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      syncRef.current = () => {};
      repaintRef.current = () => {};
      if (import.meta.env.DEV) delete (window as unknown as Record<string, unknown>).__netfilterSeek;
    };
  }, [motions, size, reduced]);

  const onRadioKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = JOURNEY_ORDER.indexOf(journey);
    let next = at;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (at + 1) % JOURNEY_ORDER.length;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (at + JOURNEY_ORDER.length - 1) % JOURNEY_ORDER.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = JOURNEY_ORDER.length - 1;
    else return;
    event.preventDefault();
    const id = JOURNEY_ORDER[next];
    setJourney(id);
    radioRefs.current[id]?.focus();
  };

  const current = JOURNEYS[journey];

  return (
    <figure className="mx-auto w-full max-w-[30rem]" data-testid="netfilter-hooks">
      <div ref={plateRef} className="overflow-hidden rounded-md border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-graphite))]">
        {geometry && (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${round(geometry.width)} ${round(geometry.height)}`}
            role="img"
            aria-label={describeJourney(current)}
            className="block h-auto w-full font-mono-tight"
            data-running="false"
          >
            <Wires geometry={geometry} />
            <polyline
              points={polyline(geometry.tracks[journey].points)}
              fill="none"
              stroke={SIGNAL}
              strokeWidth={1.75}
              strokeLinejoin="miter"
              strokeDasharray="0 99999"
              data-trail=""
            />
            <Arrowheads geometry={geometry} />
            <Decision d={geometry.routeIn} />
            <Decision d={geometry.routeOut} />
            <Process geometry={geometry} />
            <Stacks geometry={geometry} />
            <g opacity={0} data-packet="">
              <circle r={9} fill="none" stroke={SIGNAL} strokeWidth={1.25} opacity={0.4} />
              <circle r={4.5} fill={SIGNAL} />
            </g>
          </svg>
        )}
      </div>

      <figcaption className="mt-4 space-y-3 text-[0.8125rem] leading-relaxed text-[hsl(var(--brand-bone-dim))]">
        <span className="block font-mono-tight text-[0.625rem] uppercase tracking-[0.3em] text-[hsl(var(--brand-ash))]">
          One packet through the netfilter hooks
        </span>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div role="radiogroup" aria-label="Journey" className="inline-flex">
            {JOURNEY_ORDER.map((id, i) => {
              const selected = id === journey;
              return (
                <button
                  key={id}
                  ref={(el) => {
                    radioRefs.current[id] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => (selected ? restart() : setJourney(id))}
                  onKeyDown={onRadioKey}
                  className={`min-h-[36px] border px-2 font-mono-tight text-[0.625rem] uppercase tracking-[0.12em] sm:px-3 sm:tracking-[0.2em] transition-colors focus-visible:relative focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))] ${
                    i === 0 ? "rounded-l" : "-ml-px"
                  } ${i === JOURNEY_ORDER.length - 1 ? "rounded-r" : ""} ${
                    selected
                      ? "relative border-[hsl(var(--brand-signal))] bg-[hsl(var(--brand-signal)/0.12)] text-[hsl(var(--brand-signal))]"
                      : "border-[hsl(var(--brand-iron))] text-[hsl(var(--brand-bone-dim))] hover:text-[hsl(var(--brand-bone))]"
                  }`}
                >
                  {JOURNEYS[id].label}
                </button>
              );
            })}
          </div>
          {!reduced && (
            <button
              type="button"
              onClick={restart}
              className="min-h-[36px] rounded border border-[hsl(var(--brand-iron))] px-2 font-mono-tight text-[0.625rem] uppercase tracking-[0.12em] sm:px-3 sm:tracking-[0.2em] text-[hsl(var(--brand-bone-dim))] transition-colors hover:text-[hsl(var(--brand-bone))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))]"
              data-testid="netfilter-replay"
            >
              Replay
            </button>
          )}
        </div>

        {/* Sized for the longest summary so the article below does not move. */}
        <p aria-live="polite" className="min-h-[7.5em] sm:min-h-[5.5em]">
          {current.summary}
        </p>
        <p className="text-[0.75rem] text-[hsl(var(--brand-ash))]">
          Each bar is a hook. Its rows run top to bottom in priority order, lowest first, and the rows with a cyan
          mark are connection tracking. Diamonds are routing decisions. The packet is the first of its flow, so the
          nat rows see it; later packets of the flow are translated by connection tracking and skip them.
        </p>
      </figcaption>
    </figure>
  );
}
