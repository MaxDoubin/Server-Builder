/**
 * Time along a journey: how fast the packet goes, and when each thing lights.
 *
 * The packet is not tweened from point to point. Its speed is a function of
 * where it is on the path: quick along a bare wire, slow enough inside a stack
 * to read each row, a beat at a routing decision, with the changes between
 * them blended so there is no step in velocity. The time to reach any point is
 * then the integral of one over speed, which is computed once per journey.
 * Everything that lights does so when the packet's center gets there, so cause
 * and effect cannot drift apart.
 */

import type { JourneyTrack, Pt } from "./layout";

/* Speeds in px per second at the 11px label size; scaled with the text. */
const WIRE_SPEED = 300;
const STACK_SPEED = 84;
const DECISION_SPEED = 150;
/* Distance over which one speed melts into the next. */
const BLEND = 16;
/* Where a journey starts or ends inside a process, the packet eases to rest. */
const REST_RAMP = 34;
const REST_FLOOR = 0.3;
/* Seconds the packet shows at its start before it moves. */
export const LEAD = 0.35;
/* Integration step along the path, px. */
const STEP = 0.5;

export interface Motion {
  /** Path length in px. */
  total: number;
  /** Seconds from the start of the run until the packet has arrived. */
  duration: number;
  /** Where the packet is at time t, and how far along the path in px. */
  at(t: number): { x: number; y: number; s: number };
  /** Seconds at which the packet's center reaches each mark. */
  markTimes: ReadonlyMap<string, number>;
}

function smooth(x: number): number {
  const c = x < 0 ? 0 : x > 1 ? 1 : x;
  return c * c * (3 - 2 * c);
}

/** Distance along the polyline to the point of it nearest `target`. */
function project(points: readonly Pt[], cum: readonly number[], target: Pt): number {
  let best = Infinity;
  let bestS = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) continue;
    const f = Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / len2));
    const qx = a.x + dx * f;
    const qy = a.y + dy * f;
    const d = Math.hypot(target.x - qx, target.y - qy);
    if (d < best - 1e-6) {
      best = d;
      bestS = cum[i] + Math.sqrt(len2) * f;
    }
  }
  return bestS;
}

export function buildMotion(
  track: JourneyTrack,
  em: number,
  startsInProcess: boolean,
  endsInProcess: boolean,
): Motion {
  const k = em / 11;
  const { points } = track;

  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  const total = cum[cum.length - 1];

  const zones = track.zones.map((z) => ({
    s0: project(points, cum, z.from) - z.pad,
    s1: project(points, cum, z.to) + z.pad,
    slowness: 1 / ((z.pace === "stack" ? STACK_SPEED : DECISION_SPEED) * k),
  }));
  const wireSlowness = 1 / (WIRE_SPEED * k);
  const blend = BLEND * k;

  function slownessAt(s: number): number {
    let result = wireSlowness;
    for (const z of zones) {
      // 1 inside the zone, easing to 0 over `blend` px either side.
      const w = smooth((s - (z.s0 - blend)) / blend) * smooth(((z.s1 + blend) - s) / blend);
      result = result * (1 - w) + z.slowness * w;
    }
    // Ease out of, or into, rest where the packet is born or absorbed.
    let rest = 1;
    if (startsInProcess) rest = Math.min(rest, REST_FLOOR + (1 - REST_FLOOR) * smooth(s / (REST_RAMP * k)));
    if (endsInProcess) rest = Math.min(rest, REST_FLOOR + (1 - REST_FLOOR) * smooth((total - s) / (REST_RAMP * k)));
    return result / rest;
  }

  const ds = STEP * k;
  const n = Math.ceil(total / ds);
  const ts = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) {
    const s = (i - 0.5) * ds;
    ts[i] = ts[i - 1] + slownessAt(s) * ds;
  }
  const traverse = ts[n];

  function timeAt(s: number): number {
    const x = Math.max(0, Math.min(total, s)) / ds;
    const i = Math.min(n - 1, Math.floor(x));
    return ts[i] + (ts[i + 1] - ts[i]) * (x - i);
  }

  function sAt(elapsed: number): number {
    if (elapsed <= 0) return 0;
    if (elapsed >= traverse) return total;
    let lo = 0;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] <= elapsed) lo = mid;
      else hi = mid;
    }
    const f = (elapsed - ts[lo]) / (ts[hi] - ts[lo] || 1);
    return Math.min(total, (lo + f) * ds);
  }

  function pointAt(s: number): Pt {
    for (let i = 1; i < points.length; i++) {
      if (s <= cum[i] || i === points.length - 1) {
        const len = cum[i] - cum[i - 1] || 1;
        const f = Math.max(0, Math.min(1, (s - cum[i - 1]) / len));
        return {
          x: points[i - 1].x + (points[i].x - points[i - 1].x) * f,
          y: points[i - 1].y + (points[i].y - points[i - 1].y) * f,
        };
      }
    }
    return points[0];
  }

  const markTimes = new Map<string, number>();
  for (const m of track.marks) {
    const s = project(points, cum, m.at);
    // Something the packet starts inside is lit from the first frame.
    markTimes.set(m.key, s < 0.5 ? 0 : LEAD + timeAt(s));
  }

  return {
    total,
    duration: LEAD + traverse,
    at(t) {
      const s = sAt(t - LEAD);
      const pt = pointAt(s);
      return { x: pt.x, y: pt.y, s };
    },
    markTimes,
  };
}

/* How a lit element behaves: a fast attack, then it settles to a dim "visited" level. */
const ATTACK = 0.07;
const DECAY = 0.55;
export const VISITED = 0.4;

/** 0 before the packet arrives, 1 as it passes, then VISITED for good. */
export function litLevel(t: number, arrivedAt: number | undefined): number {
  if (arrivedAt === undefined) return 0;
  const age = t - arrivedAt;
  if (age < 0) return 0;
  if (age < ATTACK) return smooth(age / ATTACK);
  return VISITED + (1 - VISITED) * Math.exp(-(age - ATTACK) / DECAY);
}
