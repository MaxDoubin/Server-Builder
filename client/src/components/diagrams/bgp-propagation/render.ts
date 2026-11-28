/**
 * Draws one moment of a simulation onto a canvas.
 *
 * draw() is a pure function of the frame it is given: there is no animation
 * state in here, so the same time always paints the same picture, a step back
 * is a jump, and a still frame for reduced motion is just a frame.
 *
 * How to read it, which is why there is almost no text on it:
 *
 *   - A thin line is a BGP session. A thick line with a chevron is the one
 *     an AS forwards along, pointing at its next hop, drawn in the color of
 *     the origin its best route leads to.
 *   - A packet is a row of beads, one bead per AS in its AS_PATH. Each AS
 *     that passes it on adds a bead at the front, so the row visibly grows.
 *     A hollow ring is a withdrawal.
 *   - A disc inside a node means the AS has a route. A full disc is the AS
 *     that originates it. A ring outside the node means it validates origins.
 *   - Cyan leads to the real origin, amber to the rogue one.
 */

import { curvePoint } from "./geometry";
import { bestAt, type BestRoute, type Packet, type Timeline, type Topology } from "./engine";
import type { Frame } from "./story";

/** HSL triplets as the site's tokens store them, such as "220 10% 9%". */
export interface Palette {
  ground: string;
  edge: string;
  node: string;
  label: string;
  labelFocus: string;
  legit: string;
  rogue: string;
  fail: string;
  ring: string;
}

export interface Scene {
  resize(width: number, height: number, dpr: number, fontPx: number, family: string): void;
  setPalette(palette: Palette): void;
  draw(frame: Frame): void;
}

type Side = "n" | "s" | "e" | "w";

/** Where each AS's label sits, per orientation, chosen so it clears every line. */
const LABEL_WIDE: Side[] = ["w", "n", "n", "n", "n", "e", "e", "n"];
const LABEL_TALL: Side[] = ["n", "w", "w", "w", "w", "e", "s", "s"];

const SEGMENTS = 28;
const NODE_R = 7.5;
const BEAD_R = 2.1;
const BEAD_GAP = 5.6;
const GROW = 0.55;
const FADE_OUT = 0.45;
const DISC = 0.4;
const RIPPLE = 0.8;
const RING_IN = 0.6;
const FAIL_IN = 0.3;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};

interface LinkShape {
  /** Vertices as x, y pairs, from the link's first AS to its second. */
  pts: Float32Array;
  /** Distance along the line at each vertex. */
  cum: Float32Array;
  length: number;
}

export function createScene(
  ctx: CanvasRenderingContext2D,
  topology: Topology,
  focus: number,
  rogueAsn: number,
): Scene {
  const n = topology.ases.length;
  const asns = topology.ases.map((a) => a.asn);
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const shapes: LinkShape[] = topology.links.map(() => ({
    pts: new Float32Array((SEGMENTS + 1) * 2),
    cum: new Float32Array(SEGMENTS + 1),
    length: 0,
  }));
  // Which link joins two ASes, for drawing a route's forwarding edge.
  const linkOf: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(-1));
  topology.links.forEach(({ a, b }, i) => {
    linkOf[a][b] = i;
    linkOf[b][a] = i;
  });

  let width = 0;
  let height = 0;
  let tall = false;
  let font = "11px monospace";
  let palette: Palette | null = null;
  const tmp = { x: 0, y: 0 };
  const tan = { x: 0, y: 0 };

  const hsl = (triplet: string, alpha = 1) => `hsl(${triplet} / ${alpha})`;
  const tripletOf = (origin: number) =>
    palette ? (origin === rogueAsn ? palette.rogue : palette.legit) : "0 0% 50%";

  function layout(): void {
    // A phone gets the same graph turned on its side: the origin at the top,
    // the announcement running down. Turning it swaps the axes, which is a
    // reflection, so every bend has to change sign with it.
    const padX = tall ? 62 : 72;
    const padRight = tall ? 62 : 34;
    const padTop = 34;
    const padBottom = 34;
    const innerW = Math.max(40, width - padX - padRight);
    const innerH = Math.max(40, height - padTop - padBottom);
    for (let i = 0; i < n; i++) {
      const { x, y } = topology.ases[i];
      px[i] = padX + (tall ? y : x) * innerW;
      py[i] = padTop + (tall ? x : y) * innerH;
    }
    topology.links.forEach(({ a, b, bend = 0 }, i) => {
      const shape = shapes[i];
      const sign = tall ? -1 : 1;
      let length = 0;
      for (let k = 0; k <= SEGMENTS; k++) {
        curvePoint(px[a], py[a], px[b], py[b], bend * sign, k / SEGMENTS, tmp);
        shape.pts[k * 2] = tmp.x;
        shape.pts[k * 2 + 1] = tmp.y;
        if (k > 0) {
          length += Math.hypot(tmp.x - shape.pts[k * 2 - 2], tmp.y - shape.pts[k * 2 - 1]);
        }
        shape.cum[k] = length;
      }
      shape.length = length;
    });
  }

  /** Point at distance s along a link, measured from its first AS (or its second when reversed). */
  function pointAt(link: number, s: number, reverse: boolean, out: { x: number; y: number }): void {
    const shape = shapes[link];
    const d = reverse ? shape.length - s : s;
    let k = 1;
    while (k < SEGMENTS && shape.cum[k] < d) k++;
    const span = shape.cum[k] - shape.cum[k - 1] || 1;
    const f = clamp01((d - shape.cum[k - 1]) / span);
    out.x = shape.pts[k * 2 - 2] + (shape.pts[k * 2] - shape.pts[k * 2 - 2]) * f;
    out.y = shape.pts[k * 2 - 1] + (shape.pts[k * 2 + 1] - shape.pts[k * 2 - 1]) * f;
  }

  /** Trace the part of a link between two distances, in the direction given. */
  function tracePart(link: number, s0: number, s1: number, reverse: boolean): void {
    const shape = shapes[link];
    pointAt(link, s0, reverse, tmp);
    ctx.moveTo(tmp.x, tmp.y);
    const lo = reverse ? shape.length - s1 : s0;
    const hi = reverse ? shape.length - s0 : s1;
    // Interior vertices, in the order the line is walked.
    if (reverse) {
      for (let k = SEGMENTS; k >= 0; k--) {
        if (shape.cum[k] < hi && shape.cum[k] > lo) ctx.lineTo(shape.pts[k * 2], shape.pts[k * 2 + 1]);
      }
    } else {
      for (let k = 0; k <= SEGMENTS; k++) {
        if (shape.cum[k] > lo && shape.cum[k] < hi) ctx.lineTo(shape.pts[k * 2], shape.pts[k * 2 + 1]);
      }
    }
    pointAt(link, s1, reverse, tmp);
    ctx.lineTo(tmp.x, tmp.y);
  }

  function isDown(timeline: Timeline, link: number, t: number): number {
    for (const [from, to] of timeline.down[link]) if (t >= from && t < to) return t - from;
    return -1;
  }

  /** The route an AS holds at t, the one before it, and when it took effect. */
  function routeAt(timeline: Timeline, i: number, t: number) {
    const { route, since } = bestAt(timeline, i, t);
    const history = timeline.best[i];
    let k = -1;
    for (let j = 0; j < history.length && history[j].t <= t; j++) k = j;
    const prev: BestRoute | null = k > 0 ? history[k - 1].route : null;
    return { route, since, prev };
  }

  function drawLinks(timeline: Timeline, t: number): void {
    if (!palette) return;
    ctx.lineWidth = 1.25;
    topology.links.forEach((_, link) => {
      const downFor = isDown(timeline, link, t);
      ctx.beginPath();
      ctx.setLineDash(downFor >= 0 ? [3, 5] : []);
      ctx.strokeStyle = hsl(palette!.edge, downFor >= 0 ? 0.7 : 1);
      tracePart(link, 0, shapes[link].length, false);
      ctx.stroke();
    });
    ctx.setLineDash([]);
    // A failed link is struck through at its middle.
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    topology.links.forEach((_, link) => {
      const downFor = isDown(timeline, link, t);
      if (downFor < 0) return;
      const a = smooth(downFor / FAIL_IN);
      pointAt(link, shapes[link].length / 2, false, tmp);
      const r = 4.5 * a;
      ctx.strokeStyle = hsl(palette!.fail, a);
      ctx.beginPath();
      ctx.moveTo(tmp.x - r, tmp.y - r);
      ctx.lineTo(tmp.x + r, tmp.y + r);
      ctx.moveTo(tmp.x + r, tmp.y - r);
      ctx.lineTo(tmp.x - r, tmp.y + r);
      ctx.stroke();
    });
    ctx.lineCap = "butt";
  }

  /** Draw the forwarding edge of AS i toward `from`, growing from the neighbor's end. */
  function forwardEdge(
    timeline: Timeline,
    i: number,
    route: BestRoute,
    progress: number,
    alpha: number,
    t: number,
  ): void {
    const link = linkOf[i][route.from];
    if (link < 0 || alpha <= 0) return;
    // A link that has just failed stops carrying the line a moment after it breaks.
    const downFor = isDown(timeline, link, t);
    const live = downFor < 0 ? 1 : 1 - clamp01(downFor / 0.25);
    const a = alpha * live;
    if (a <= 0) return;
    const reverse = topology.links[link].a !== route.from;
    const length = shapes[link].length;
    const end = Math.max(0.001, progress * length);
    ctx.strokeStyle = hsl(tripletOf(route.origin), a);
    ctx.lineWidth = 3;
    ctx.beginPath();
    tracePart(link, 0, end, reverse);
    ctx.stroke();
    if (progress >= 1) {
      // A chevron at the middle pointing at the next hop, the way traffic goes.
      pointAt(link, length * 0.5 - 2, reverse, tmp);
      pointAt(link, length * 0.5 + 2, reverse, tan);
      const dx = tmp.x - tan.x;
      const dy = tmp.y - tan.y;
      const norm = Math.hypot(dx, dy) || 1;
      const ux = dx / norm;
      const uy = dy / norm;
      pointAt(link, length * 0.5, reverse, tmp);
      const cx = tmp.x - ux * 3;
      const cy = tmp.y - uy * 3;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - ux * 4 - uy * 4, cy - uy * 4 + ux * 4);
      ctx.lineTo(cx + ux * 2, cy + uy * 2);
      ctx.lineTo(cx - ux * 4 + uy * 4, cy - uy * 4 - ux * 4);
      ctx.stroke();
    }
  }

  function drawForwarding(timeline: Timeline, t: number): void {
    for (let i = 0; i < n; i++) {
      const { route, since, prev } = routeAt(timeline, i, t);
      const age = t - since;
      if (route && route.from >= 0) {
        // A route over the same link as before does not redraw itself.
        const same = prev !== null && prev.from === route.from;
        forwardEdge(timeline, i, route, same ? 1 : smooth(age / GROW), 1, t);
      }
      if (prev && prev.from >= 0 && (!route || route.from !== prev.from) && age < FADE_OUT) {
        forwardEdge(timeline, i, prev, 1, 1 - smooth(age / FADE_OUT), t);
      }
    }
  }

  function drawPacket(p: Packet, t: number): void {
    const duration = p.arrive - p.sent;
    const link = p.link;
    const length = shapes[link].length;
    const reverse = topology.links[link].a !== p.from;
    const head = ((t - p.sent) / duration) * length;
    const beads = p.path ? p.path.length : 1;
    let alpha = 1;
    if (p.cut !== undefined) alpha = 1 - clamp01((t - p.cut) / 0.3);
    if (alpha <= 0) return;
    const color = tripletOf(p.origin);
    const rgba = (a: number) => hsl(color, a);
    if (!p.path) {
      // A withdrawal is a ring: something taken away rather than handed over.
      if (head < 0 || head > length) return;
      pointAt(link, head, reverse, tmp);
      ctx.strokeStyle = rgba(alpha);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(tmp.x, tmp.y, 3.4, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }
    for (let k = 0; k < beads; k++) {
      const s = head - k * BEAD_GAP;
      if (s < 0 || s > length) continue;
      pointAt(link, s, reverse, tmp);
      ctx.fillStyle = rgba(alpha * (k === 0 ? 1 : 0.85));
      ctx.beginPath();
      ctx.arc(tmp.x, tmp.y, k === 0 ? BEAD_R + 0.5 : BEAD_R, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawPackets(timeline: Timeline, t: number): void {
    for (const p of timeline.packets) {
      const reach = (p.path ? p.path.length : 1) * BEAD_GAP;
      const speed = shapes[p.link].length / (p.arrive - p.sent);
      const lastSeen = (p.cut ?? p.arrive + reach / speed) + (p.cut !== undefined ? 0.3 : 0);
      if (t < p.sent || t > lastSeen) continue;
      drawPacket(p, t);
    }
  }

  function drawNodes(timeline: Timeline, t: number): void {
    if (!palette) return;
    const pal = palette;
    for (let i = 0; i < n; i++) {
      const { route, since, prev } = routeAt(timeline, i, t);
      const age = t - since;
      const x = px[i];
      const y = py[i];
      const originates = route !== null && route.from < 0;

      // Ground under the node, so lines end at its rim rather than running through it.
      ctx.fillStyle = hsl(pal.ground);
      ctx.beginPath();
      ctx.arc(x, y, NODE_R + 1, 0, Math.PI * 2);
      ctx.fill();

      // The disc: grows in when a route arrives, shrinks away when it is lost, and
      // trades color with its predecessor when the route moves to another origin.
      const grown = smooth(age / DISC);
      const target = (r: BestRoute | null) => (r === null ? 0 : r.from < 0 ? NODE_R - 2 : NODE_R * 0.5);
      const drawDisc = (r: BestRoute | null, radius: number, alpha: number) => {
        if (!r || radius <= 0.2 || alpha <= 0) return;
        ctx.fillStyle = hsl(tripletOf(r.origin), alpha);
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      };
      if (route) {
        const from = prev ? target(prev) : 0;
        drawDisc(route, from + (target(route) - from) * grown, prev && prev.origin !== route.origin ? grown : 1);
      }
      if (prev && age < DISC && (!route || prev.origin !== route.origin)) {
        drawDisc(prev, target(prev) * (route ? 1 : 1 - grown), 1 - grown);
      }

      // The outline takes the route's color, or stays neutral with none.
      const outline = route ? tripletOf(route.origin) : pal.node;
      ctx.strokeStyle = hsl(outline, route ? 0.95 : 0.85);
      ctx.lineWidth = originates ? 2 : 1.5;
      ctx.beginPath();
      ctx.arc(x, y, NODE_R, 0, Math.PI * 2);
      ctx.stroke();

      // One ripple when a new route takes effect.
      if (route && age >= 0 && age < RIPPLE) {
        const k = age / RIPPLE;
        ctx.strokeStyle = hsl(tripletOf(route.origin), 0.5 * (1 - k));
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(x, y, NODE_R + 2 + 10 * smooth(k), 0, Math.PI * 2);
        ctx.stroke();
      }

      // Validating: a ring that fades in when validation starts.
      if (timeline.validateAt !== Infinity && t >= timeline.validateAt && i !== topology.origin && i !== topology.rogue) {
        const a = smooth((t - timeline.validateAt) / RING_IN);
        ctx.strokeStyle = hsl(pal.ring, 0.75 * a);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, NODE_R + 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  function drawLabels(): void {
    if (!palette) return;
    const sides = tall ? LABEL_TALL : LABEL_WIDE;
    ctx.font = font;
    ctx.textBaseline = "middle";
    for (let i = 0; i < n; i++) {
      const side = sides[i];
      const gap = NODE_R + 9;
      ctx.fillStyle = hsl(i === focus ? palette.labelFocus : palette.label);
      ctx.textAlign = side === "e" ? "left" : side === "w" ? "right" : "center";
      const x = px[i] + (side === "e" ? gap : side === "w" ? -gap : 0);
      const y = py[i] + (side === "n" ? -gap : side === "s" ? gap : 0);
      ctx.fillText(`AS${asns[i]}`, x, y);
    }
  }

  return {
    resize(w, h, dpr, fontPx, family) {
      width = w;
      height = h;
      tall = w < 520;
      font = `${fontPx}px ${family}`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      layout();
    },
    setPalette(next) {
      palette = next;
    },
    draw(frame) {
      if (!palette || width === 0) return;
      ctx.clearRect(0, 0, width, height);
      ctx.globalAlpha = frame.alpha;
      const { timeline, t } = frame;
      drawLinks(timeline, t);
      drawForwarding(timeline, t);
      drawPackets(timeline, t);
      drawNodes(timeline, t);
      drawLabels();
      ctx.globalAlpha = 1;
    },
  };
}
