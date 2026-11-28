/**
 * A small, real BGP: the model behind the BgpPropagation figure.
 *
 * This is not a drawing of a scripted story. It is a discrete-event
 * simulation of eBGP between single-router autonomous systems, and the
 * picture is a pure function of its output. Nothing here knows about pixels.
 *
 * What is modeled, from RFC 4271:
 *
 *   - Each AS keeps what every neighbor last told it (its Adj-RIB-In) and
 *     runs the decision process over that. Section 9.1.2.2 (a) says the
 *     route with the fewest ASes in its AS_PATH wins, after the degree of
 *     preference of section 9.1.1. Every AS here has the same policy, so
 *     the degree of preference is equal and AS_PATH length is the step that
 *     decides. The one tie-break that is ever needed is section 9.1.2.2 (f),
 *     the lowest BGP Identifier, with the neighbor's AS number standing in
 *     for it.
 *   - A speaker that advertises over eBGP puts its own AS number at the
 *     front of the AS_PATH (section 5.1.2). The origin starts the path.
 *   - A route whose AS_PATH holds the receiver's own AS number is excluded
 *     (section 9.1.2). Here that is done at the sender, which skips any
 *     neighbor already in the path, as Junos does unless told otherwise
 *     (advertise-peer-as). The outcome is the same and no packet is drawn
 *     only to be thrown away, so the receiving side of the check is not
 *     modeled: with the sender's check in place it could never fire.
 *   - When a best route goes away, the AS withdraws it (section 4.3) or, if
 *     it already knew another route, advertises that one instead. The
 *     neighbors that had been using it do the same in turn, which is why a
 *     failure takes several steps to settle.
 *   - RPKI origin validation (RFC 6811): a route is Invalid when a ROA
 *     covers the prefix and its origin AS (the last AS in the path) is not
 *     the one the ROA names. A validating AS excludes Invalid routes, both
 *     as they arrive and, when validation is switched on, from what it
 *     already holds.
 *
 * What is left out on purpose: iBGP, LOCAL_PREF and every other attribute
 * (equal everywhere), MED, route-advertisement timers, and the session
 * state machine. Time is compressed: a link's delay here is its drawn
 * length, so a long link is slow, and nothing else about timing is real.
 *
 * Time is in seconds from the start of the loop.
 */

import { curveLength } from "./geometry";

export interface AsSpec {
  asn: number;
  /** Position in the wide layout, 0 to 1 on each axis. */
  x: number;
  y: number;
}

export interface Link {
  /** The two ASes it joins, by index: one eBGP session. */
  a: number;
  b: number;
  /**
   * How far the line bows away from straight, as a fraction of its chord
   * (positive bows to the left of a to b). A long-haul link is drawn as an
   * arc, and its extra length is what makes it slow.
   */
  bend?: number;
  /**
   * Multiplier on how long a packet takes to cross, for a link that is
   * slower than its length alone says (congested, or a long haul with many
   * repeaters). Left out it is 1.
   */
  latency?: number;
}

export interface Topology {
  ases: readonly AsSpec[];
  links: readonly Link[];
  /** Index of the AS that legitimately originates the prefix. */
  origin: number;
  /** Index of the AS that later announces the same prefix without a ROA. */
  rogue: number;
}

export type ScriptOp =
  | { op: "originate"; as: number }
  | { op: "linkDown"; link: number }
  | { op: "linkUp"; link: number }
  | { op: "validate" };

/** What the receiving AS did with a packet. */
export type Outcome =
  /** It became the receiver's best route. */
  | "best"
  /** It was kept as a candidate but is not the best. */
  | "kept"
  /** A withdrawal. */
  | "withdraw"
  /** Excluded by origin validation. */
  | "invalid"
  /** The link failed while it was in flight. */
  | "lost";

export interface Packet {
  from: number;
  to: number;
  link: number;
  sent: number;
  arrive: number;
  /** When the link failed under it, if it did. It is not delivered. */
  cut?: number;
  /** The AS_PATH carried, or null for a withdrawal. */
  path: readonly number[] | null;
  /** Origin AS of the route (or of the one being withdrawn). */
  origin: number;
  outcome: Outcome;
}

export interface BestRoute {
  /** The neighbor it was learned from, or -1 when the AS originates it. */
  from: number;
  /** The AS_PATH as received: nearest AS first, origin last. Empty if local. */
  path: readonly number[];
  /** Origin AS number (the AS's own when it originates). */
  origin: number;
}

export interface BestChange {
  t: number;
  route: BestRoute | null;
}

export interface RibChange {
  t: number;
  from: number;
  path: readonly number[] | null;
}

export interface Stop {
  /** When the picture is settled, which is where Step pauses. */
  t: number;
  op: ScriptOp;
  /** When the operation itself happens. */
  opAt: number;
}

export interface Timeline {
  packets: Packet[];
  best: BestChange[][];
  rib: RibChange[][];
  /** [start, end] of each link's failure, end Infinity while it is down. */
  down: [number, number][][];
  /** When origin validation is switched on, or Infinity. */
  validateAt: number;
  /** Per operation: when it happens and when the picture has settled. */
  stops: Stop[];
  /** First time anything starts to move. */
  start: number;
  duration: number;
}

/** Seconds a packet takes to cross a link of drawn length 1 (the wide layout's height). */
export const SECONDS_PER_UNIT = 1.6;
/** The wide layout's width over its height, so link lengths match what is drawn. */
export const WIDE_ASPECT = 1.9;
/** Seconds between a packet arriving and the AS acting on it. */
export const PROCESS = 0.22;
/** Seconds between a link or policy change and the ASes reacting to it. */
export const REACT = 0.6;
/** Quiet time before the first operation and between operations. */
export const HOLD = 1.4;
/** Time the last transitions need to finish after the network goes quiet. */
export const SETTLE = 0.7;

/** The prefix, documentation space from RFC 5737 (TEST-NET-1). */
export const PREFIX = "192.0.2.0/24";


type Path = readonly number[];

interface Event {
  t: number;
  seq: number;
  kind: "deliver" | "act" | "reactLink" | "reactAll" | "validate" | "down" | "up" | "originate";
  packet?: Packet;
  node?: number;
  link?: number;
  epoch?: number;
}

/** Drawn length of a link in the wide layout, in units of that layout's height. */
export function linkLength(topology: Topology, link: number): number {
  const { a, b, bend = 0 } = topology.links[link];
  const pa = topology.ases[a];
  const pb = topology.ases[b];
  return curveLength(pa.x * WIDE_ASPECT, pa.y, pb.x * WIDE_ASPECT, pb.y, bend);
}

/** Seconds a packet takes to cross a link. */
export function linkDelay(topology: Topology, link: number): number {
  return linkLength(topology, link) * SECONDS_PER_UNIT * (topology.links[link].latency ?? 1);
}

function samePath(a: Path | null, b: Path | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function simulate(topology: Topology, script: readonly ScriptOp[]): Timeline {
  const n = topology.ases.length;
  const asn = topology.ases.map((a) => a.asn);
  const legitOrigin = asn[topology.origin];
  const neighbors: { to: number; link: number }[][] = Array.from({ length: n }, () => []);
  topology.links.forEach(({ a, b }, link) => {
    neighbors[a].push({ to: b, link });
    neighbors[b].push({ to: a, link });
  });

  const linkUp = topology.links.map(() => true);
  const epoch = topology.links.map(() => 0);
  // rib[i].get(j): the path neighbor j last advertised to i, already past loop and validity checks.
  const rib: Map<number, Path>[] = Array.from({ length: n }, () => new Map());
  // sent[i].get(j): what i last advertised to j (absent means nothing).
  const sent: Map<number, Path>[] = Array.from({ length: n }, () => new Map());
  const local = new Array<boolean>(n).fill(false);
  const best: (BestRoute | null)[] = new Array(n).fill(null);
  let validating = false;

  const timeline: Timeline = {
    packets: [],
    best: Array.from({ length: n }, () => []),
    rib: Array.from({ length: n }, () => []),
    down: topology.links.map(() => []),
    validateAt: Infinity,
    stops: [],
    start: 0,
    duration: 0,
  };

  const queue: Event[] = [];
  let seq = 0;
  const push = (e: Omit<Event, "seq">) => {
    queue.push({ ...e, seq: seq++ });
  };
  const popNext = (): Event | undefined => {
    if (queue.length === 0) return undefined;
    let at = 0;
    for (let i = 1; i < queue.length; i++) {
      const a = queue[i];
      const b = queue[at];
      if (a.t < b.t || (a.t === b.t && a.seq < b.seq)) at = i;
    }
    return queue.splice(at, 1)[0];
  };

  const isInvalid = (path: Path): boolean => path[path.length - 1] !== legitOrigin;

  /** Highest preference first: own route, then fewest ASes, then lowest neighbor AS number. */
  function decide(i: number): BestRoute | null {
    if (local[i]) return { from: -1, path: [], origin: asn[i] };
    let pick: BestRoute | null = null;
    for (const [from, path] of rib[i]) {
      if (
        !pick ||
        path.length < pick.path.length ||
        (path.length === pick.path.length && asn[from] < asn[pick.from])
      ) {
        pick = { from, path, origin: path[path.length - 1] };
      }
    }
    return pick;
  }

  function advertise(i: number, t: number): void {
    const route = best[i];
    for (const { to, link } of neighbors[i]) {
      if (!linkUp[link]) continue;
      const out: Path | null =
        route && !route.path.includes(asn[to]) ? [asn[i], ...route.path] : null;
      const was = sent[i].get(to) ?? null;
      if (samePath(out, was)) continue;
      if (out) sent[i].set(to, out);
      else sent[i].delete(to);
      const shown = out ?? was;
      if (!shown) continue;
      const packet: Packet = {
        from: i,
        to,
        link,
        sent: t,
        arrive: t + linkDelay(topology, link),
        path: out,
        origin: shown[shown.length - 1],
        outcome: out ? "kept" : "withdraw",
      };
      timeline.packets.push(packet);
      push({ t: packet.arrive, kind: "deliver", packet, epoch: epoch[link] });
    }
  }

  function recompute(i: number, t: number): void {
    const next = decide(i);
    const prev = best[i];
    const unchanged =
      prev === next ||
      (prev && next && prev.from === next.from && samePath(prev.path, next.path));
    if (unchanged) return;
    best[i] = next;
    timeline.best[i].push({ t, route: next });
    advertise(i, t);
  }

  function setRib(i: number, from: number, path: Path | null, t: number): void {
    if (path) rib[i].set(from, path);
    else rib[i].delete(from);
    timeline.rib[i].push({ t, from, path });
  }

  /** Run the queue until nothing is left, and return the time of the last event. */
  function drain(): number {
    let last = 0;
    for (let e = popNext(); e; e = popNext()) {
      if (e.kind !== "deliver") last = Math.max(last, e.t);
      if (e.kind === "deliver" && e.packet) {
        const p = e.packet;
        if (e.epoch !== epoch[p.link]) {
          // Already cut short by the failure, so it does not keep the network busy.
          continue;
        }
        last = Math.max(last, e.t);
        if (p.path && validating && isInvalid(p.path)) {
          p.outcome = "invalid";
          continue;
        }
        push({ t: e.t + PROCESS, kind: "act", packet: p, node: p.to });
      } else if (e.kind === "act" && e.packet && e.node !== undefined) {
        const p = e.packet;
        setRib(e.node, p.from, p.path, e.t);
        recompute(e.node, e.t);
        const now = best[e.node];
        p.outcome = !p.path
          ? "withdraw"
          : now && now.from === p.from && samePath(now.path, p.path)
            ? "best"
            : "kept";
      } else if (e.kind === "originate" && e.node !== undefined) {
        local[e.node] = true;
        recompute(e.node, e.t);
      } else if (e.kind === "down" && e.link !== undefined) {
        const { a, b } = topology.links[e.link];
        linkUp[e.link] = false;
        epoch[e.link]++;
        timeline.down[e.link].push([e.t, Infinity]);
        for (const p of timeline.packets) {
          if (p.link === e.link && p.sent <= e.t && p.arrive > e.t) {
            p.outcome = "lost";
            p.cut = e.t;
          }
        }
        sent[a].delete(b);
        sent[b].delete(a);
        push({ t: e.t + REACT, kind: "reactLink", node: a, link: e.link });
        push({ t: e.t + REACT, kind: "reactLink", node: b, link: e.link });
      } else if (e.kind === "up" && e.link !== undefined) {
        const { a, b } = topology.links[e.link];
        linkUp[e.link] = true;
        const spans = timeline.down[e.link];
        spans[spans.length - 1][1] = e.t;
        push({ t: e.t + REACT, kind: "reactLink", node: a, link: e.link });
        push({ t: e.t + REACT, kind: "reactLink", node: b, link: e.link });
      } else if (e.kind === "reactLink" && e.node !== undefined && e.link !== undefined) {
        const { a, b } = topology.links[e.link];
        const other = e.node === a ? b : a;
        if (linkUp[e.link]) {
          // Session is back: tell the neighbor what we would have told it.
          advertise(e.node, e.t);
        } else if (rib[e.node].has(other)) {
          setRib(e.node, other, null, e.t);
          recompute(e.node, e.t);
        }
      } else if (e.kind === "validate") {
        validating = true;
        timeline.validateAt = e.t;
        for (let i = 0; i < n; i++) {
          for (const [from, path] of [...rib[i]]) {
            if (isInvalid(path)) setRib(i, from, null, e.t + REACT);
          }
        }
        for (let i = 0; i < n; i++) push({ t: e.t + REACT, kind: "reactAll", node: i });
      } else if (e.kind === "reactAll" && e.node !== undefined) {
        recompute(e.node, e.t);
      }
    }
    return last;
  }

  let now = HOLD * 0.6;
  timeline.start = now;
  for (const op of script) {
    const opAt = now;
    if (op.op === "originate") push({ t: opAt, kind: "originate", node: op.as });
    else if (op.op === "linkDown") push({ t: opAt, kind: "down", link: op.link });
    else if (op.op === "linkUp") push({ t: opAt, kind: "up", link: op.link });
    else push({ t: opAt, kind: "validate" });
    const quiet = drain();
    const settled = Math.max(quiet, opAt + REACT) + SETTLE;
    timeline.stops.push({ t: settled, op, opAt });
    now = settled + HOLD;
  }
  // The validation sweep records its removals ahead of the clock, so put each history in order.
  for (const history of timeline.rib) history.sort((a, b) => a.t - b.t);
  timeline.duration = now;
  return timeline;
}

/** The best route of AS `i` at time `t`, with the time it took effect. */
export function bestAt(timeline: Timeline, i: number, t: number): { route: BestRoute | null; since: number } {
  const history = timeline.best[i];
  let route: BestRoute | null = null;
  let since = -Infinity;
  for (let k = 0; k < history.length && history[k].t <= t; k++) {
    route = history[k].route;
    since = history[k].t;
  }
  return { route, since };
}

/** What AS `i` holds from each neighbor at time `t`, best first. */
export function ribAt(
  timeline: Timeline,
  asns: readonly number[],
  i: number,
  t: number,
): { from: number; path: Path }[] {
  const held = new Map<number, Path>();
  for (const c of timeline.rib[i]) {
    if (c.t > t) break;
    if (c.path) held.set(c.from, c.path);
    else held.delete(c.from);
  }
  return [...held.entries()]
    .map(([from, path]) => ({ from, path }))
    .sort((x, y) => x.path.length - y.path.length || asns[x.from] - asns[y.from]);
}
