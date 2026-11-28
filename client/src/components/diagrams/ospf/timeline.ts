/**
 * The scenes laid end to end on one clock, plus the stepping rules.
 *
 * The painter and the controls both read the figure through this: a global
 * time t maps to a scene and a local time, and a "beat" is a moment worth
 * stopping at (a packet landed and its effects have played out). Keeping it
 * apart from drawing means stepping, the caption and the still frame for
 * reduced motion all agree on what a given t means.
 */

import type { Scene } from "./adjacency";

export interface Track {
  scene: Scene;
  start: number;
  end: number;
}

export interface GlobalBeat {
  /** Index of the track it belongs to. */
  track: number;
  t: number;
  settle: number;
  text: string;
}

export interface Timeline {
  tracks: Track[];
  total: number;
  beats: GlobalBeat[];
}

/** Scenes cross-fade over this long at each end. */
export const FADE = 0.45;

export function createTimeline(scenes: Scene[]): Timeline {
  let start = 0;
  const tracks = scenes.map((scene) => {
    const track = { scene, start, end: start + scene.duration };
    start = track.end;
    return track;
  });
  const beats = tracks.flatMap((track, i) =>
    track.scene.beats.map((b) => ({
      track: i,
      t: track.start + b.t,
      settle: track.start + b.settle,
      text: b.text,
    })),
  );
  return { tracks, total: start, beats };
}

/** Which track a time falls in, and how far into it. */
export function locate(tl: Timeline, t: number): { index: number; local: number } {
  const clamped = Math.min(Math.max(t, 0), tl.total - 1e-6);
  const index = tl.tracks.findIndex((track) => clamped < track.end);
  const track = tl.tracks[Math.max(index, 0)];
  return { index: Math.max(index, 0), local: clamped - track.start };
}

/** The latest beat whose cause has happened by t: the caption to show. */
export function beatAt(tl: Timeline, t: number): GlobalBeat | undefined {
  const { index } = locate(tl, t);
  let found: GlobalBeat | undefined;
  for (const beat of tl.beats) {
    if (beat.track !== index || beat.t > t) continue;
    found = beat;
  }
  return found;
}

const EPS = 0.02;

/** The settle time of the next beat after t, wrapping to the first. */
export function nextSettle(tl: Timeline, t: number): number {
  const next = tl.beats.find((b) => b.settle > t + EPS);
  return next ? next.settle : tl.beats[0].settle;
}

/** The settle time of the beat before the one t is at, or the first. */
export function prevSettle(tl: Timeline, t: number): number {
  let found = tl.beats[0].settle;
  for (const beat of tl.beats) {
    // A little slack so that pressing back at a settled beat goes to the
    // one before it, instead of landing on the same frame again.
    if (beat.settle < t - 0.25) found = beat.settle;
  }
  return found;
}

/** Where a scene's settled, finished picture is: its last beat. */
export function finalSettle(tl: Timeline, trackIndex: number): number {
  const last = tl.beats.filter((b) => b.track === trackIndex).pop();
  return last ? last.settle : tl.tracks[trackIndex].start;
}

/** Where a scene begins, with its fade-in already over. */
export function sceneStart(tl: Timeline, trackIndex: number): number {
  return tl.tracks[trackIndex].start + FADE + 0.05;
}
