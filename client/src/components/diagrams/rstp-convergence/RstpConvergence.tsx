/**
 * Rapid Spanning Tree on a ring of four switches: BPDUs elect a root, ports
 * take roles, one port blocks the loop, and when a link fails the blocked
 * port is brought back by a proposal and an agreement.
 *
 * The contract with the page:
 *
 *   - It plays once when it scrolls into view and then holds its last frame.
 *     It only runs while it can be seen: an IntersectionObserver and the
 *     Page Visibility API both gate the clock.
 *   - Play, Step and the four beats are real buttons. Step runs to the end
 *     of the current beat and stops there, on a frame with nothing mid-air.
 *   - With prefers-reduced-motion, Save-Data or a 2g connection nothing
 *     moves by itself. The settled final frame is shown and the same
 *     controls jump between the beats' end frames, without travel.
 *   - Without IntersectionObserver it does not autoplay: it shows the final
 *     frame and waits to be asked. Without ResizeObserver it measures on
 *     window resize instead.
 *   - The drawing is a text alternative away from being a picture of
 *     nothing: the SVG carries a full description, and a polite live region
 *     reads out a beat only when the reader moves to it.
 *
 * The protocol is in rstp.ts, the geometry and per-frame state in scene.ts
 * and the drawing in Diagram.tsx.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useHeavySceneAllowed } from "@/lib/motion/useHeavySceneAllowed";
import { Diagram } from "./Diagram";
import { PortGlyph, TOKEN } from "./glyphs";
import { frameAt, layout, TRACE } from "./scene";

interface Beat {
  label: string;
  /** Read out when the reader jumps to the beat or steps into it. */
  spoken: string;
}

const BEATS: Beat[] = [
  {
    label: "Election",
    spoken:
      "Election. Each switch powers on and sends BPDUs naming itself as root. SW1 has the lowest bridge priority, so its name replaces the others. " +
      "SW2 and SW4 each end with a root port toward SW1 and a designated port. SW3 gets a root port toward SW2 and an alternate port toward SW4. Every port is still discarding.",
  },
  {
    label: "Converge",
    spoken:
      "Convergence. SW1 proposes on both its ports, and SW2 and SW4 each agree after blocking their other ports, then propose in turn. " +
      "SW3 agrees to both. SW1 to SW2, SW2 to SW3 and SW1 to SW4 forward. SW3's alternate port stays discarding, which breaks the loop, and hellos keep crossing it.",
  },
  {
    label: "Failure",
    spoken:
      "Failure. The link between SW1 and SW4 fails. SW4 lost its root port and has no alternate port, so it claims to be the root. " +
      "SW3's alternate port hears that claim, which is worse than what SW3 knows, so it becomes a designated port.",
  },
  {
    label: "Recovery",
    spoken:
      "Recovery. SW3's new designated port proposes, naming SW1 as root. SW4 takes it as its root port, finishes its sync and sends the agreement. " +
      "SW3's port passes through learning to forwarding, and the ring is a line again with no timer involved.",
  },
];

const ALT =
  "Diagram of four switches, SW1 to SW4, cabled in a ring. BPDUs flow between them and SW1, which has the lowest bridge priority, is elected root. " +
  "Ports take the roles root, designated and alternate, and the port on SW3 facing SW4 is the alternate, discarding, so the ring has no loop. " +
  "Then the link between SW1 and SW4 fails. SW4 claims to be root, SW3's alternate port becomes designated and proposes, SW4 agrees, and the port moves to forwarding.";

const STARTS = TRACE.beatStarts;
const STOPS = [...STARTS.slice(1), TRACE.end];
const IO = typeof IntersectionObserver !== "undefined";

/** Beat shown as current at time t. A boundary belongs to the beat it ends. */
function beatAt(t: number): number {
  const i = STOPS.findIndex((stop) => t <= stop + 1e-6);
  return i < 0 ? STOPS.length - 1 : i;
}

const btnClass =
  "min-h-9 rounded border border-[hsl(var(--brand-iron))] px-3 font-mono-tight text-[0.625rem] uppercase tracking-[0.2em] " +
  "text-[hsl(var(--brand-bone-dim))] transition-colors hover:text-[hsl(var(--brand-bone))] " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))]";

export function RstpConvergence() {
  const motionAllowed = useHeavySceneAllowed();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  // Scene clock. The ref is what the loop reads; the state is what draws.
  const autoplay = motionAllowed && IO;
  const [t, setT] = useState(autoplay ? 0 : TRACE.end);
  const tRef = useRef(t);
  const [playing, setPlaying] = useState(false);
  const stopAtRef = useRef<number | null>(null);
  const [onScreen, setOnScreen] = useState(!IO);
  const [tabVisible, setTabVisible] = useState(() => typeof document === "undefined" || !document.hidden);
  const startedRef = useRef(!IO);
  const [spoken, setSpoken] = useState("");

  const seek = (to: number) => {
    tRef.current = to;
    setT(to);
  };

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => {
      const width = Math.round(wrap.clientWidth);
      if (width <= 0) return;
      // A phone gets a near square ring: a wide strip would leave the cables
      // too short to tell apart.
      setSize({ width, height: Math.round(width / (width < 520 ? 1.02 : 1.95)) });
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(wrap);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !IO) return;
    const observer = new IntersectionObserver(
      (entries) => setOnScreen(entries[entries.length - 1]?.isIntersecting ?? false),
      { threshold: 0.45 },
    );
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const sync = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  // The first time it is mostly in view it plays itself through, once.
  useEffect(() => {
    if (!onScreen || !autoplay || startedRef.current) return;
    startedRef.current = true;
    setPlaying(true);
  }, [onScreen, autoplay]);

  // A visitor who turns on reduced motion mid-read gets the settled frame.
  useEffect(() => {
    if (motionAllowed) return;
    setPlaying(false);
    stopAtRef.current = null;
    seek(TRACE.end);
  }, [motionAllowed]);

  const running = motionAllowed && playing && onScreen && tabVisible;

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // A long gap, such as coming back to the tab, must not jump the scene.
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const limit = stopAtRef.current ?? TRACE.end;
      const next = Math.min(limit, tRef.current + dt);
      seek(next);
      if (next >= limit) {
        stopAtRef.current = null;
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const frame = useMemo(() => frameAt(t), [t]);
  const lay = useMemo(() => layout(size.width, size.height), [size.width, size.height]);

  const atEnd = t >= TRACE.end - 0.01;
  const beat = beatAt(t);
  const progress = Math.max(0, Math.min(1, (t - STARTS[beat]) / (STOPS[beat] - STARTS[beat])));

  const toggle = () => {
    stopAtRef.current = null;
    if (playing) {
      setPlaying(false);
      return;
    }
    if (atEnd) seek(0);
    setPlaying(true);
  };

  const step = () => {
    // From the last frame, a step starts the first beat over.
    let k = atEnd ? -1 : STOPS.findIndex((stop) => stop > tRef.current + 0.05);
    if (k < 0) {
      seek(0);
      k = 0;
    }
    setSpoken(BEATS[k].spoken);
    if (!motionAllowed) {
      seek(STOPS[k]);
      return;
    }
    stopAtRef.current = STOPS[k];
    setPlaying(true);
  };

  const jump = (k: number) => {
    stopAtRef.current = null;
    setSpoken(BEATS[k].spoken);
    seek(motionAllowed ? STARTS[k] : STOPS[k]);
  };

  // Test hook for frame-by-frame review. Vite removes it from the build.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as Window & { __rstp?: { seek: (to: number) => void; end: number; starts: number[]; stops: number[] } };
    w.__rstp = {
      seek: (to) => {
        setPlaying(false);
        stopAtRef.current = null;
        startedRef.current = true;
        seek(to);
      },
      end: TRACE.end,
      starts: STARTS,
      stops: STOPS,
    };
    return () => {
      delete w.__rstp;
    };
  }, []);

  const playLabel = playing ? "Pause" : atEnd ? "Replay" : "Play";

  return (
    <figure className="mx-auto w-full max-w-[52rem]" data-testid="rstp-convergence">
      <div
        ref={wrapRef}
        className="overflow-hidden rounded-md border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-graphite))]"
        style={{ minHeight: size.height || undefined }}
      >
        {size.width > 0 && <Diagram lay={lay} frame={frame} label={ALT} />}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex items-center gap-2">
          {motionAllowed && (
            <button type="button" onClick={toggle} className={btnClass} data-testid="rstp-play">
              {playLabel}
            </button>
          )}
          <button type="button" onClick={step} className={btnClass} data-testid="rstp-step">
            Step
          </button>
        </div>
        <div className="flex min-w-[16rem] flex-1 gap-1" role="group" aria-label="Beats">
          {BEATS.map((b, k) => (
            <button
              key={b.label}
              type="button"
              onClick={() => jump(k)}
              aria-current={k === beat ? "step" : undefined}
              data-testid={`rstp-beat-${k}`}
              className={
                "relative min-h-9 flex-1 px-1 pb-2 text-left font-mono-tight text-[0.625rem] uppercase tracking-[0.14em] transition-colors " +
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))] " +
                (k === beat
                  ? "text-[hsl(var(--brand-bone))]"
                  : "text-[hsl(var(--brand-ash))] hover:text-[hsl(var(--brand-bone))]")
              }
            >
              {b.label}
              <span aria-hidden className="absolute inset-x-1 bottom-0 h-px bg-[hsl(var(--brand-iron))]">
                <span
                  className="block h-full bg-[hsl(var(--brand-signal))]"
                  style={{ width: `${(k < beat ? 1 : k === beat ? progress : 0) * 100}%` }}
                />
              </span>
            </button>
          ))}
        </div>
      </div>

      <figcaption className="mt-4 space-y-3 text-[0.8125rem] leading-relaxed text-[hsl(var(--brand-bone-dim))]">
        <span className="block">
          Four switches in a ring, each tag a BPDU naming the root bridge it knows. The number under each switch is its bridge priority; the lowest wins.
        </span>
        <Key />
      </figcaption>

      <p className="sr-only" aria-live="polite">
        {spoken}
      </p>
    </figure>
  );
}

/** The marks, once, in the caption: shape for the role, fullness for the state. */
function Key() {
  const roles = [
    ["root", "root"],
    ["designated", "designated"],
    ["alternate", "alternate"],
  ] as const;
  const states = [
    ["discarding", 0],
    ["learning", 0.5],
    ["forwarding", 1],
  ] as const;
  const item = "inline-flex items-center gap-1.5";
  return (
    <span className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono-tight text-[0.625rem] uppercase tracking-[0.14em] text-[hsl(var(--brand-ash))]">
      {roles.map(([role, name]) => (
        <span key={name} className={item}>
          <svg width={18} height={14} viewBox="-9 -7 18 14" aria-hidden>
            <PortGlyph role={role} fill={1} x={0} y={0} />
          </svg>
          {name}
        </span>
      ))}
      <span aria-hidden className="hidden h-3 w-px bg-[hsl(var(--brand-iron))] sm:inline-block" />
      {states.map(([name, fill]) => (
        <span key={name} className={item}>
          <svg width={14} height={14} viewBox="-7 -7 14 14" aria-hidden>
            <PortGlyph role="designated" fill={fill} x={0} y={0} />
          </svg>
          {name}
        </span>
      ))}
      <span aria-hidden className="hidden h-3 w-px bg-[hsl(var(--brand-iron))] sm:inline-block" />
      <span className={item}>
        <svg width={26} height={14} viewBox="0 0 26 14" aria-hidden>
          <rect x={1} y={1.5} width={24} height={11} rx={3.5} fill={TOKEN.ground} stroke={TOKEN.amber} strokeWidth={1.6} />
        </svg>
        proposal
      </span>
      <span className={item}>
        <svg width={26} height={14} viewBox="0 0 26 14" aria-hidden>
          <rect x={1} y={1.5} width={24} height={11} rx={3.5} fill={TOKEN.signal} stroke={TOKEN.signal} strokeWidth={1.2} />
        </svg>
        agreement
      </span>
    </span>
  );
}

export default RstpConvergence;
