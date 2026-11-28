/**
 * The life of one TCP connection as a sequence diagram: the three-way
 * handshake, a short exchange, the close, and the TIME_WAIT the first side to
 * close is left holding.
 *
 * The contract with the page:
 *
 *   - It plays once when it first scrolls into view and stops on the finished
 *     diagram, which is a complete figure on its own. Nothing loops.
 *   - It only runs while it can be seen: an IntersectionObserver and the Page
 *     Visibility API gate the clock, and the reader can pause and step.
 *   - With prefers-reduced-motion, or Save-Data or a 2g connection, it shows
 *     the finished diagram and offers Back and Step, which jump a state at a
 *     time instead of animating.
 *   - The drawing is aria-hidden. Its text alternative is the same events in
 *     words, and stepping announces what each step did.
 *
 * The protocol lives in connection.ts, the drawing in diagram.ts and the
 * clock in player.ts. This file is the page-facing shell around them.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useHeavySceneAllowed } from "@/lib/motion/useHeavySceneAllowed";
import { buildScript, describeStop } from "./connection";
import { createDiagram } from "./diagram";
import { createPlayer, type Phase, type Player } from "./player";

const buttonClasses =
  "inline-flex min-h-[1.75rem] items-center rounded border border-[hsl(var(--brand-iron))] px-3 py-1 font-mono-tight text-[0.625rem] uppercase tracking-[0.2em] text-[hsl(var(--brand-bone-dim))] transition-colors hover:text-[hsl(var(--brand-bone))] aria-disabled:opacity-40 aria-disabled:hover:text-[hsl(var(--brand-bone-dim))]";

export function TcpConnection() {
  const motionAllowed = useHeavySceneAllowed();
  const [dropSynAck, setDropSynAck] = useState(false);
  const script = useMemo(() => buildScript({ dropSynAck }), [dropSynAck]);

  const panelRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<Player | null>(null);
  // A reader who flips the switch wants to see the result at once; the first
  // run waits until the figure is on screen.
  const toggledRef = useRef(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    const diagram = createDiagram(panel, script);
    const player = createPlayer({
      script,
      from: motionAllowed ? 0 : script.duration,
      paint: diagram.paint,
      onPhase: setPhase,
      onStop: (index) => setAnnouncement(index >= 0 ? describeStop(script, index) : ""),
      instant: !motionAllowed,
    });
    playerRef.current = player;
    setAnnouncement("");

    let onScreen = typeof IntersectionObserver === "undefined";
    let waitingToStart = motionAllowed && !toggledRef.current;
    const wake = () => {
      player.setAwake(onScreen && !document.hidden);
      if (onScreen && waitingToStart) {
        waitingToStart = false;
        player.play();
      }
    };

    let drawnAt = 0;
    const layout = () => {
      const width = panel.clientWidth;
      if (width <= 0 || width === drawnAt) return;
      drawnAt = width;
      diagram.resize(width);
      player.repaint();
    };

    layout();
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver === "undefined") window.addEventListener("resize", layout);
    else {
      resizeObserver = new ResizeObserver(layout);
      resizeObserver.observe(panel);
    }

    let viewObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      viewObserver = new IntersectionObserver(
        (entries) => {
          onScreen = entries[entries.length - 1]?.isIntersecting ?? false;
          wake();
        },
        // Half of it showing, so the opening is not played to a figure that is
        // still mostly below the fold.
        { threshold: 0.5 },
      );
      viewObserver.observe(panel);
    }
    document.addEventListener("visibilitychange", wake);

    if (motionAllowed && toggledRef.current) {
      // The new script starts straight away, on screen by definition.
      onScreen = true;
      wake();
      player.play();
    } else {
      wake();
    }

    // Development only: drive the clock from a test page. Dead code in production.
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__tcpHandshake = {
        duration: script.duration,
        stops: script.stops,
        seek: (t: number) => player.seek(t),
      };
    }

    return () => {
      player.destroy();
      playerRef.current = null;
      resizeObserver?.disconnect();
      viewObserver?.disconnect();
      window.removeEventListener("resize", layout);
      document.removeEventListener("visibilitychange", wake);
      diagram.destroy();
    };
  }, [script, motionAllowed]);

  const playing = phase === "playing";
  const onPlay = () => (playing ? playerRef.current?.pause() : playerRef.current?.play());
  const atStart = phase === "idle";
  const atEnd = phase === "ended";

  return (
    <figure className="mx-auto w-full max-w-[760px]" data-testid="tcp-connection">
      <div
        ref={panelRef}
        className="overflow-hidden rounded-md border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-graphite))]"
      />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {motionAllowed && (
            <button type="button" onClick={onPlay} className={buttonClasses} data-testid="tcp-play">
              {playing ? "Pause" : atEnd ? "Replay" : "Play"}
            </button>
          )}
          <button
            type="button"
            onClick={() => !atStart && playerRef.current?.step(-1)}
            aria-disabled={atStart}
            className={buttonClasses}
            data-testid="tcp-back"
          >
            Back
          </button>
          <button
            type="button"
            onClick={() => !atEnd && playerRef.current?.step(1)}
            aria-disabled={atEnd}
            className={buttonClasses}
            data-testid="tcp-step"
          >
            Step
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            toggledRef.current = true;
            setDropSynAck((drop) => !drop);
          }}
          aria-pressed={dropSynAck}
          className={`${buttonClasses} ${dropSynAck ? "border-[hsl(var(--brand-signal))] text-[hsl(var(--brand-bone))]" : ""}`}
          data-testid="tcp-drop"
        >
          Drop the SYN-ACK
        </button>
      </div>

      <figcaption className="mt-3 text-[0.8125rem] leading-relaxed text-[hsl(var(--brand-bone-dim))]">
        One TCP connection from open to close, with the client on the left and the server on the right. The side
        that sends the first FIN, here the client, is the one that ends in TIME_WAIT.
      </figcaption>

      <ol className="sr-only" aria-label="The same connection in words">
        {script.log.map((line) => (
          <li key={`${line.at}-${line.text}`}>{line.text}</li>
        ))}
      </ol>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </figure>
  );
}

export default TcpConnection;
