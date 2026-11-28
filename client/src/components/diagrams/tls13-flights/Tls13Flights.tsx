/**
 * An animated ladder diagram of the TLS 1.3 handshake: the three flights, the
 * moment records go from open to sealed, and the moment both sides hold the
 * same traffic secret.
 *
 * Canvas 2D on purpose. A diagram of ribbons and lines does not need WebGL,
 * so it works in every browser and costs a few KB in its own chunk.
 *
 * The contract with the page:
 *
 *   - It plays once, when it first scrolls into view, then rests on the
 *     finished frame. The reader can pause, step forward and back by one
 *     record, or replay. Every control is a real button.
 *   - It only runs while it can be seen: an IntersectionObserver and the Page
 *     Visibility API both gate the frame loop, and a missing observer means
 *     "visible" rather than "never".
 *   - With prefers-reduced-motion, Save-Data or a 2g connection nothing moves.
 *     The finished frame is drawn once, and Back and Step jump between records
 *     instead of animating.
 *   - The canvas carries role="img" and a full text alternative. With no
 *     Canvas 2D at all, the same flights are a plain ordered list.
 *
 * The protocol lives in handshake.ts and the drawing in ladder.ts.
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useHeavySceneAllowed } from "@/lib/motion/useHeavySceneAllowed";
import {
  beats,
  buildKeyMoments,
  buildMessages,
  landed,
  LADDER_END,
  sweepSpeed,
  type KeyShareBytes,
} from "./handshake";
import { createLadder } from "./ladder";

export interface Tls13FlightsProps {
  /** Sizes the host post states for key_share. Left out, none are shown. */
  keyShareBytes?: KeyShareBytes;
  /** Widest the figure may grow: a px number or any CSS length. */
  maxWidth?: number | string;
  className?: string;
}

const ALT =
  "Ladder diagram of a TLS 1.3 handshake, client on the left and server on the right, time running down. " +
  "The client sends a plaintext ClientHello carrying supported_versions and key_share. " +
  "The server answers with a plaintext ServerHello carrying its own key_share, and from that point both sides hold the same handshake traffic secret. " +
  "The server then sends EncryptedExtensions, Certificate, CertificateVerify and Finished as sealed records, back to back. " +
  "After the server's Finished both sides hold the same application traffic secret. " +
  "The client sends its own sealed Finished and then sealed application data, one round trip after its ClientHello.";

const LEAD =
  "A full TLS 1.3 handshake costs one round trip before the client can send application data.";

const KEY =
  "An open outline is a plaintext record. A hatched one is sealed, amber under the handshake secret and lime under the application secret. " +
  "The key beside each lifeline marks the moment that side holds the secret, and matching teeth mean both sides derived the same one. " +
  "Each direction has its own secret in the RFC, drawn here as one.";

const TOTAL_STEPS = 8;

function easeInOut(u: number): number {
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

interface Engine {
  play(): void;
  pause(): void;
  step(direction: 1 | -1): void;
}

const IDLE_ENGINE: Engine = { play() {}, pause() {}, step() {} };

export function Tls13Flights({ keyShareBytes, maxWidth = 760, className }: Tls13FlightsProps) {
  const clientBytes = keyShareBytes?.client;
  const serverBytes = keyShareBytes?.server;
  const messages = useMemo(
    () =>
      buildMessages(
        clientBytes !== undefined && serverBytes !== undefined
          ? { client: clientBytes, server: serverBytes }
          : undefined,
      ),
    [clientBytes, serverBytes],
  );
  const moments = useMemo(buildKeyMoments, []);
  const stops = useMemo(() => beats(messages), [messages]);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine>(IDLE_ENGINE);
  const motionAllowed = useHeavySceneAllowed();

  const [playing, setPlaying] = useState(false);
  const [step, setStep] = useState(motionAllowed ? 0 : TOTAL_STEPS);
  const [announce, setAnnounce] = useState("");
  const [noCanvas, setNoCanvas] = useState(false);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d") ?? null;
    if (!wrap || !canvas || !ctx) {
      setNoCanvas(true);
      return;
    }
    setNoCanvas(false);

    const ladder = createLadder(canvas, ctx, messages, moments);

    // The sweep clock: how far down the ladder the figure has got.
    let y = motionAllowed ? 0 : LADDER_END;
    let wantPlaying = false;
    let tween: { from: number; to: number; elapsed: number; duration: number } | null = null;
    let frame = 0;
    let last = 0;
    let onScreen = false;
    let sized = false;
    let shownStep = -1;
    let autoplayTimer = 0;
    let touched = false;
    let cancelled = false;

    const draw = () => {
      ladder.paint(y);
      const n = landed(messages, y);
      if (n !== shownStep) {
        shownStep = n;
        setStep(n);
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
      if (tween) {
        tween.elapsed += dt;
        const u = Math.min(1, tween.elapsed / tween.duration);
        y = tween.from + (tween.to - tween.from) * easeInOut(u);
        if (u >= 1) tween = null;
      } else if (wantPlaying) {
        y = Math.min(LADDER_END, y + sweepSpeed(y, moments) * dt);
        if (y >= LADDER_END) {
          wantPlaying = false;
          setPlaying(false);
        }
      }
      draw();
      if (tween || wantPlaying) frame = requestAnimationFrame(tick);
      else stop();
    };

    /** Run the loop only while something is moving and the figure can be seen. */
    const sync = () => {
      const moving = (wantPlaying || tween !== null) && onScreen && sized && !document.hidden;
      if (moving && !frame) {
        last = performance.now();
        canvas.dataset.running = "true";
        frame = requestAnimationFrame(tick);
      } else if (!moving) {
        stop();
      }
    };

    const layout = () => {
      const width = wrap.clientWidth;
      if (width <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Labels follow the reader's text size, within reason.
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const scale = Math.max(1, Math.min(1.4, rootPx / 16));
      const family = getComputedStyle(canvas).fontFamily || "monospace";
      canvas.style.height = `${ladder.heightFor(scale)}px`;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(ladder.heightFor(scale) * dpr);
      ladder.resize(width, dpr, scale, family);
      sized = true;
      // Resizing clears the canvas, so repaint now instead of waiting.
      draw();
      sync();
    };

    const retheme = () => {
      ladder.readTheme();
      draw();
    };

    const seek = (to: number) => {
      tween = null;
      y = to;
      draw();
      sync();
    };

    const engine: Engine = {
      play() {
        touched = true;
        if (!motionAllowed) return;
        if (y >= LADDER_END - 0.5) y = 0;
        tween = null;
        wantPlaying = true;
        setPlaying(true);
        draw();
        sync();
      },
      pause() {
        touched = true;
        wantPlaying = false;
        tween = null;
        setPlaying(false);
        sync();
      },
      step(direction) {
        touched = true;
        wantPlaying = false;
        setPlaying(false);
        const from = y;
        const target =
          direction === 1
            ? stops.find((s) => s > from + 0.5)
            : [...stops].reverse().find((s) => s < from - 0.5) ?? 0;
        if (target === undefined) return;
        const reached = landed(messages, target);
        setAnnounce(reached === 0 ? LEAD : messages[reached - 1].caption);
        if (!motionAllowed) {
          seek(target);
          return;
        }
        tween = {
          from,
          to: target,
          elapsed: 0,
          duration: Math.max(0.45, Math.min(1.5, 0.35 + Math.abs(target - from) / 180)),
        };
        sync();
      },
    };
    engineRef.current = engine;

    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(layout) : null;
    resizeObserver?.observe(wrap);
    if (!resizeObserver) window.addEventListener("resize", layout);
    layout();

    const themeObserver =
      typeof MutationObserver !== "undefined" ? new MutationObserver(retheme) : null;
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    const scheme = window.matchMedia?.("(prefers-color-scheme: dark)");
    scheme?.addEventListener?.("change", retheme);

    const startOnce = () => {
      // First time on screen: let the reader see the empty ladder for a beat,
      // then begin, unless they have already taken control.
      if (!motionAllowed || touched || autoplayTimer) return;
      autoplayTimer = window.setTimeout(() => {
        if (!touched && !cancelled) engine.play();
      }, 500);
    };

    // No IntersectionObserver: treat the figure as visible, so it is not stuck.
    let viewObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      viewObserver = new IntersectionObserver(
        (entries) => {
          onScreen = entries[entries.length - 1]?.isIntersecting ?? false;
          if (onScreen) startOnce();
          sync();
        },
        { threshold: 0.2 },
      );
      viewObserver.observe(canvas);
    } else {
      onScreen = true;
      startOnce();
    }
    document.addEventListener("visibilitychange", sync);

    // Web fonts arrive after first paint; the labels are measured by the font.
    document.fonts?.ready.then(() => {
      if (!cancelled) draw();
    });

    if (import.meta.env.DEV) {
      // Deterministic frames for the capture scripts. Compiled out of production.
      (window as unknown as { __tls13Seek?: (y: number) => void }).__tls13Seek = (to) => {
        touched = true;
        wantPlaying = false;
        setPlaying(false);
        seek(to);
      };
    }

    return () => {
      cancelled = true;
      stop();
      window.clearTimeout(autoplayTimer);
      resizeObserver?.disconnect();
      if (!resizeObserver) window.removeEventListener("resize", layout);
      themeObserver?.disconnect();
      scheme?.removeEventListener?.("change", retheme);
      viewObserver?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      engineRef.current = IDLE_ENGINE;
    };
  }, [messages, moments, stops, motionAllowed]);

  const style: CSSProperties = {
    maxWidth: typeof maxWidth === "number" ? `${maxWidth}px` : maxWidth,
  };
  const caption = step === 0 ? LEAD : messages[step - 1].caption;
  const buttonClass =
    "inline-flex min-h-[32px] items-center rounded border border-[hsl(var(--brand-iron))] px-3 font-mono-tight text-[0.625rem] uppercase tracking-[0.2em] text-[hsl(var(--brand-bone-dim))] transition-colors hover:text-[hsl(var(--brand-bone))] disabled:opacity-40 disabled:hover:text-[hsl(var(--brand-bone-dim))] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))]";
  const finished = step >= TOTAL_STEPS;

  return (
    <figure
      className={`mx-auto w-full ${className ?? ""}`}
      style={style}
      data-testid="tls13-flights"
    >
      <div
        ref={wrapRef}
        className="overflow-hidden rounded-md border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-graphite))]"
      >
        {noCanvas ? (
          <ol className="space-y-1 p-4 font-mono-tight text-[0.75rem] text-[hsl(var(--brand-bone))]">
            {messages.map((m, i) => (
              <li key={i}>
                {m.name}
                <span className="text-[hsl(var(--brand-ash))]">
                  {" "}
                  from the {m.from},{" "}
                  {m.protection === "plain"
                    ? "plaintext"
                    : m.protection === "handshake"
                      ? "sealed under the handshake secret"
                      : "sealed under the application secret"}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={ALT}
            className="block w-full font-mono-tight"
          />
        )}
      </div>

      <figcaption className="mt-3 space-y-2 text-[0.8125rem] leading-relaxed text-[hsl(var(--brand-bone-dim))]">
        <div className="flex items-center justify-between gap-4">
          <span className="font-mono-tight text-[0.625rem] uppercase tracking-[0.3em] text-[hsl(var(--brand-ash))]">
            TLS 1.3 handshake
          </span>
          {!noCanvas && (
            <div className="flex shrink-0 items-center gap-2">
              <span
                className="font-mono-tight text-[0.625rem] tabular-nums tracking-[0.2em] text-[hsl(var(--brand-ash))]"
                aria-hidden="true"
              >
                {step} / {TOTAL_STEPS}
              </span>
              <button
                type="button"
                className={buttonClass}
                onClick={() => engineRef.current.step(-1)}
                disabled={step === 0}
                aria-label="Step back one record"
                data-testid="tls13-back"
              >
                Back
              </button>
              {motionAllowed && (
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => (playing ? engineRef.current.pause() : engineRef.current.play())}
                  aria-pressed={playing}
                  data-testid="tls13-play"
                >
                  {playing ? "Pause" : finished ? "Replay" : "Play"}
                </button>
              )}
              <button
                type="button"
                className={buttonClass}
                onClick={() => engineRef.current.step(1)}
                disabled={finished}
                aria-label="Step forward one record"
                data-testid="tls13-step"
              >
                Step
              </button>
            </div>
          )}
        </div>
        {/* Sized for the longest sentence so the article below does not jump. */}
        <p className="min-h-[6.2em] sm:min-h-[4.8em]" data-testid="tls13-caption">
          {caption}
        </p>
        <p className="text-[0.75rem] leading-relaxed text-[hsl(var(--brand-ash))]">{KEY}</p>
        <span className="sr-only" role="status" aria-live="polite">
          {announce}
        </span>
      </figcaption>
    </figure>
  );
}

export default Tls13Flights;
