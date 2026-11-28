/**
 * An animated figure of one recursive DNS lookup, then the same lookup
 * answered from cache, then the cache entry expiring.
 *
 * Plain SVG, a few KB, no WebGL and no canvas: it works in every browser and
 * takes its colors from the site's theme tokens. The story is a pure function
 * of time (script.ts), the geometry is a pure function of width (layout.ts),
 * and Scene.tsx draws one frame. This file only moves the clock.
 *
 * The contract with the page:
 *
 *   - It only runs while it is at least half on screen and the tab is
 *     visible, and starts when it first gets there. It plays once and rests on
 *     the finished frame; Replay runs it again.
 *   - Play/Pause and Step are real buttons. Step plays one stage and stops.
 *   - With prefers-reduced-motion, or Save-Data or a 2g connection, nothing
 *     moves by itself: it shows the finished frame, and Step moves between
 *     stages with an instant change instead of an animation.
 *   - The drawing is a picture with a text alternative. The words under it
 *     describe the stage on screen, and a screen reader hears them only when
 *     the reader has pressed Step.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useHeavySceneAllowed } from "@/lib/motion/useHeavySceneAllowed";
import { makeLayout } from "./layout";
import { Scene } from "./Scene";
import { BEAT_ENDS, CAPTIONS, END, beatOf, frameAt } from "./script";

const ALT =
  "Diagram of a recursive DNS lookup for www.example.com. A stub resolver asks a recursive resolver. " +
  "With an empty cache, the recursive resolver asks a root server, which refers it to the com servers with an NS record. " +
  "It asks a com server, which refers it to the example.com servers with another NS record. " +
  "It asks the authoritative server, which answers with an A record, and the resolver caches all three records and returns the address. " +
  "A second lookup is answered from the cache with no query to any server, while a bar shows the A record's remaining time to live running down. " +
  "When it reaches zero the A record is dropped, the NS records stay, and the next lookup asks the authoritative server directly.";

const BUTTON =
  "min-h-9 rounded border border-[hsl(var(--brand-iron))] px-3 py-1.5 font-mono-tight text-[0.625rem] uppercase tracking-[0.2em] text-[hsl(var(--brand-bone-dim))] transition-colors hover:text-[hsl(var(--brand-bone))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))]";

export function DnsRecursion({ maxWidth = 760 }: { maxWidth?: number }) {
  const motionAllowed = useHeavySceneAllowed();

  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [t, setT] = useState(() => (motionAllowed ? 0 : END));
  const [playing, setPlaying] = useState(motionAllowed);
  const [announce, setAnnounce] = useState("");

  // The loop reads the clock and intent from refs so that pausing never
  // rebuilds it, and is nudged through syncRef when something that gates it
  // changes.
  const tRef = useRef(t);
  const playingRef = useRef(playing);
  const stopAtRef = useRef<number | null>(null);
  const syncRef = useRef<() => void>(() => {});

  const commit = useCallback((next: number) => {
    tRef.current = next;
    setT(next);
  }, []);

  // One unit in the drawing is one CSS pixel, so measure before the first paint.
  useLayoutEffect(() => {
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

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !motionAllowed) return;

    let frame = 0;
    let last = 0;
    // Without IntersectionObserver there is no way to tell, so assume it is seen.
    let onScreen = typeof IntersectionObserver === "undefined";

    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };

    const tick = (now: number) => {
      // Clamp the step so a resume after a long pause does not jump ahead.
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;

      const stopAt = stopAtRef.current ?? END;
      const next = Math.min(stopAt, tRef.current + dt);
      commit(next);
      if (next >= stopAt) {
        // A stage that was stepped to reads aloud once it has finished.
        setAnnounce(stopAtRef.current === null ? "" : CAPTIONS[beatOf(next)]);
        stopAtRef.current = null;
        playingRef.current = false;
        setPlaying(false);
        stop();
        return;
      }
      frame = requestAnimationFrame(tick);
    };

    const sync = () => {
      const run = playingRef.current && onScreen && !document.hidden;
      if (run && !frame) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      } else if (!run) {
        stop();
      }
    };
    syncRef.current = sync;

    let viewObserver: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== "undefined") {
      viewObserver = new IntersectionObserver(
        (entries) => {
          onScreen = (entries[entries.length - 1]?.intersectionRatio ?? 0) >= 0.5;
          sync();
        },
        { threshold: [0, 0.5] },
      );
      viewObserver.observe(wrap);
    }
    document.addEventListener("visibilitychange", sync);
    sync();

    return () => {
      stop();
      viewObserver?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      syncRef.current = () => {};
    };
  }, [motionAllowed, commit]);

  useEffect(() => {
    playingRef.current = playing;
    syncRef.current();
  }, [playing]);

  // If motion is switched off while the page is open, settle on the finished frame.
  useEffect(() => {
    if (motionAllowed) return;
    stopAtRef.current = null;
    playingRef.current = false;
    setPlaying(false);
    commit(END);
  }, [motionAllowed, commit]);

  const onPlayPause = () => {
    stopAtRef.current = null;
    setAnnounce("");
    if (playing) {
      setPlaying(false);
      return;
    }
    if (tRef.current >= END) commit(0);
    setPlaying(true);
  };

  const onStep = () => {
    // A step already running is finished at once, then the next one starts.
    let from = tRef.current;
    if (stopAtRef.current !== null) {
      from = stopAtRef.current;
      commit(from);
    }
    const target = BEAT_ENDS.find((end) => end > from + 1e-6);

    if (!motionAllowed) {
      const next = target ?? BEAT_ENDS[0];
      commit(next);
      setAnnounce(CAPTIONS[beatOf(next)]);
      return;
    }
    if (target === undefined) commit(0);
    stopAtRef.current = target ?? BEAT_ENDS[0];
    setAnnounce("");
    setPlaying(true);
  };

  // Dev only, compiled out of production: `window.__dnsRecursionSeek(seconds)`
  // pauses the figure on that second so frames can be captured one by one.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const seekable = window as unknown as { __dnsRecursionSeek?: (seconds: number) => void };
    seekable.__dnsRecursionSeek = (seconds) => {
      stopAtRef.current = null;
      playingRef.current = false;
      setPlaying(false);
      commit(seconds);
    };
    return () => {
      delete seekable.__dnsRecursionSeek;
    };
  }, [commit]);

  const layout = useMemo(() => (width > 0 ? makeLayout(width) : null), [width]);
  const frame = useMemo(() => frameAt(t), [t]);
  const beat = frame.beat;
  const finished = t >= END;

  return (
    <figure
      className="mx-auto w-full"
      style={{ maxWidth }}
      data-testid="dns-recursion"
      data-playing={playing}
    >
      <div className="rounded-md border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-graphite))] p-3 sm:p-5">
        <div ref={wrapRef} role="img" aria-label={ALT} style={{ minHeight: layout?.h ?? 320 }}>
          {layout && <Scene layout={layout} frame={frame} />}
        </div>
      </div>

      <figcaption className="mt-3 space-y-2 text-[0.8125rem] leading-relaxed text-[hsl(var(--brand-bone-dim))]">
        <div className="flex items-center justify-between gap-4">
          <div className="flex gap-2">
            {motionAllowed && (
              <button type="button" onClick={onPlayPause} className={BUTTON} data-testid="dns-recursion-play">
                {playing ? "Pause" : finished ? "Replay" : "Play"}
              </button>
            )}
            <button type="button" onClick={onStep} className={BUTTON} data-testid="dns-recursion-step">
              Step
            </button>
          </div>
          <span className="font-mono-tight text-[0.625rem] uppercase tracking-[0.2em] text-[hsl(var(--brand-ash))]">
            {beat + 1} of {BEAT_ENDS.length}
          </span>
        </div>
        {/* Sized for the longest stage so the article below does not jump. */}
        <p className="m-0 min-h-[9.5em] sm:min-h-[5.6em]">{CAPTIONS[beat]}</p>
        <span className="sr-only" aria-live="polite">
          {announce}
        </span>
      </figcaption>
    </figure>
  );
}

export default DnsRecursion;
