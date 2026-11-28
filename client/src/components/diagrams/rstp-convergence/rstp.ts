/**
 * A small Rapid Spanning Tree simulation, run once and replayed.
 *
 * Nothing about the ring is drawn from a script of roles. Each bridge keeps
 * the best BPDU it has heard on every port, picks a root, a root port and a
 * role for every other port by comparing priority vectors, and answers
 * proposals the way 802.1D-2004 clause 17 describes. The picture is then a
 * replay of the trace this produces, so the order of events on screen is the
 * order the rules give, including the ones that look untidy on a diagram,
 * such as an agreement that arrives too late to mean anything and is ignored.
 *
 * What is modeled: bridge ID order, root election, root path cost, the three
 * port roles, the three port states, proposal and agreement with a sync step,
 * a BPDU that replaces what a neighbor said earlier even when it is worse,
 * and a hello that refreshes what each port already knows.
 *
 * What is not: timers (forward delay, max age, hello are the fallback the
 * handshake exists to avoid), topology change flags and MAC table flushing,
 * edge ports, backup ports, and the MAC address half of a bridge ID. The ring
 * has no two bridges that the address would separate, so priority and the
 * switch number, standing in for it, decide everything.
 *
 * Times are scene seconds, chosen so a person can follow a packet across a
 * link. They are not durations of a real network and the figure never says
 * they are.
 */

export type Role = "root" | "designated" | "alternate" | "down";
export type PortState = "discarding" | "learning" | "forwarding";

export interface BridgeSpec {
  name: string;
  /** Bridge priority, a multiple of 4096. Lower wins, as in the post. */
  priority: number;
  /** When the switch powers on, in scene seconds. */
  bootAt: number;
}

export interface LinkSpec {
  a: number;
  b: number;
  /** Path cost of this link. Equal links keep the arithmetic readable. */
  cost: number;
}

export interface Topology {
  bridges: BridgeSpec[];
  links: LinkSpec[];
}

/** One BPDU crossing one link. */
export interface Packet {
  id: number;
  link: number;
  from: number;
  to: number;
  depart: number;
  arrive: number;
  /** The root bridge this BPDU says it knows, as a bridge index. */
  root: number;
  proposal: boolean;
  agreement: boolean;
}

export type TraceEvent =
  /** Full snapshot of a port at the moment its role or state changed. */
  | { t: number; kind: "port"; bridge: number; link: number; role: Role; state: PortState }
  /** The bridge now believes `root` is the root. Equal to itself means it thinks it is. */
  | { t: number; kind: "belief"; bridge: number; root: number }
  | { t: number; kind: "boot"; bridge: number }
  | { t: number; kind: "cut"; link: number };

export interface Trace {
  events: TraceEvent[];
  packets: Packet[];
  /** Scene second of the link failure. */
  cutAt: number;
  /** Link that fails, as an index into the topology's links. */
  cutLink: number;
  /** Scene second the last port settles, plus a short hold. */
  end: number;
  /**
   * Where the beats start, in scene seconds: election, convergence, the
   * failure, and the recovery. A beat ends where the next one starts.
   */
  beatStarts: number[];
}

/** Seconds a BPDU takes to cross a link on screen. */
const TRANSIT = 1.0;
/** Seconds between a proposal arriving and the sync finishing. */
const SYNC = 0.45;
/** Seconds a port spends learning once agreed, before it forwards. */
const LEARN = 0.35;

interface Vec {
  root: number;
  cost: number;
  sender: number;
  port: number;
}

interface Msg extends Vec {
  proposal: boolean;
  agreement: boolean;
}

interface Port {
  link: number;
  peer: number;
  up: boolean;
  role: Role;
  state: PortState;
  /**
   * What the neighbor last said, kept only while the neighbor's information
   * is better than ours. A designated port holds nothing: its own
   * information is the best on the segment, as in 802.1D's "Mine".
   */
  info: Vec | null;
  /** The last BPDU sent out of this port, to avoid repeating one still in flight. */
  sent: { vec: Vec; proposal: boolean; arrive: number } | null;
}

interface Bridge {
  index: number;
  booted: boolean;
  root: number;
  cost: number;
  rootPort: number;
  ports: Port[];
}

export const RING: Topology = {
  // SW1 is the designed root and SW2 the designed backup root, the usual
  // 4096 and 8192. SW3 and SW4 keep the 32768 default.
  bridges: [
    { name: "SW1", priority: 4096, bootAt: 0.7 },
    { name: "SW2", priority: 8192, bootAt: 0 },
    { name: "SW3", priority: 32768, bootAt: 0.4 },
    { name: "SW4", priority: 32768, bootAt: 0.2 },
  ],
  // Index order is the ring order: SW1-SW2, SW2-SW3, SW3-SW4, SW4-SW1.
  links: [
    { a: 0, b: 1, cost: 1 },
    { a: 1, b: 2, cost: 1 },
    { a: 2, b: 3, cost: 1 },
    { a: 3, b: 0, cost: 1 },
  ],
};

/** Which link the scene cuts: SW1-SW4, the root's link on the SW4 side. */
export const RING_CUT_LINK = 3;

export function simulate(topology: Topology, cutLink: number): Trace {
  const { bridges: specs, links } = topology;
  const idOf = (i: number) => specs[i].priority * 16 + i;

  /** Negative when a is the better vector. */
  const compare = (a: Vec, b: Vec): number =>
    idOf(a.root) - idOf(b.root) ||
    a.cost - b.cost ||
    idOf(a.sender) - idOf(b.sender) ||
    a.port - b.port;

  const bridges: Bridge[] = specs.map((_, index) => ({
    index,
    booted: false,
    root: index,
    cost: 0,
    rootPort: -1,
    ports: links.flatMap((l, link) =>
      l.a === index || l.b === index
        ? [
            {
              link,
              peer: l.a === index ? l.b : l.a,
              up: true,
              role: "designated" as Role,
              state: "discarding" as PortState,
              info: null,
              sent: null,
            },
          ]
        : [],
    ),
  }));

  const events: TraceEvent[] = [];
  const packets: Packet[] = [];

  // A plain ordered queue. Ties run in the order they were scheduled, so the
  // trace is the same on every run.
  const queue: { t: number; seq: number; run: () => void }[] = [];
  let seq = 0;
  let now = 0;
  const at = (t: number, run: () => void) => {
    queue.push({ t, seq: seq++, run });
  };
  const drain = () => {
    while (queue.length) {
      queue.sort((x, y) => x.t - y.t || x.seq - y.seq);
      const next = queue.shift()!;
      now = next.t;
      next.run();
    }
  };

  const emitPort = (b: Bridge, p: Port) =>
    events.push({ t: now, kind: "port", bridge: b.index, link: p.link, role: p.role, state: p.state });
  const emitBelief = (b: Bridge) =>
    events.push({ t: now, kind: "belief", bridge: b.index, root: b.root });
  const setState = (b: Bridge, p: Port, state: PortState) => {
    if (p.state === state) return;
    p.state = state;
    emitPort(b, p);
  };
  const portOf = (b: Bridge, link: number) => b.ports.find((p) => p.link === link)!;
  const ownVec = (b: Bridge, p: Port): Vec => ({ root: b.root, cost: b.cost, sender: b.index, port: p.link });

  const send = (b: Bridge, p: Port, proposal: boolean, agreement = false, copy?: Vec) => {
    if (!p.up) return;
    const v = copy ?? ownVec(b, p);
    const arrive = now + TRANSIT;
    if (!agreement) {
      const last = p.sent;
      // The same BPDU is already on its way; a second copy says nothing new.
      if (last && last.arrive > now && last.proposal === proposal && compare(last.vec, v) === 0) return;
      p.sent = { vec: v, proposal, arrive };
    }
    packets.push({
      id: packets.length,
      link: p.link,
      from: b.index,
      to: p.peer,
      depart: now,
      arrive,
      root: v.root,
      proposal,
      agreement,
    });
    const msg: Msg = { ...v, proposal, agreement };
    at(arrive, () => receive(bridges[p.peer], p.link, msg));
  };

  // Proposals open once the election has settled, and a bridge only proposes
  // downstream after its own root port is forwarding, which is the order the
  // post and Cisco describe. A real bridge proposes from the moment it powers
  // on, so the two beats overlap and some early agreements are wasted. They
  // are staged here so each packet on screen means something.
  let handshakeOpen = false;
  const canPropose = (b: Bridge) =>
    handshakeOpen && (b.rootPort < 0 || portOf(b, b.rootPort).state === "forwarding");

  /** A designated port that has not been told it may forward asks to. */
  const advertise = (b: Bridge, p: Port) => send(b, p, p.state === "discarding" && canPropose(b));

  /** Recompute the root, the root port and every role, then say what changed. */
  const recompute = (b: Bridge): { rootChanged: boolean } => {
    const before = { root: b.root, cost: b.cost };

    let best: Vec | null = null;
    let bestPort = -1;
    for (const p of b.ports) {
      if (!p.up || !p.info) continue;
      const cand: Vec = { ...p.info, cost: p.info.cost + links[p.link].cost };
      // The candidate has to beat the bridge's own claim to be the root path.
      if (idOf(cand.root) >= idOf(b.index)) continue;
      if (!best || compare(cand, best) < 0 || (compare(cand, best) === 0 && p.link < bestPort)) {
        best = cand;
        bestPort = p.link;
      }
    }
    b.root = best ? best.root : b.index;
    b.cost = best ? best.cost : 0;
    b.rootPort = bestPort;

    const sendBpdu: Port[] = [];
    for (const p of b.ports) {
      if (!p.up) continue;
      const old = p.role;
      let role: Role;
      if (p.link === b.rootPort) role = "root";
      else if (p.info && compare(p.info, ownVec(b, p)) < 0) role = "alternate";
      else role = "designated";
      if (role === "designated") p.info = null;
      if (role === old) continue;
      p.role = role;

      if (role === "root") {
        // Sync: before this port is trusted, every other designated port
        // that could carry traffic is blocked.
        for (const q of b.ports) {
          if (q !== p && q.up && q.role === "designated" && q.state !== "discarding") setState(b, q, "discarding");
        }
        emitPort(b, p);
      } else if (role === "alternate") {
        p.state = "discarding";
        emitPort(b, p);
      } else {
        // A port that used to be the root port must stop forwarding the
        // moment it stops being one.
        p.state = "discarding";
        emitPort(b, p);
        sendBpdu.push(p);
      }
    }

    const rootChanged = before.root !== b.root;
    if (rootChanged) emitBelief(b);
    const infoChanged = rootChanged || before.cost !== b.cost;
    for (const p of b.ports) {
      if (!p.up || p.role !== "designated") continue;
      if (infoChanged && !sendBpdu.includes(p)) sendBpdu.push(p);
    }
    for (const p of sendBpdu) advertise(b, p);
    return { rootChanged };
  };

  const receive = (b: Bridge, link: number, msg: Msg) => {
    const p = portOf(b, link);
    if (!b.booted || !p.up) return;

    if (msg.agreement) {
      // An agreement is a copy of a proposal, so it only counts if it still
      // describes what this port is offering. One that crossed a change in
      // the sender's own information is stale and is ignored.
      const own = ownVec(b, p);
      const same = compare(msg, own) === 0 && msg.sender === own.sender;
      if (p.role !== "designated" || !same || p.state === "forwarding") return;
      setState(b, p, "learning");
      at(now + LEARN, () => {
        if (p.up && p.role === "designated" && p.state === "learning") setState(b, p, "forwarding");
      });
      return;
    }

    p.info = { root: msg.root, cost: msg.cost, sender: msg.sender, port: msg.port };
    recompute(b);

    if (p.role === "designated") {
      // The neighbor is the one with the worse information. Tell it so,
      // keeping our own proposal on the message if we still need one.
      advertise(b, p);
      return;
    }
    if (!msg.proposal) return;
    // A proposal that landed on a root or alternate port: finish the sync,
    // open the root port if it was shut, and send the copy back as agreement.
    // The port left designated and discarding then proposes in its turn.
    const proposal: Vec = { root: msg.root, cost: msg.cost, sender: msg.sender, port: msg.port };
    at(now + SYNC, () => {
      if (!p.up || p.role === "designated") return;
      if (p.role === "root") {
        setState(b, p, "forwarding");
        for (const q of b.ports) if (q.up && q.role === "designated" && q.state === "discarding") advertise(b, q);
      }
      send(b, p, false, true, proposal);
    });
  };

  const boot = (b: Bridge) => {
    b.booted = true;
    events.push({ t: now, kind: "boot", bridge: b.index });
    emitBelief(b);
    for (const p of b.ports) {
      emitPort(b, p);
      advertise(b, p);
    }
  };

  const hello = (b: Bridge) => {
    for (const p of b.ports) if (p.up && p.role === "designated") send(b, p, false);
  };

  const cut = (link: number) => {
    events.push({ t: now, kind: "cut", link });
    for (const b of bridges) {
      const p = b.ports.find((q) => q.link === link);
      if (!p) continue;
      p.up = false;
      p.role = "down";
      p.state = "discarding";
      p.info = null;
      emitPort(b, p);
      recompute(b);
    }
  };

  // Phase 1: power on and elect. BPDUs carry claims and no proposals yet.
  specs.forEach((s, i) => at(s.bootAt, () => boot(bridges[i])));
  drain();
  const electedAt = now;

  // Phase 1b: the root's ports ask to forward and the handshake runs down the
  // tree. Ports that came out of the election holding an alternate role
  // answer a proposal like any other.
  handshakeOpen = true;
  at(electedAt + 0.5, () => {
    for (const b of bridges) {
      if (b.rootPort >= 0) continue;
      for (const p of b.ports) if (p.role === "designated") advertise(b, p);
    }
  });
  drain();

  // Phase 2: one round of hellos while nothing changes, so the blocked port
  // is seen to keep hearing from its neighbor. Bridges do not hello in step.
  const helloAt = now + 0.9;
  [0, 1, 3].forEach((i, k) => at(helloAt + k * 0.4, () => hello(bridges[i])));
  drain();

  // Phase 3: the failure, then convergence again.
  const cutAt = now + 1.0;
  at(cutAt, () => cut(cutLink));
  drain();

  const lastChange = events.reduce((m, e) => Math.max(m, e.t), 0);

  return {
    events,
    packets,
    cutAt,
    cutLink,
    end: lastChange + 2.4,
    // Each boundary is a moment with little or nothing in flight, so a step
    // that stops there shows a frame that can be read: the election done and
    // every port still shut, the ring converged and quiet, and SW3's
    // proposal leaving after the cut.
    beatStarts: [0, electedAt, cutAt - 0.5, cutAt + TRANSIT],
  };
}
