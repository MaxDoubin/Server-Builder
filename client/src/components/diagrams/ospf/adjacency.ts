/**
 * The protocol half of the OSPF adjacency figure: no canvas, no React.
 *
 * Each scene is built by running a small discrete event simulation of the
 * routers, so that every state change in the drawing has a packet behind it.
 * A router only moves when a handler reacts to a packet that arrived, and the
 * handlers follow RFC 2328: the neighbor state machine of section 10.3, the
 * DD rules of 10.6 and 10.8, the request and update cycle of 10.9, whether to
 * become adjacent in 10.4 and the election in 9.4. The result is plain data
 * (packets in flight, state changes, database changes, roles) that the
 * painter reads at any time t, which is also what makes the figure
 * steppable and testable without a browser.
 *
 * What is simplified, on purpose:
 *
 *   - Time is for reading, not to scale. Hello, retransmit and dead timers
 *     are far longer than a second; flight and think times here are only
 *     long enough to follow.
 *   - DD packets carry at most three LSA headers and LSRs at most two
 *     requests, so that a five-LSA database needs more than one packet.
 *   - On the segment, the bring-up of each adjacency is compressed to
 *     ExStart, Exchange, Full. The first scene shows the packets behind
 *     those steps, and the databases there already match.
 *   - Only the Hello that changes the outcome is drawn in the election.
 */

export const NEIGHBOR_STATES = [
  "Down",
  "Init",
  "2-Way",
  "ExStart",
  "Exchange",
  "Loading",
  "Full",
] as const;
export type NeighborState = (typeof NEIGHBOR_STATES)[number];

export type PacketKind = "Hello" | "DD" | "LSR" | "LSU" | "LSAck";

/** The interface states of RFC 2328 section 9.1 that the segment passes through. */
export type Role = "Waiting" | "DR" | "BDR" | "DROther";

/** An LSA slot in a database: absent, known from a header but not held, or held. */
export type LsaStatus = "none" | "requested" | "held";

export interface RouterInfo {
  name: string;
  /** Router ID, dotted quad. */
  id: string;
  /** Router priority, used only on the segment. */
  priority: number;
}

/** What a packet carries, in the terms the painter draws. */
export interface Payload {
  /** Hello: the routers in its neighbor list. */
  seen: number[];
  /** Hello: the DR and BDR it names, as router indexes, -1 for 0.0.0.0. */
  dr: number;
  bdr: number;
  /** DD: the I, M and MS bits. */
  bits?: [boolean, boolean, boolean];
  /** DD and LSAck: LSA headers. LSR: requested LSAs. LSU: full LSAs. */
  lsas?: number[];
}

export interface Packet {
  kind: PacketKind;
  from: number;
  sent: number;
  /** One entry per receiver: a Hello on a segment reaches every router. */
  hops: { to: number; arrive: number }[];
  payload: Payload;
}

/** `router` moved its view of `peer` to `to`. */
export interface Move {
  t: number;
  router: number;
  peer: number;
  to: NeighborState;
}

export interface LsdbEvent {
  t: number;
  router: number;
  lsa: number;
  status: LsaStatus;
}

export interface RoleEvent {
  t: number;
  router: number;
  role: Role;
}

/** A moment worth stopping at: a packet landed and its effects have played. */
export interface Beat {
  /** When the cause happens. */
  t: number;
  /** When its effects have settled; stepping stops here. */
  settle: number;
  text: string;
}

export interface Scene {
  id: "link" | "segment";
  routers: RouterInfo[];
  /** Number of LSA slots in a database. */
  lsaCount: number;
  initialLsdb: LsaStatus[][];
  packets: Packet[];
  moves: Move[];
  lsdb: LsdbEvent[];
  roles: RoleEvent[];
  beats: Beat[];
  duration: number;
  /** Plain-language description of the settled picture. */
  summary: string;
}

/** Seconds a beat's effects need to play out before stepping lands on it. */
const SETTLE = 0.85;
/** The picture rests this long after the last event before the loop ends. */
const HOLD = 3.4;
/** Nothing happens while the scene fades in. */
const LEAD_IN = 1.0;

function ridNumber(id: string): number {
  return id.split(".").reduce((n, part) => n * 256 + Number(part), 0);
}

/** A minimal event queue: handlers run in time order, FIFO within a tick. */
function createEngine() {
  const queue: { t: number; seq: number; run: (t: number) => void }[] = [];
  let seq = 0;
  return {
    at(t: number, run: (t: number) => void) {
      queue.push({ t, seq: seq++, run });
    },
    run() {
      while (queue.length > 0) {
        queue.sort((a, b) => a.t - b.t || a.seq - b.seq);
        const next = queue.shift();
        next?.run(next.t);
      }
    },
  };
}

function finish(scene: Omit<Scene, "duration">): Scene {
  const last = Math.max(
    ...scene.packets.flatMap((p) => p.hops.map((h) => h.arrive)),
    ...scene.moves.map((m) => m.t),
  );
  scene.moves.sort((a, b) => a.t - b.t);
  scene.beats.sort((a, b) => a.t - b.t);
  return { ...scene, duration: last + SETTLE + HOLD };
}

/* -------------------------------------------------------------------------
   Scene one: two routers on a point-to-point link (RFC 2328 figure 14).
   ------------------------------------------------------------------------- */

const FLIGHT = 0.95;
const THINK = 0.55;
const ACK_DELAY = 1.1;
/** On the segment a Hello goes down a stub, along the bus, up a stub. */
export const BUS_STUB = 0.28;
export const BUS_HOP = 0.3;
/** LSA headers per DD packet and LSAs per LSR in this illustration. */
const HEADERS_PER_DD = 3;
const REQUESTS_PER_LSR = 2;

interface LinkRouter {
  state: NeighborState;
  master: boolean;
  /** LSAs not yet described to the neighbor in a DD. */
  toDescribe: number[];
  /** Whether the last DD this router sent had the more bit set. */
  sentMore: boolean;
  db: LsaStatus[];
  /** The request list: LSAs seen in a header and not yet received. */
  requests: number[];
}

export function buildLinkScene(): Scene {
  const routers: RouterInfo[] = [
    { name: "RT1", id: "1.1.1.1", priority: 1 },
    { name: "RT2", id: "2.2.2.2", priority: 1 },
  ];
  // RT2 holds the whole database. RT1 is missing the last three, so RT1 has
  // something to request and RT2 has nothing: the case figure 14 draws.
  const initialLsdb: LsaStatus[][] = [
    ["held", "held", "none", "none", "none"],
    ["held", "held", "held", "held", "held"],
  ];

  const engine = createEngine();
  const packets: Packet[] = [];
  const moves: Move[] = [];
  const lsdb: LsdbEvent[] = [];
  const beats: Beat[] = [
    {
      t: 0,
      settle: LEAD_IN - 0.2,
      text: "Two routers share a point-to-point link. Each holds the other at Down.",
    },
  ];
  const st: LinkRouter[] = initialLsdb.map((db) => ({
    state: "Down",
    master: false,
    toDescribe: db.flatMap((status, lsa) => (status === "held" ? [lsa] : [])),
    sentMore: false,
    db: db.slice(),
    requests: [],
  }));

  const other = (r: number) => 1 - r;
  const rid = (r: number) => ridNumber(routers[r].id);
  const name = (r: number) => routers[r].name;
  const note = (t: number, text: string) => beats.push({ t, settle: t + SETTLE, text });
  const move = (router: number, to: NeighborState, t: number) => {
    st[router].state = to;
    moves.push({ t, router, peer: other(router), to });
  };

  /** Put a packet on the wire and schedule its delivery. */
  const send = (from: number, kind: PacketKind, partial: Partial<Payload>, t: number) => {
    const to = other(from);
    const arrive = t + FLIGHT;
    const payload: Payload = { seen: [], dr: -1, bdr: -1, ...partial };
    packets.push({ kind, from, sent: t, hops: [{ to, arrive }], payload });
    engine.at(arrive, (now) => deliver(to, kind, payload, now));
  };

  /** The next DD this router sends: a chunk of its own headers. */
  const sendNextDd = (r: number, t: number) => {
    const me = st[r];
    const chunk = me.toDescribe.splice(0, HEADERS_PER_DD);
    me.sentMore = me.toDescribe.length > 0;
    send(r, "DD", { bits: [false, me.sentMore, me.master], lsas: chunk }, t);
  };

  /** ExStart: declare yourself master with an empty DD (section 10.3). */
  const startExStart = (r: number, t: number) => {
    st[r].master = true;
    engine.at(t + THINK, (now) => send(r, "DD", { bits: [true, true, true], lsas: [] }, now));
  };

  /** Compare incoming headers with the database: a missing one is requested. */
  const readHeaders = (r: number, lsas: number[], t: number): number => {
    let missing = 0;
    for (const lsa of lsas) {
      if (st[r].db[lsa] !== "none") continue;
      st[r].db[lsa] = "requested";
      st[r].requests.push(lsa);
      lsdb.push({ t, router: r, lsa, status: "requested" });
      missing += 1;
    }
    return missing;
  };

  const sendLsr = (r: number, t: number) => {
    send(r, "LSR", { lsas: st[r].requests.slice(0, REQUESTS_PER_LSR) }, t);
  };

  /** ExchangeDone: Loading if the request list is not empty, else Full. */
  const exchangeDone = (r: number, t: number) => {
    if (st[r].requests.length === 0) {
      move(r, "Full", t);
      return;
    }
    move(r, "Loading", t);
    // The last DD answer leaves first; the request follows it down the link.
    engine.at(t + THINK + 0.85, (now) => sendLsr(r, now));
  };

  const deliver = (r: number, kind: PacketKind, p: Payload, t: number) => {
    const me = st[r];
    const peer = other(r);
    const lsas = p.lsas ?? [];

    if (kind === "Hello") {
      if (me.state === "Down") {
        move(r, "Init", t);
        // A Hello that does not list us tells the sender nothing yet, so our
        // next Hello goes out with the sender in its neighbor list.
        if (!p.seen.includes(r)) {
          engine.at(t + THINK + 0.2, (now) => send(r, "Hello", { seen: [peer] }, now));
        }
      }
      if (p.seen.includes(r) && me.state === "Init") {
        // 2-WayReceived. A point-to-point link always becomes adjacent
        // (10.4), so the neighbor passes through 2-Way and lands on ExStart.
        move(r, "2-Way", t);
        move(r, "ExStart", t);
        startExStart(r, t);
        note(
          t,
          `${name(r)} receives a Hello from ${name(peer)} that lists ${name(r)}. Two-way communication is confirmed, and a point-to-point link always becomes adjacent, so ${name(r)} passes through 2-Way to ExStart.`,
        );
      } else {
        note(
          t,
          `${name(r)} receives a Hello from ${name(peer)} that lists no neighbors, so ${name(peer)} has not heard ${name(r)} yet. ${name(r)} holds ${name(peer)} at Init.`,
        );
      }
      return;
    }

    if (kind === "DD") {
      const [initBit, moreBit, masterBit] = p.bits ?? [false, false, false];

      if (me.state === "Init") {
        // A DD from a neighbor also proves two-way communication (10.6, Init).
        move(r, "2-Way", t);
        move(r, "ExStart", t);
        startExStart(r, t);
        note(
          t,
          `${name(r)} receives a DD from ${name(peer)} while still at Init. A DD proves two-way communication too, so ${name(r)} goes to ExStart and declares itself master.`,
        );
        return;
      }

      if (me.state === "ExStart") {
        if (initBit && moreBit && masterBit && lsas.length === 0 && rid(peer) > rid(r)) {
          me.master = false;
          move(r, "Exchange", t);
          note(
            t,
            `${name(r)} receives an empty DD with the init, more and master bits set. ${name(peer)} has the higher router ID, so ${name(peer)} is master and ${name(r)} becomes slave.`,
          );
          engine.at(t + THINK, (now) => sendNextDd(r, now));
        } else if (!initBit && !masterBit && rid(peer) < rid(r)) {
          me.master = true;
          move(r, "Exchange", t);
          readHeaders(r, lsas, t);
          note(
            t,
            `${name(r)} receives the slave's answer, with the master bit clear and its own sequence number. ${name(r)} is master, and the exchange begins.`,
          );
          engine.at(t + THINK, (now) => sendNextDd(r, now));
        }
        return;
      }

      if (me.state !== "Exchange") return;
      const missing = readHeaders(r, lsas, t);
      // Done when the neighbor's packet has the more bit off and ours did too.
      const done = !moreBit && !me.sentMore;

      if (me.master) {
        if (done) {
          exchangeDone(r, t);
          note(
            t,
            `${name(r)} has sent and received a DD with the more bit off. The exchange is done. Its request list is empty, so ${name(r)} goes straight to Full.`,
          );
        } else {
          note(t, `${name(r)} receives the slave's answer and sends the next DD with the next sequence number.`);
          engine.at(t + THINK, (now) => sendNextDd(r, now));
        }
        return;
      }

      // The slave answers every DD, even the last one.
      engine.at(t + THINK, (now) => sendNextDd(r, now));
      if (done) {
        exchangeDone(r, t);
        note(
          t,
          `The last DD from ${name(peer)} has the more bit off, and so does ${name(r)}'s answer. The exchange is done. ${name(r)}'s request list is not empty, so it goes to Loading.`,
        );
      } else if (missing > 0) {
        note(
          t,
          `${name(r)} compares the LSA headers in the DD with its database. ${missing === 1 ? "One is" : "Some are"} missing, so ${missing === 1 ? "it goes" : "they go"} on the request list.`,
        );
      } else {
        note(t, `${name(r)} compares the LSA headers in the DD with its database and answers with the same sequence number.`);
      }
      return;
    }

    if (kind === "LSR") {
      note(
        t,
        `${name(r)} receives a Link State Request for ${lsas.length === 1 ? "the last LSA" : "two LSAs"} and answers with ${lsas.length === 1 ? "it" : "them"}, in full, in a Link State Update.`,
      );
      engine.at(t + THINK, (now) => send(r, "LSU", { lsas }, now));
      return;
    }

    if (kind === "LSU") {
      for (const lsa of lsas) {
        me.db[lsa] = "held";
        me.requests = me.requests.filter((x) => x !== lsa);
        lsdb.push({ t, router: r, lsa, status: "held" });
      }
      // Each LSA is acknowledged, a little later, in an LSAck.
      engine.at(t + ACK_DELAY, (now) => send(r, "LSAck", { lsas }, now));
      if (me.requests.length > 0) {
        note(
          t,
          `The LSAs leave ${name(r)}'s request list, but one is still on it, so ${name(r)} stays in Loading and requests it.`,
        );
        engine.at(t + THINK, (now) => sendLsr(r, now));
      } else {
        move(r, "Full", t);
        note(
          t,
          `The request list is empty. ${name(r)} reaches Full, and both routers now hold the same five LSAs.`,
        );
      }
      return;
    }

    note(
      t,
      st[peer].state === "Full"
        ? `The last update is acknowledged. The adjacency is Full on both sides.`
        : `${name(peer)} acknowledges the first update with a Link State Acknowledgment.`,
    );
  };

  // RT1's interface comes up and it starts sending Hellos.
  engine.at(LEAD_IN, (now) => send(0, "Hello", { seen: [] }, now));
  engine.run();

  return finish({
    id: "link",
    routers,
    lsaCount: 5,
    initialLsdb,
    packets,
    moves,
    lsdb,
    roles: [],
    beats,
    summary:
      "Two routers on a point-to-point link. A Hello from the first reaches the second, which moves its neighbor to Init. The second router's Hello lists the first, so the first passes through 2-Way to ExStart, and a Database Description from it takes the second to ExStart as well. The router with the higher router ID becomes master and the other slave, and both move to Exchange. Database Description packets list the LSAs each router holds. The router with the higher ID has everything, so it goes straight to Full. The other is missing three LSAs, so it goes to Loading, requests them in Link State Requests, receives them in Link State Updates and acknowledges them, and reaches Full when its request list is empty.",
  });
}

/* -------------------------------------------------------------------------
   Scene two: four routers on one broadcast segment (RFC 2328 9.4, 10.4).
   ------------------------------------------------------------------------- */

interface Election {
  dr: number;
  bdr: number;
}

/**
 * The calculation of section 9.4, for router `x`.
 *
 * `pool` is x and its neighbors at 2-Way or above. `declaredDr` and
 * `declaredBdr` say who is listing themselves in that role in their Hellos.
 * Step 4 repeats the calculation once when x's own role has changed, with
 * x's own declaration updated, which is what keeps one router from ending up
 * as both DR and BDR when it is the one calculating.
 */
function elect(
  x: number,
  pool: number[],
  priority: number[],
  ridOf: number[],
  declaredDr: boolean[],
  declaredBdr: boolean[],
  previous: Election,
): Election {
  const eligible = pool.filter((i) => priority[i] > 0);
  const best = (candidates: number[]): number =>
    candidates.reduce(
      (win, i) =>
        win < 0 || priority[i] > priority[win] || (priority[i] === priority[win] && ridOf[i] > ridOf[win])
          ? i
          : win,
      -1,
    );

  const calculate = (isDr: boolean[], isBdr: boolean[]): Election => {
    const notDr = eligible.filter((i) => !isDr[i]);
    const claimingBdr = notDr.filter((i) => isBdr[i]);
    const bdr = best(claimingBdr.length > 0 ? claimingBdr : notDr);
    const claimingDr = eligible.filter((i) => isDr[i]);
    // With no DR declared, the new BDR is promoted.
    const dr = claimingDr.length > 0 ? best(claimingDr) : bdr;
    return { dr, bdr };
  };

  let result = calculate(declaredDr, declaredBdr);
  const roleChanged =
    (result.dr === x) !== (previous.dr === x) || (result.bdr === x) !== (previous.bdr === x);
  if (roleChanged) {
    const isDr = declaredDr.slice();
    const isBdr = declaredBdr.slice();
    isDr[x] = result.dr === x;
    isBdr[x] = result.bdr === x;
    result = calculate(isDr, isBdr);
  }
  return result;
}

export function buildSegmentScene(): Scene {
  const routers: RouterInfo[] = [
    { name: "RT1", id: "1.1.1.1", priority: 2 },
    { name: "RT2", id: "2.2.2.2", priority: 1 },
    { name: "RT3", id: "3.3.3.3", priority: 1 },
    // Priority 0 can never be DR or BDR.
    { name: "RT4", id: "4.4.4.4", priority: 0 },
  ];
  const n = routers.length;
  const priority = routers.map((r) => r.priority);
  const ridOf = routers.map((r) => ridNumber(r.id));
  const name = (r: number) => routers[r].name;

  const engine = createEngine();
  const packets: Packet[] = [];
  const moves: Move[] = [];
  const roles: RoleEvent[] = [];
  const beats: Beat[] = [
    {
      t: 0,
      settle: LEAD_IN - 0.2,
      text: "Four routers share one Ethernet segment. Every interface starts down.",
    },
  ];
  const note = (t: number, text: string) => beats.push({ t, settle: t + SETTLE, text });

  const nbr: NeighborState[][] = Array.from({ length: n }, () => Array<NeighborState>(n).fill("Down"));
  const role: (Role | "Down")[] = Array(n).fill("Down");
  /** Each router's own view of the election result. */
  const view: Election[] = Array.from({ length: n }, () => ({ dr: -1, bdr: -1 }));
  /** heard[r][s]: what router r last heard in a Hello from s. */
  const heard: Election[][] = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => ({ dr: -1, bdr: -1 })),
  );
  /** When each router decided to become adjacent to each peer, if it has. */
  const decided: (number | null)[][] = Array.from({ length: n }, () => Array(n).fill(null));

  const move = (router: number, peer: number, to: NeighborState, t: number) => {
    nbr[router][peer] = to;
    moves.push({ t, router, peer, to });
  };
  const setRole = (router: number, next: Role, t: number) => {
    if (role[router] === next) return;
    role[router] = next;
    roles.push({ t, router, role: next });
  };

  /** A Hello is multicast: every other router on the segment receives it. */
  const sendHello = (from: number, t: number): number => {
    const payload: Payload = {
      seen: nbr[from].flatMap((s, i) => (i !== from && s !== "Down" ? [i] : [])),
      dr: view[from].dr,
      bdr: view[from].bdr,
    };
    const hops = routers.flatMap((_, to) =>
      to === from ? [] : [{ to, arrive: t + BUS_STUB + BUS_STUB + BUS_HOP * Math.abs(to - from) }],
    );
    packets.push({ kind: "Hello", from, sent: t, hops, payload });
    for (const hop of hops) engine.at(hop.arrive, (now) => receiveHello(hop.to, from, payload, now));
    return Math.max(...hops.map((h) => h.arrive));
  };

  /** Whether an adjacency with `peer` should form (section 10.4, broadcast). */
  const wantsAdjacency = (x: number, peer: number) =>
    role[x] === "DR" || role[x] === "BDR" || view[x].dr === peer || view[x].bdr === peer;

  /**
   * AdjOK?: reexamine one neighbor. Once both ends have decided to become
   * adjacent the pair runs the database exchange, compressed here.
   */
  const adjOk = (x: number, peer: number, t: number) => {
    if (nbr[x][peer] !== "2-Way" || !wantsAdjacency(x, peer)) return;
    move(x, peer, "ExStart", t);
    decided[x][peer] = t;
    const theirs = decided[peer][x];
    if (theirs === null) return;
    const start = Math.max(t, theirs);
    for (const [a, b] of [[x, peer], [peer, x]]) {
      engine.at(start + 1.0, (now) => move(a, b, "Exchange", now));
      engine.at(start + 2.1, (now) => move(a, b, "Full", now));
    }
  };

  const runElection = (x: number, t: number) => {
    const pool = [x, ...nbr[x].flatMap((s, i) => (i !== x && s !== "Down" && s !== "Init" ? [i] : []))];
    const declaredDr = heard[x].map((h, i) => (i === x ? role[x] === "DR" : h.dr === i));
    const declaredBdr = heard[x].map((h, i) => (i === x ? role[x] === "BDR" : h.bdr === i));
    const next = elect(x, pool, priority, ridOf, declaredDr, declaredBdr, view[x]);
    const changed = next.dr !== view[x].dr || next.bdr !== view[x].bdr;
    view[x] = next;
    setRole(x, next.dr === x ? "DR" : next.bdr === x ? "BDR" : "DROther", t);
    if (!changed) return;
    // A changed DR or BDR means every neighbor at 2-Way or above is looked at again.
    for (let peer = 0; peer < n; peer++) {
      if (peer !== x && nbr[x][peer] !== "Down" && nbr[x][peer] !== "Init") adjOk(x, peer, t);
    }
  };

  const receiveHello = (r: number, from: number, p: Payload, t: number) => {
    if (nbr[r][from] === "Down") move(r, from, "Init", t);
    if (p.seen.includes(r) && nbr[r][from] === "Init") {
      move(r, from, "2-Way", t);
      adjOk(r, from, t);
    }
    const wasDr = heard[r][from].dr === from;
    const wasBdr = heard[r][from].bdr === from;
    heard[r][from] = { dr: p.dr, bdr: p.bdr };
    const declaresDr = p.dr === from;
    const declaresBdr = p.bdr === from;
    // Outside Waiting, a neighbor changing its declaration is NeighborChange.
    if (role[r] !== "Waiting" && role[r] !== "Down" && (declaresDr !== wasDr || declaresBdr !== wasBdr)) {
      runElection(r, t);
    }
  };

  // Interfaces come up. Priority 0 skips Waiting: it can never be elected.
  engine.at(LEAD_IN - 0.2, (now) => {
    for (let r = 0; r < n; r++) setRole(r, priority[r] === 0 ? "DROther" : "Waiting", now);
  });

  // Two rounds of Hellos. The second lists whoever the sender heard in the
  // first, which is what takes every pair from Init to 2-Way.
  const helloRound = (starts: number[]) => {
    for (let from = 0; from < n; from++) engine.at(starts[from], (now) => sendHello(from, now));
  };
  helloRound([1.2, 1.6, 2.0, 2.4]);
  helloRound([4.2, 4.6, 5.0, 5.4]);

  // The wait ends on the routers that were waiting.
  const waitEnds = 7.6;
  engine.at(waitEnds, (now) => {
    for (const r of [0, 1, 2]) runElection(r, now);
  });
  note(
    waitEnds,
    "The wait ends and each waiting router runs the election. RT4 has priority 0 and is out. RT1 has the highest priority, so it is DR, and it and every neighbor start an adjacency.",
  );
  // The DR's Hello now declares the result, and the others recalculate.
  engine.at(waitEnds + 0.6, (now) => sendHello(0, now));
  engine.run();

  const arrivalsBefore = (t: number) =>
    Math.max(...packets.filter((p) => p.sent < t).flatMap((p) => p.hops.map((h) => h.arrive)));
  note(arrivalsBefore(3), "Every Hello so far lists no neighbors, so each router holds the other three at Init.");
  note(
    arrivalsBefore(6),
    "Each Hello now lists the routers its sender has heard. Every router finds itself in every Hello: all six pairs are at 2-Way.",
  );
  const bdrAt = roles.find((e) => e.role === "BDR")?.t ?? waitEnds;
  note(
    bdrAt,
    "RT1's Hello declares it DR and RT3 BDR. RT2 and RT3 both have priority 1, and the higher router ID wins, so RT3 becomes BDR and the others open adjacencies with it.",
  );

  const fullAt = Math.max(...moves.filter((m) => m.to === "Full").map((m) => m.t));
  note(
    fullAt,
    "Five adjacencies are Full. RT2 and RT4 are both DROther, so they stay at 2-Way with each other. That is the specified outcome, not a fault.",
  );

  return finish({
    id: "segment",
    routers,
    lsaCount: 0,
    initialLsdb: [],
    packets,
    moves,
    lsdb: [],
    roles,
    beats,
    summary:
      "Four routers on one Ethernet segment. Hellos reach every router and take all six pairs to 2-Way. Router 1.1.1.1 has the highest priority, 2, and is elected designated router. The other two eligible routers both have priority 1, so the higher router ID, 3.3.3.3, makes it the backup designated router. Router 4.4.4.4 has priority 0 and can never be elected. Each router becomes adjacent only to the DR and BDR, so five pairs reach Full and the two remaining routers stay at 2-Way with each other.",
  });
}

export function buildScenes(): Scene[] {
  return [buildLinkScene(), buildSegmentScene()];
}
