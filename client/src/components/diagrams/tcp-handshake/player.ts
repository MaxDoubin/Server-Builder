/**
 * The clock for the diagram: play, pause, and step between moments.
 *
 * Time only moves while the figure can be seen. The owner of the player says
 * so through setAwake (on screen, tab visible); everything else about
 * whether it is playing is the reader's choice, and survives scrolling away.
 */

import { SETTLE, type Script } from "./connection";

/** idle: at the very start. ended: the last state has settled. */
export type Phase = "idle" | "playing" | "paused" | "ended";

export interface Player {
  play(): void;
  pause(): void;
  /** Move to the next (1) or previous (-1) stop, then hold. */
  step(direction: 1 | -1): void;
  /** Jump to a time without animating, and hold. */
  seek(t: number): void;
  /** Draw the current moment again, after the figure was rebuilt. */
  repaint(): void;
  /** Whether the frame loop is allowed to run. */
  setAwake(awake: boolean): void;
  destroy(): void;
}

interface PlayerOptions {
  script: Script;
  /** Where the clock starts. */
  from: number;
  paint(t: number): void;
  onPhase(phase: Phase): void;
  /** A manual step arrived at a stop: its index, or -1 for the very start. */
  onStop(index: number): void;
  /** Steps jump instead of running there. For readers who asked for less motion. */
  instant: boolean;
}

/** A step runs faster than the show does, and backwards faster still. */
const STEP_RATE = 2;
const BACK_RATE = 4;
/** Closer than this to a stop counts as being on it. */
const ON_STOP = 0.02;

export function createPlayer(options: PlayerOptions): Player {
  const { script, paint, onPhase, onStop, instant } = options;
  // Where a step parks: the start, then just after each moment so the change
  // it stopped for has finished appearing.
  const parks = [0, ...script.stops.map((at) => Math.min(script.duration, at + SETTLE))];

  let t = options.from;
  let playing = false;
  let target: number | null = null;
  let awake = false;
  let frame = 0;
  let last = 0;
  const phaseNow = (): Phase =>
    playing ? "playing" : t >= script.duration ? "ended" : t <= 0 ? "idle" : "paused";
  let phase = phaseNow();

  const settlePhase = (): void => {
    const next = phaseNow();
    if (next !== phase) {
      phase = next;
      onPhase(next);
    }
  };

  const running = (): boolean => awake && (playing || target !== null);

  /** Index in parks of the nearest stop on that side of now, or -1. A loop, not findLastIndex, which older browsers lack. */
  const neighbor = (direction: 1 | -1): number => {
    if (direction > 0) return parks.findIndex((p) => p > t + ON_STOP);
    for (let i = parks.length - 1; i >= 0; i--) if (parks[i] < t - ON_STOP) return i;
    return -1;
  };

  const tick = (now: number): void => {
    // Clamped so coming back to a tab after a long absence does not jump ahead.
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;

    if (target !== null) {
      const forward = target > t;
      t += (forward ? 1 : -1) * dt * (forward ? STEP_RATE : BACK_RATE);
      if (forward ? t >= target : t <= target) {
        const arrived = target;
        t = arrived;
        target = null;
        onStop(parks.indexOf(arrived) - 1);
      }
    } else if (playing) {
      t += dt;
      if (t >= script.duration) {
        t = script.duration;
        playing = false;
      }
    }

    paint(t);
    settlePhase();
    frame = running() ? requestAnimationFrame(tick) : 0;
  };

  const sync = (): void => {
    if (running() && !frame) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    } else if (!running() && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };

  onPhase(phase);

  return {
    play() {
      if (t >= script.duration) t = 0;
      target = null;
      playing = true;
      paint(t);
      settlePhase();
      sync();
    },
    pause() {
      playing = false;
      target = null;
      settlePhase();
      sync();
    },
    step(direction) {
      const index = neighbor(direction);
      if (index < 0) return;
      playing = false;
      if (instant) {
        target = null;
        t = parks[index];
        paint(t);
        onStop(index - 1);
      } else {
        target = parks[index];
      }
      settlePhase();
      sync();
    },
    seek(to) {
      playing = false;
      target = null;
      t = Math.min(script.duration, Math.max(0, to));
      paint(t);
      settlePhase();
      sync();
    },
    repaint() {
      paint(t);
    },
    setAwake(value) {
      awake = value;
      sync();
    },
    destroy() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      awake = false;
    },
  };
}
