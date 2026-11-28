/**
 * Where everything sits, for a given width.
 *
 * The drawing is one topology in two arrangements. Wide: the stub resolver on
 * the left, the recursive resolver as a tall panel in the middle, the three
 * servers stacked on the right. Tall (a phone): the stub resolver on top, the
 * panel below it, the servers on the right of the panel. In both, a vertical
 * bus runs down the inside of the panel and one horizontal lane per server
 * leaves it, so every packet travels along straight lines at right angles and
 * each cache row sits on the lane of the server that taught the resolver
 * what the row holds.
 *
 * The SVG viewBox is the container's pixel width, so one unit is one CSS
 * pixel, type is the size it says it is, and nothing is scaled down on a
 * narrow screen.
 */

import type { Lane, Route } from "./script";

export interface Pt {
  x: number;
  y: number;
}

export interface Rect extends Pt {
  w: number;
  h: number;
}

export interface Path {
  pts: Pt[];
  /** Cumulative length at each point. */
  cum: number[];
}

export interface Layout {
  wide: boolean;
  w: number;
  h: number;
  stub: Rect;
  panel: Rect;
  servers: [Rect, Rect, Rect];
  lanes: [number, number, number];
  busX: number;
  /** The junction where the stub resolver's link meets the bus. */
  junction: Pt;
  /** Left and right ends of a cache row: its text and bar, and the port chips land on. */
  rowX: number;
  portX: number;
  title: Pt;
  cacheLabel: Pt;
  /** The bus line, top to bottom. */
  bus: [Pt, Pt];
  /** The stub resolver's link, from its edge to the junction. */
  stubLink: [Pt, Pt];
  paths: {
    ask: Path;
    out: [Path, Path, Path];
    back: [Path, Path, Path];
    reply: Path;
  };
}

/** Below this the wide arrangement does not fit. */
export const WIDE_FROM = 560;

/** Snap to the pixel centre so one-pixel lines stay sharp. */
const px = (v: number): number => Math.round(v) + 0.5;

function path(...pts: Pt[]): Path {
  // Drop points that sit on the line between their neighbours, so a lane
  // that needs no bend is two points, not three.
  const kept = pts.filter((p, i) => {
    const a = pts[i - 1];
    const b = pts[i + 1];
    if (!a || !b) return true;
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
  const cum = [0];
  for (let i = 1; i < kept.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(kept[i].x - kept[i - 1].x, kept[i].y - kept[i - 1].y));
  }
  return { pts: kept, cum };
}

export function pointAlong(p: Path, u: number): Pt {
  const total = p.cum[p.cum.length - 1];
  const d = Math.max(0, Math.min(1, u)) * total;
  let i = 1;
  while (i < p.cum.length - 1 && p.cum[i] < d) i++;
  const span = p.cum[i] - p.cum[i - 1] || 1;
  const k = (d - p.cum[i - 1]) / span;
  const a = p.pts[i - 1];
  const b = p.pts[i];
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

export function routePath(layout: Layout, route: Route, lane: Lane): Path {
  switch (route) {
    case "ask":
      return layout.paths.ask;
    case "out":
      return layout.paths.out[lane];
    case "back":
      return layout.paths.back[lane];
    case "reply":
      return layout.paths.reply;
  }
}

export function makeLayout(width: number): Layout {
  const w = Math.max(280, Math.round(width));
  const wide = w >= WIDE_FROM;

  const stubW = wide ? 128 : 132;
  const stubH = 62;
  const serverW = wide ? 146 : 128;
  const serverH = 46;

  let h: number;
  let panel: Rect;
  let stub: Rect;
  let busX: number;
  let junctionY: number;
  let lanes: [number, number, number];
  let title: Pt;
  let cacheLabel: Pt;
  let bus: [Pt, Pt];

  if (wide) {
    h = Math.max(262, Math.min(330, Math.round(w / 2.3)));
    const x = stubW + 40;
    panel = { x: px(x), y: px(0), w: Math.round(w - serverW - 48 - x), h: h - 1 };
    busX = px(x + 18);
    const top = 78;
    const bottom = h - 34;
    lanes = [px(top), px((top + bottom) / 2), px(bottom)];
    junctionY = lanes[1];
    stub = { x: 0.5, y: junctionY - stubH / 2, w: stubW, h: stubH };
    title = { x: busX + 14, y: 26 };
    cacheLabel = { x: busX + 14, y: top - 30 };
    bus = [
      { x: busX, y: lanes[0] },
      { x: busX, y: lanes[2] },
    ];
  } else {
    const panelY = stubH + 28;
    const first = panelY + 78;
    h = first + 156 + 38;
    panel = { x: px(0), y: px(panelY), w: Math.round(w - serverW - 24), h: h - panelY - 1 };
    busX = px(16);
    lanes = [px(first), px(first + 78), px(first + 156)];
    junctionY = px(panelY + 20);
    stub = { x: 0.5, y: 0.5, w: stubW, h: stubH };
    title = { x: busX + 14, y: panelY + 24 };
    cacheLabel = { x: busX + 14, y: panelY + 48 };
    bus = [
      { x: busX, y: junctionY },
      { x: busX, y: lanes[2] },
    ];
  }

  const junction: Pt = { x: busX, y: junctionY };
  const rowX = busX + 14;
  const portX = panel.x + panel.w - 16;

  const servers = lanes.map((y) => ({
    x: w - serverW - 0.5,
    y: y - serverH / 2,
    w: serverW,
    h: serverH,
  })) as Layout["servers"];

  const stubAnchor: Pt = wide
    ? { x: stub.x + stub.w, y: junctionY }
    : { x: busX, y: stub.y + stub.h };

  const serverEdge = (i: number): Pt => ({ x: servers[i].x, y: lanes[i] });
  const port = (i: number): Pt => ({ x: portX, y: lanes[i] });

  const out = lanes.map((y, i) =>
    path(junction, { x: busX, y }, serverEdge(i)),
  ) as Layout["paths"]["out"];
  const back = lanes.map((_, i) => path(serverEdge(i), port(i))) as Layout["paths"]["back"];

  return {
    wide,
    w,
    h,
    stub,
    panel,
    servers,
    lanes,
    busX,
    junction,
    rowX,
    portX,
    title,
    cacheLabel,
    bus,
    stubLink: [stubAnchor, junction],
    paths: {
      ask: path(stubAnchor, junction),
      out,
      back,
      reply: path(port(2), { x: busX, y: lanes[2] }, junction, stubAnchor),
    },
  };
}
