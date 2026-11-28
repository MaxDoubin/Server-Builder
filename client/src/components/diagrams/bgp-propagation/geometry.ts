/**
 * The one curve a link can be: a straight line, or a quadratic arc that
 * bows to one side. The simulation needs its length (a longer link is a
 * slower one) and the drawing needs points along it, so both read it here
 * and cannot disagree about the shape.
 *
 * `bend` is the control point's distance from the chord, as a fraction of
 * the chord. The curve itself deviates by half of that. Positive bows to the
 * left when looking from the first point to the second, in a y-down space.
 */

const SEGMENTS = 32;

export interface Point {
  x: number;
  y: number;
}

/** Quadratic Bezier at t, written into `out`. */
export function curvePoint(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  bend: number,
  t: number,
  out: Point,
): Point {
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  // Left of the direction of travel, with y pointing down: (dy, -dx).
  const cx = mx + (y1 - y0) * bend;
  const cy = my - (x1 - x0) * bend;
  const u = 1 - t;
  out.x = u * u * x0 + 2 * u * t * cx + t * t * x1;
  out.y = u * u * y0 + 2 * u * t * cy + t * t * y1;
  return out;
}

export function curveLength(x0: number, y0: number, x1: number, y1: number, bend: number): number {
  if (bend === 0) return Math.hypot(x1 - x0, y1 - y0);
  const p: Point = { x: x0, y: y0 };
  let length = 0;
  let px = x0;
  let py = y0;
  for (let i = 1; i <= SEGMENTS; i++) {
    curvePoint(x0, y0, x1, y1, bend, i / SEGMENTS, p);
    length += Math.hypot(p.x - px, p.y - py);
    px = p.x;
    py = p.y;
  }
  return length;
}
