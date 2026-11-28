/**
 * Memory pressure to an OOM kill, as a stacked bar that fills and then gives.
 *
 * The contract with the page:
 *
 *   - It plays once when it first scrolls into view, and only while it can be
 *     seen: an IntersectionObserver and the Page Visibility API both gate the
 *     frame loop. It runs longer than five seconds beside text, so one button
 *     is Pause, then Play, then Replay.
 *   - With prefers-reduced-motion, or Save-Data or a 2g connection, there is
 *     no loop at all: one still frame, the moment the killer has chosen, which
 *     has the whole argument in it. The two runs can still be switched.
 *   - It needs no WebGL and no canvas, only SVG, so it renders everywhere.
 *     Without ResizeObserver or IntersectionObserver it falls back to a window
 *     resize listener and to being treated as on screen.
 *   - The SVG is a picture (role="img" with a text alternative), the caption
 *     is real text, and the buttons are the only keyboard stops.
 *
 * What it shows and why it is shaped this way is in scene.ts, and the drawing
 * is in Chart.tsx.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useHeavySceneAllowed } from "@/lib/motion/useHeavySceneAllowed";
import { Chart, chartHeight } from "./Chart";
import { sceneAt, timelineOf, VARIANTS, type VariantId } from "./scene";

type Mode = "idle" | "playing" | "paused" | "ended";

interface Copy {
  alt: string;
  caption: string;
}

const COPY: Record<VariantId, Copy> = {
  container: {
    alt:
      "A bar showing a cgroup's memory up to its memory.max limit, split into the anonymous memory of four tasks and the page cache, " +
      "and a second, shorter bar for swap. The tasks' memory grows. The page cache shrinks to a sliver, then anonymous pages move into swap until swap is full. " +
      "Four score bars then appear one at a time, one per task, each made of resident memory, swapped memory and the memory-sized effect of oom_score_adj. " +
      "A marker follows the highest score and ends on the victim, whose memory and swap are then freed.",
    caption:
      "A container's cgroup fills to memory.max. Usage counts page cache, so the cache gives way first. Then anonymous pages go to swap, which is counted apart from memory.max. " +
      "Once swap is full, reclaim cannot lower usage and the OOM killer runs inside the cgroup. " +
      "Each row is one task's score: resident memory, swapped memory and oom_score_adj as a quantity of memory (page tables are in the score too, but too small to see), all in the scale of the bar above. " +
      "The highest score is the victim. Here that is the worker, set to +200, and not the API, which has the largest resident set but is set to -200.",
  },
  scoped: {
    alt:
      "A bar for the host's memory with three framed regions: a cgroup with a hard limit holding three tasks and page cache, a second cgroup without a limit holding one large and one small task, and free host memory. " +
      "The limited cgroup fills to its limit while the host still has free memory. Three score bars appear, one for each task in the limited cgroup only, and a marker ends on the victim, which is then freed. " +
      "The large task in the other cgroup is never scored and keeps running.",
    caption:
      "The same host with a second cgroup that has no limit. The limited cgroup runs out and the killer runs, but it scores only the tasks inside that cgroup. " +
      "The largest process on the host belongs to the other cgroup, is never a candidate, and the host still has free memory. " +
      "The kernel's oom-kill: line says which case you had: constraint=CONSTRAINT_MEMCG, oom_memcg= for the cgroup whose limit was hit, and task_memcg= for the cgroup the victim was in.",
  },
};

const BUTTON =
  "inline-flex min-h-[32px] items-center rounded-md border border-[hsl(var(--brand-iron))] px-3 font-mono-tight text-[0.625rem] uppercase tracking-[0.2em] text-[hsl(var(--brand-ash))] transition-colors hover:text-[hsl(var(--brand-bone))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))]";
const BUTTON_ON = "border-[hsl(var(--brand-bone-dim))] text-[hsl(var(--brand-bone))]";

interface SeekHook {
  seek: (variant: VariantId, seconds: number) => void;
  duration: (variant: VariantId) => number;
}

/**
 * Lets a capture script put the figure at an exact time. Development only:
 * the condition is a build-time constant, so production drops all of it.
 */
function useDevSeek(hook: SeekHook) {
  useEffect(() => {
    const host = window as unknown as { __oomPressure?: SeekHook };
    host.__oomPressure = hook;
    return () => {
      delete host.__oomPressure;
    };
  }, [hook]);
}
const useDevSeekIfDev = import.meta.env.DEV ? useDevSeek : () => {};

export interface OomPressureProps {
  /** Widest the figure may grow: a px number or any CSS length. */
  maxWidth?: number | string;
}

export function OomPressure({ maxWidth = 760 }: OomPressureProps) {
  const uid = useId().replace(/:/g, "");
  const motionAllowed = useHeavySceneAllowed();
  const wrapRef = useRef<HTMLDivElement>(null);

  const [variant, setVariant] = useState<VariantId>("container");
  const [t, setT] = useState(0);
  const [mode, setMode] = useState<Mode>("idle");
  const [width, setWidth] = useState(0);
  const [onScreen, setOnScreen] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  // The loop reads time from a ref so a frame never waits on a render.
  const clock = useRef(0);

  const timeline = timelineOf(variant);
  const { duration } = timeline;

  // The size the picture is drawn at, in the pixels it is shown at.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => setWidth(Math.floor(wrap.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Whether it can be seen at all. Without the observer, assume it can.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    if (typeof IntersectionObserver === "undefined") {
      setOnScreen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => setOnScreen(entries[entries.length - 1]?.isIntersecting ?? false),
      { threshold: 0.35 },
    );
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const sync = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  // The first time it is on screen, play it once from the top.
  useEffect(() => {
    if (motionAllowed && onScreen) setMode((m) => (m === "idle" ? "playing" : m));
  }, [motionAllowed, onScreen]);

  const running = motionAllowed && mode === "playing" && onScreen && pageVisible;

  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // Clamp the step so coming back from a hidden tab does not jump ahead.
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      clock.current = Math.min(duration, clock.current + dt);
      setT(clock.current);
      if (clock.current >= duration) {
        setMode("ended");
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running, duration]);

  const choose = useCallback(
    (next: VariantId) => {
      clock.current = 0;
      setT(0);
      setVariant(next);
      // A reader who asks for the other run gets it played, unless motion is off.
      setMode(motionAllowed ? "playing" : "idle");
    },
    [motionAllowed],
  );

  const seekHook = useRef<SeekHook>({
    seek: () => {},
    duration: (v) => timelineOf(v).duration,
  });
  seekHook.current.seek = (next, seconds) => {
    choose(next);
    clock.current = seconds;
    setT(seconds);
    setMode("paused");
  };
  useDevSeekIfDev(seekHook.current);

  const transport = () => {
    if (mode === "playing") {
      setMode("paused");
    } else if (mode === "ended") {
      clock.current = 0;
      setT(0);
      setMode("playing");
    } else {
      setMode("playing");
    }
  };

  const shown = motionAllowed ? t : timeline.poster;
  const height = width > 0 ? chartHeight(width) : 0;
  const style = { maxWidth: typeof maxWidth === "number" ? `${maxWidth}px` : maxWidth };

  return (
    <figure className="mx-auto w-full" style={style} data-testid="oom-pressure" data-variant={variant} data-running={running}>
      <div
        ref={wrapRef}
        className="overflow-hidden rounded-md border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-graphite))]"
        style={{ height: height || undefined, minHeight: height ? undefined : 240 }}
      >
        {width > 0 && (
          <Chart scene={sceneAt(variant, shown)} width={width} uid={uid} label={COPY[variant].alt} />
        )}
      </div>

      <figcaption className="mt-3 space-y-3 text-[0.8125rem] leading-relaxed text-[hsl(var(--brand-bone-dim))]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Which run to show" className="flex gap-2">
            {VARIANTS.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={variant === v.id}
                onClick={() => choose(v.id)}
                className={`${BUTTON} ${variant === v.id ? BUTTON_ON : ""}`}
                data-testid={`oom-pressure-${v.id}`}
              >
                {v.label}
              </button>
            ))}
          </div>
          {motionAllowed && (
            <button type="button" onClick={transport} className={BUTTON} data-testid="oom-pressure-transport">
              {mode === "playing" ? "Pause" : mode === "ended" ? "Replay" : "Play"}
            </button>
          )}
        </div>
        <p>{COPY[variant].caption}</p>
      </figcaption>
    </figure>
  );
}

export default OomPressure;
