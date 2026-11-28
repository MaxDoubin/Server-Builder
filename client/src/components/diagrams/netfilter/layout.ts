/**
 * Where everything sits, and the route each journey takes through it.
 *
 * Pure arithmetic: no DOM, no React, so the figure's geometry can be checked
 * without rendering anything. All lengths are in px at the reader's current
 * text size: `em` is the label size in px, and the 11px the numbers below were
 * drawn at is the unit they scale from.
 *
 * Three columns, flow running downward:
 *
 *            prerouting                 center
 *                |
 *            routing ----+              fork: local address, or not
 *     forward ---+       +--- input     left | right
 *        |                    |
 *        |                 process
 *        |                    |
 *        |                 routing
 *        |                    |
 *        |                  output
 *        +------+      +------+
 *               postrouting
 *
 * The left column is the path that bypasses the host's own process, and it
 * sits level with the process so that the picture says so.
 */

import { HOOK_STACKS, type HookId, type JourneyId, type Stage } from "./hooks";

export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RowGeom {
  key: string;
  stage: Stage;
  rect: Rect;
  cy: number;
}

export interface StackGeom {
  hook: HookId;
  cx: number;
  top: number;
  bottom: number;
  titleKey: string;
  title: Rect;
  rows: RowGeom[];
}

export interface DiamondGeom {
  key: string;
  cx: number;
  cy: number;
  r: number;
}

export interface ProcessGeom {
  key: string;
  rect: Rect;
  cx: number;
  cy: number;
}

/** A point on a journey where something lights, in the order it is reached. */
export interface Mark {
  key: string;
  at: Pt;
}

/** A stretch of a journey where the packet slows down to be read. */
export interface Zone {
  from: Pt;
  to: Pt;
  /** A stack is read row by row; a routing decision only needs a beat. */
  pace: "stack" | "decision";
  /** Slow-down starts this far before `from` and ends this far after `to`. */
  pad: number;
}

export interface JourneyTrack {
  points: Pt[];
  marks: Mark[];
  zones: Zone[];
}

export interface Geometry {
  width: number;
  height: number;
  /** Skeleton wires: every link between stations, drawn dim. */
  wires: Pt[][];
  /** Where the two wires of the forward and output paths meet. */
  merge: Pt;
  stacks: Record<HookId, StackGeom>;
  routeIn: DiamondGeom;
  routeOut: DiamondGeom;
  process: ProcessGeom;
  /** Arrowheads: where a wire ends, and which way it points. */
  arrows: { at: Pt }[];
  tracks: Record<JourneyId, JourneyTrack>;
}

/** The label size the constants below were drawn at. */
const BASE_EM = 11;

const ROW_H = 16;
const ROW_GAP = 2;
const TITLE_H = 18;
const TITLE_GAP = 2;
const PILL_W = 88;
const GUTTER = 14;
const MIN_GAP = 22;
const DIAMOND_R = 10;
const PROCESS_W = 60;
const PROCESS_H = 26;
const WIRE = 16;
const TOP = 22;
const BOTTOM = 24;

export function minWidth(em: number): number {
  const k = em / BASE_EM;
  return Math.ceil((3 * PILL_W + 2 * MIN_GAP + 2 * GUTTER) * k);
}

export function layout(available: number, em: number): Geometry {
  const k = em / BASE_EM;
  const u = (n: number) => n * k;

  const width = Math.max(available, minWidth(em));
  const pillW = u(PILL_W);
  const xC = width / 2;
  const xL = u(GUTTER) + pillW / 2;
  const xR = width - u(GUTTER) - pillW / 2;

  function stack(hook: HookId, cx: number, top: number): StackGeom {
    const stages = HOOK_STACKS[hook];
    const x = cx - pillW / 2;
    const rows: RowGeom[] = stages.map((stage, i) => {
      const y = top + u(TITLE_H + TITLE_GAP) + i * u(ROW_H + ROW_GAP);
      return { key: `row:${hook}:${i}`, stage, rect: { x, y, w: pillW, h: u(ROW_H) }, cy: y + u(ROW_H) / 2 };
    });
    const last = rows[rows.length - 1].rect;
    return {
      hook,
      cx,
      top,
      bottom: last.y + last.h,
      titleKey: `title:${hook}`,
      title: { x, y: top, w: pillW, h: u(TITLE_H) },
      rows,
    };
  }

  function stackHeight(hook: HookId): number {
    const n = HOOK_STACKS[hook].length;
    return u(TITLE_H + TITLE_GAP) + n * u(ROW_H) + (n - 1) * u(ROW_GAP);
  }

  function diamond(key: string, cx: number, cy: number): DiamondGeom {
    return { key, cx, cy, r: u(DIAMOND_R) };
  }

  const prerouting = stack("prerouting", xC, u(TOP));
  const routeIn = diamond("route:in", xC, prerouting.bottom + u(WIRE) + u(DIAMOND_R));
  const forkDrop = u(WIRE + 6);
  const input = stack("input", xR, routeIn.cy + forkDrop);

  const processTop = input.bottom + u(WIRE);
  const process: ProcessGeom = {
    key: "process",
    rect: { x: xR - u(PROCESS_W) / 2, y: processTop, w: u(PROCESS_W), h: u(PROCESS_H) },
    cx: xR,
    cy: processTop + u(PROCESS_H) / 2,
  };

  const routeOut = diamond("route:out", xR, processTop + u(PROCESS_H) + u(WIRE) + u(DIAMOND_R));
  const output = stack("output", xR, routeOut.cy + u(DIAMOND_R) + u(WIRE));

  // Level with the process: the path that never goes near it.
  const forward = stack("forward", xL, process.cy - stackHeight("forward") / 2);

  const mergeY = Math.max(output.bottom, forward.bottom) + u(WIRE + 4);
  const postrouting = stack("postrouting", xC, mergeY + u(WIRE));
  const height = postrouting.bottom + u(BOTTOM);
  const merge: Pt = { x: xC, y: mergeY };

  const stacks = { prerouting, input, forward, output, postrouting };

  const p = (x: number, y: number): Pt => ({ x, y });

  /*
    The wires, as drawn. Each journey below is a walk along some of these, so
    the dim skeleton and the lit path are the same line by construction. A
    journey that starts or ends on the network does so 10px outside the plate,
    so the packet is seen arriving and leaving rather than appearing.
  */
  const wires: Pt[][] = [
    [p(xC, 0), p(xC, prerouting.top)],
    [p(xC, prerouting.bottom), p(xC, routeIn.cy - routeIn.r)],
    [p(xC + routeIn.r, routeIn.cy), p(xR, routeIn.cy), p(xR, input.top)],
    [p(xC - routeIn.r, routeIn.cy), p(xL, routeIn.cy), p(xL, forward.top)],
    [p(xR, input.bottom), p(xR, process.rect.y)],
    [p(xR, process.rect.y + process.rect.h), p(xR, routeOut.cy - routeOut.r)],
    [p(xR, routeOut.cy + routeOut.r), p(xR, output.top)],
    [p(xL, forward.bottom), p(xL, mergeY), p(xC, mergeY)],
    [p(xR, output.bottom), p(xR, mergeY), p(xC, mergeY)],
    [p(xC, mergeY), p(xC, postrouting.top)],
    [p(xC, postrouting.bottom), p(xC, height)],
  ];

  const arrows = [
    p(xC, prerouting.top),
    p(xC, routeIn.cy - routeIn.r),
    p(xR, input.top),
    p(xL, forward.top),
    p(xR, process.rect.y),
    p(xR, routeOut.cy - routeOut.r),
    p(xR, output.top),
    p(xC, postrouting.top),
    p(xC, height),
  ].map((at) => ({ at }));

  /** Marks for one stack: the hook's own bar, then each row in priority order. */
  function stackMarks(s: StackGeom): Mark[] {
    return [
      { key: s.titleKey, at: p(s.cx, s.title.y + s.title.h / 2) },
      ...s.rows.map((r) => ({ key: r.key, at: p(s.cx, r.cy) })),
    ];
  }

  const stackZone = (s: StackGeom): Zone => ({
    from: p(s.cx, s.top),
    to: p(s.cx, s.bottom),
    pace: "stack",
    pad: 0,
  });
  // A diamond's center is where the path turns, so measure along the path.
  const diamondZone = (d: DiamondGeom): Zone => ({
    from: p(d.cx, d.cy),
    to: p(d.cx, d.cy),
    pace: "decision",
    pad: d.r,
  });

  const inbound: JourneyTrack = {
    points: [
      p(xC, -u(10)),
      p(xC, prerouting.top),
      p(xC, prerouting.bottom),
      p(xC, routeIn.cy),
      p(xR, routeIn.cy),
      p(xR, input.top),
      p(xR, input.bottom),
      p(xR, process.cy),
    ],
    marks: [
      ...stackMarks(prerouting),
      { key: routeIn.key, at: p(routeIn.cx, routeIn.cy) },
      ...stackMarks(input),
      { key: process.key, at: p(process.cx, process.cy) },
    ],
    zones: [stackZone(prerouting), diamondZone(routeIn), stackZone(input)],
  };

  const forwarded: JourneyTrack = {
    points: [
      p(xC, -u(10)),
      p(xC, prerouting.top),
      p(xC, prerouting.bottom),
      p(xC, routeIn.cy),
      p(xL, routeIn.cy),
      p(xL, forward.top),
      p(xL, forward.bottom),
      p(xL, mergeY),
      p(xC, mergeY),
      p(xC, postrouting.top),
      p(xC, postrouting.bottom),
      p(xC, height + u(10)),
    ],
    marks: [
      ...stackMarks(prerouting),
      { key: routeIn.key, at: p(routeIn.cx, routeIn.cy) },
      ...stackMarks(forward),
      ...stackMarks(postrouting),
    ],
    zones: [stackZone(prerouting), diamondZone(routeIn), stackZone(forward), stackZone(postrouting)],
  };

  const generated: JourneyTrack = {
    points: [
      p(xR, process.cy),
      p(xR, routeOut.cy),
      p(xR, output.top),
      p(xR, output.bottom),
      p(xR, mergeY),
      p(xC, mergeY),
      p(xC, postrouting.top),
      p(xC, postrouting.bottom),
      p(xC, height + u(10)),
    ],
    marks: [
      { key: process.key, at: p(process.cx, process.cy) },
      { key: routeOut.key, at: p(routeOut.cx, routeOut.cy) },
      ...stackMarks(output),
      ...stackMarks(postrouting),
    ],
    zones: [diamondZone(routeOut), stackZone(output), stackZone(postrouting)],
  };

  return {
    width,
    height,
    wires,
    merge,
    stacks,
    routeIn,
    routeOut,
    process,
    arrows,
    tracks: { inbound, forwarded, generated },
  };
}
