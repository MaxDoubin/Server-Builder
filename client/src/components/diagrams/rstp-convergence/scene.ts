/**
 * Everything the picture needs, as a pure function of the scene clock.
 *
 * layout() puts the four switches at the corners of a rectangle and finds
 * where each cable meets each plate. frameAt() reads the simulation's trace
 * and says, for one instant, what every port, plate and packet looks like.
 * Neither touches the DOM, so the component only has to draw what it is
 * handed, and a given time always gives the same picture: stepping, scrubbing
 * back and replaying cannot drift.
 */

import { RING, RING_CUT_LINK, simulate, type PortState, type Role } from "./rstp";

export const TRACE = simulate(RING, RING_CUT_LINK);

/** Seconds a port takes to change its look once the simulation changes it. */
const SETTLE = 0.3;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => {
  const c = clamp01(x);
  return c * c * (3 - 2 * c);
};

/* ---------------------------------------------------------------- layout */

export interface Point {
  x: number;
  y: number;
}

export interface PortSite extends Point {
  /** Unit vector pointing out of the plate, along the cable. */
  dx: number;
  dy: number;
}

export interface Layout {
  width: number;
  height: number;
  plateW: number;
  plateH: number;
  centers: Point[];
  /** Cable midpoints, by link. */
  mids: Point[];
}

/** Corner of the rectangle each switch sits in: SW1 top left, clockwise. */
const CORNER: [number, number][] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

export function layout(width: number, height: number): Layout {
  const plateW = Math.round(Math.max(66, Math.min(96, width * 0.125)));
  const plateH = Math.round(plateW * 0.62);
  const padX = Math.max(26, width * 0.06);
  const padY = Math.max(32, height * 0.13);
  const left = padX + plateW / 2;
  const right = width - padX - plateW / 2;
  const top = padY + plateH / 2;
  const bottom = height - padY - plateH / 2;
  const centers = CORNER.map(([cx, cy]) => ({ x: cx ? right : left, y: cy ? bottom : top }));
  const mids = RING.links.map((l) => ({
    x: (centers[l.a].x + centers[l.b].x) / 2,
    y: (centers[l.a].y + centers[l.b].y) / 2,
  }));
  return { width, height, plateW, plateH, centers, mids };
}

/** Where a bridge's port on a link meets the edge of its plate. */
export function portSite(lay: Layout, bridge: number, link: number): PortSite {
  const l = RING.links[link];
  const peer = l.a === bridge ? l.b : l.a;
  const from = lay.centers[bridge];
  const to = lay.centers[peer];
  const horizontal = Math.abs(to.x - from.x) > Math.abs(to.y - from.y);
  const dx = horizontal ? Math.sign(to.x - from.x) : 0;
  const dy = horizontal ? 0 : Math.sign(to.y - from.y);
  const reach = horizontal ? lay.plateW / 2 : lay.plateH / 2;
  return { x: from.x + dx * reach, y: from.y + dy * reach, dx, dy };
}

/* ---------------------------------------------------------------- frames */

interface PortKey {
  t: number;
  role: Role;
  fill: number;
}

const FILL: Record<PortState, number> = { discarding: 0, learning: 0.5, forwarding: 1 };

/** Each port's changes in time order, built once from the trace. */
const portKeys = new Map<string, PortKey[]>();
for (const e of TRACE.events) {
  if (e.kind !== "port") continue;
  const id = `${e.bridge}:${e.link}`;
  const list = portKeys.get(id) ?? [];
  list.push({ t: e.t, role: e.role, fill: FILL[e.state] });
  portKeys.set(id, list);
}

const bootAt = RING.bridges.map((_, i) => {
  const e = TRACE.events.find((x) => x.kind === "boot" && x.bridge === i);
  return e ? e.t : 0;
});

/** Each bridge's belief about the root, in time order. */
const beliefKeys = RING.bridges.map((_, i) =>
  TRACE.events.flatMap((e) => (e.kind === "belief" && e.bridge === i ? [{ t: e.t, own: e.root === i }] : [])),
);

export interface PortView {
  bridge: number;
  link: number;
  /** False until the bridge has powered on: the socket is unlit. */
  live: boolean;
  role: Role;
  /** The role this one replaced, drawn fading out while it changes. */
  previous: Role | null;
  /** How far the change has got, 0 to 1. */
  change: number;
  /** 0 discarding, 0.5 learning, 1 forwarding, moving smoothly between. */
  fill: number;
}

export type PacketKind = "bpdu" | "proposal" | "agreement";

export interface PacketView {
  id: number;
  link: number;
  from: number;
  to: number;
  kind: PacketKind;
  /** The bridge named in the packet. */
  root: number;
  /** Progress along the cable, 0 to 1, eased. */
  at: number;
  /** Opacity: it appears and leaves at the ports, not in the middle. */
  opacity: number;
}

export interface Landing {
  link: number;
  bridge: number;
  kind: PacketKind;
  /** 0 just landed, 1 gone. */
  age: number;
}

export interface BridgeView {
  /** 0 off, 1 fully powered. */
  power: number;
  /** 1 while the switch believes it is the root, moving smoothly. */
  crown: number;
}

export interface Frame {
  ports: PortView[];
  bridges: BridgeView[];
  packets: PacketView[];
  landings: Landing[];
  /** 0 before the cut, 1 once its mark has drawn. */
  cut: number;
}

const LANDING = 0.5;

export function frameAt(t: number): Frame {
  const ports: PortView[] = [];
  for (const [id, keys] of portKeys) {
    const [bridge, link] = id.split(":").map(Number);
    let i = -1;
    while (i + 1 < keys.length && keys[i + 1].t <= t) i += 1;
    if (i < 0) {
      ports.push({ bridge, link, live: false, role: "down", previous: null, change: 1, fill: 0 });
      continue;
    }
    const now = keys[i];
    const before = i > 0 ? keys[i - 1] : null;
    const change = smooth((t - now.t) / SETTLE);
    ports.push({
      bridge,
      link,
      live: true,
      role: now.role,
      previous: before && before.role !== now.role ? before.role : null,
      change,
      fill: before ? before.fill + (now.fill - before.fill) * change : now.fill,
    });
  }

  const bridges: BridgeView[] = RING.bridges.map((_, i) => {
    const keys = beliefKeys[i];
    let k = -1;
    while (k + 1 < keys.length && keys[k + 1].t <= t) k += 1;
    const own = k >= 0 && keys[k].own;
    const wasOwn = k > 0 && keys[k - 1].own;
    const since = k >= 0 ? smooth((t - keys[k].t) / SETTLE) : 1;
    const crown = own === wasOwn ? (own ? 1 : 0) : own ? since : 1 - since;
    return { power: smooth((t - bootAt[i]) / 0.4), crown };
  });

  const packets: PacketView[] = [];
  const landings: Landing[] = [];
  for (const p of TRACE.packets) {
    const kind: PacketKind = p.agreement ? "agreement" : p.proposal ? "proposal" : "bpdu";
    if (t >= p.depart && t <= p.arrive) {
      const u = (t - p.depart) / (p.arrive - p.depart);
      // Mostly steady, easing a little at each port so it leaves and lands
      // rather than sliding in from nowhere.
      const at = 0.7 * u + 0.3 * smooth(u);
      const opacity = Math.min(smooth(u / 0.08), smooth((1 - u) / 0.06));
      packets.push({ id: p.id, link: p.link, from: p.from, to: p.to, kind, root: p.root, at, opacity });
    } else if (t > p.arrive && t < p.arrive + LANDING) {
      landings.push({ link: p.link, bridge: p.to, kind, age: (t - p.arrive) / LANDING });
    }
  }

  return { ports, bridges, packets, landings, cut: smooth((t - TRACE.cutAt) / 0.3) };
}
