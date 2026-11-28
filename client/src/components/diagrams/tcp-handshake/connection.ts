/**
 * One TCP connection, from the first listen() to the last timer, as a script.
 *
 * The script is not hand-placed. Each host runs the transition table below,
 * which is RFC 9293 Figure 5 (section 3.3.2) reduced to the edges a normal
 * connection uses, and every state change and reply in the picture falls out
 * of feeding it events. A transition the table does not have throws, so the
 * diagram cannot show a state the RFC does not allow at that point.
 *
 * What the segments and timing are checked against:
 *
 *   - RFC 9293 Figure 6 (3.5): the three-way handshake.
 *   - RFC 9293 Figure 12 (3.6): the normal close, where Peer A closes first
 *     and passes through FIN-WAIT-1, FIN-WAIT-2 and TIME-WAIT while Peer B
 *     passes through CLOSE-WAIT and LAST-ACK.
 *   - RFC 9293 3.6.1: the side that closes actively lingers in TIME-WAIT for
 *     2 MSL. Peer B never enters it.
 *
 * What is simplified, on purpose:
 *
 *   - The FIN segments are drawn as FIN. On the wire they also carry the ACK
 *     flag (Figure 12 shows FIN,ACK), as does every segment after the SYN.
 *   - Sequence and acknowledgment numbers, windows and options are left out.
 *   - Times are in seconds of playback and in proportion to nothing real. The
 *     picture shows order, and which waits are long (TIME_WAIT) next to which
 *     are short, never a duration.
 */

export type Host = "client" | "server";

export type TcpState =
  | "CLOSED"
  | "LISTEN"
  | "SYN_SENT"
  | "SYN_RECEIVED"
  | "ESTABLISHED"
  | "FIN_WAIT_1"
  | "FIN_WAIT_2"
  | "CLOSE_WAIT"
  | "LAST_ACK"
  | "TIME_WAIT";

export type Segment = "SYN" | "SYN-ACK" | "ACK" | "DATA" | "FIN";

type TcpEvent =
  | "passive open"
  | "active open"
  | "close"
  | "timeout"
  | "rcv SYN"
  | "rcv SYN-ACK"
  | "rcv ACK"
  | "rcv FIN";

interface Rule {
  next: TcpState;
  send?: Segment;
}

/**
 * The states and edges of RFC 9293 Figure 5 that a clean open, a close
 * started by one side and the other side's reply walk through. Simultaneous
 * open and close (SYN_SENT receiving a SYN, CLOSING) are left out because the
 * script never produces them.
 */
const TRANSITIONS: Partial<Record<TcpState, Partial<Record<TcpEvent, Rule>>>> = {
  CLOSED: {
    "passive open": { next: "LISTEN" },
    "active open": { next: "SYN_SENT", send: "SYN" },
  },
  LISTEN: { "rcv SYN": { next: "SYN_RECEIVED", send: "SYN-ACK" } },
  SYN_SENT: { "rcv SYN-ACK": { next: "ESTABLISHED", send: "ACK" } },
  SYN_RECEIVED: {
    "rcv ACK": { next: "ESTABLISHED" },
    // Not an edge of Figure 5, which shows only state changes. It is the
    // retransmission timer of section 3.8.1: same state, SYN-ACK sent again.
    timeout: { next: "SYN_RECEIVED", send: "SYN-ACK" },
  },
  ESTABLISHED: {
    close: { next: "FIN_WAIT_1", send: "FIN" },
    "rcv FIN": { next: "CLOSE_WAIT", send: "ACK" },
  },
  FIN_WAIT_1: { "rcv ACK": { next: "FIN_WAIT_2" } },
  FIN_WAIT_2: { "rcv FIN": { next: "TIME_WAIT", send: "ACK" } },
  CLOSE_WAIT: { close: { next: "LAST_ACK", send: "FIN" } },
  LAST_ACK: { "rcv ACK": { next: "CLOSED" } },
  // The 2 MSL timer: the one edge that leaves TIME_WAIT.
  TIME_WAIT: { timeout: { next: "CLOSED" } },
};

export interface Flight {
  from: Host;
  segment: Segment;
  depart: number;
  arrive: number;
  /** Fraction of the way across at which the segment is lost. Absent when it arrives. */
  lostAt?: number;
}

export interface Change {
  host: Host;
  state: TcpState;
  at: number;
}

export interface LogLine {
  at: number;
  text: string;
}

export interface Script {
  flights: Flight[];
  /** Every state each host is in, in order. The first two are the starting CLOSED. */
  changes: Change[];
  /** The client's TIME_WAIT, from entering it to the 2 MSL timer firing. */
  timeWait: { from: number; to: number };
  /** Seconds of playback, including the moment the last state has settled. */
  duration: number;
  /**
   * The moments a Step button moves between: every state change, every
   * arrival and the loss. The player parks SETTLE seconds after each, so the
   * change it stopped for has finished fading in.
   */
  stops: number[];
  /** The same events in words, for a screen reader. Never drawn. */
  log: LogLine[];
}

/** How long a new state takes to fade in. Stops wait this long so they show it whole. */
export const SETTLE = 0.35;

/** The starting CLOSED states are placed before time zero so the first frame already shows them. */
const BEFORE_START = -1;

/** Seconds a segment spends on the wire. */
const HOP = 1.1;
/** The server's retransmission timer, when the SYN-ACK was lost. */
const RETRANSMIT_AFTER = 2.6;
/** The 2 MSL hold. Long next to a hop, which is the point. */
const TIME_WAIT_HOLD = 4.6;
/** Where along the wire a lost segment dies. */
const LOST_AT = 0.62;

const peer = (host: Host): Host => (host === "client" ? "server" : "client");
const who = (host: Host): string => (host === "client" ? "Client" : "Server");

export function buildScript(options: { dropSynAck: boolean }): Script {
  const flights: Flight[] = [];
  const changes: Change[] = [];
  const log: (LogLine & { rank: number })[] = [];
  const state: Record<Host, TcpState> = { client: "CLOSED", server: "CLOSED" };
  let synAckDropped = false;

  // rank orders events that share a moment: the application acts, the
  // segment arrives, the state changes, the reply leaves.
  const note = (at: number, rank: number, text: string) => log.push({ at, rank, text });

  changes.push({ host: "client", state: "CLOSED", at: BEFORE_START });
  changes.push({ host: "server", state: "CLOSED", at: BEFORE_START });
  note(BEFORE_START, 0, "Client and server both start in CLOSED, with no connection.");

  function react(host: Host, event: TcpEvent, at: number): void {
    const rule = TRANSITIONS[state[host]]?.[event];
    if (!rule) throw new Error(`${host} in ${state[host]} has no transition for "${event}"`);
    if (rule.next !== state[host]) {
      state[host] = rule.next;
      changes.push({ host, state: rule.next, at });
      note(at, 2, `${who(host)} enters ${rule.next}.`);
    }
    if (rule.send) send(host, rule.send, at);
  }

  function send(from: Host, segment: Segment, at: number): void {
    const to = peer(from);
    const flight: Flight = { from, segment, depart: at, arrive: at + HOP };
    flights.push(flight);
    note(at, 3, `${who(from)} sends ${segment}.`);

    if (options.dropSynAck && segment === "SYN-ACK" && !synAckDropped) {
      synAckDropped = true;
      flight.lostAt = LOST_AT;
      note(at + HOP * LOST_AT, 1, `The ${segment} is lost on its way to the ${to}.`);
      return;
    }

    note(flight.arrive, 1, `${who(to)} receives ${segment}.`);
    if (segment === "DATA") {
      if (state[from] !== "ESTABLISHED" || state[to] !== "ESTABLISHED") {
        throw new Error("data may only move while both ends are ESTABLISHED");
      }
      return;
    }
    react(to, `rcv ${segment}`, flight.arrive);
  }

  const arrivalOf = (segment: Segment, from: Host): number => {
    const flight = flights.find((f) => f.segment === segment && f.from === from && f.lostAt === undefined);
    if (!flight) throw new Error(`no delivered ${segment} from the ${from}`);
    return flight.arrive;
  };

  // Handshake (Figure 6). The server's application is listening first.
  note(1.0, 0, "The server application starts listening.");
  react("server", "passive open", 1.0);
  note(2.0, 0, "The client application connects.");
  react("client", "active open", 2.0);

  // With the SYN-ACK lost, nothing arrives until the server's timer fires and
  // it sends the same segment again. The client has no way to know it was lost.
  const lost = flights.find((f) => f.lostAt !== undefined);
  if (lost) {
    const retry = lost.depart + RETRANSMIT_AFTER;
    note(retry, 0, "The server retransmission timer fires.");
    react("server", "timeout", retry);
  }

  // A short exchange: a request and its response.
  const ready = arrivalOf("SYN-ACK", "server");
  send("client", "DATA", ready + 0.9);
  send("server", "DATA", arrivalOf("DATA", "client") + 0.5);

  // Normal close (Figure 12). The client closes first, so it ends in TIME_WAIT.
  const closeAt = arrivalOf("DATA", "server") + 0.9;
  note(closeAt, 0, "The client application closes the connection.");
  react("client", "close", closeAt);

  // The server sits in CLOSE_WAIT until its own application calls close().
  const serverCloses = arrivalOf("FIN", "client") + 1.4;
  note(serverCloses, 0, "The server application closes its end.");
  react("server", "close", serverCloses);

  const timeWaitFrom = arrivalOf("FIN", "server");
  const timeWaitTo = timeWaitFrom + TIME_WAIT_HOLD;
  note(timeWaitTo, 0, "The 2 MSL timer runs out.");
  react("client", "timeout", timeWaitTo);

  changes.sort((a, b) => a.at - b.at);
  const lastChange = changes[changes.length - 1].at;

  const events = new Set<number>();
  for (const c of changes) if (c.at >= 0) events.add(c.at);
  for (const f of flights) events.add(f.lostAt === undefined ? f.arrive : f.depart + (f.arrive - f.depart) * f.lostAt);

  return {
    flights,
    changes,
    timeWait: { from: timeWaitFrom, to: timeWaitTo },
    duration: lastChange + SETTLE,
    stops: [...events].sort((a, b) => a - b),
    log: log
      .sort((a, b) => a.at - b.at || a.rank - b.rank)
      .map(({ at, text }) => ({ at, text })),
  };
}

/**
 * What happened between the previous stop and this one, as one sentence run.
 * Read aloud when a reader steps, so the picture's change is not only visual.
 */
export function describeStop(script: Script, index: number): string {
  const until = script.stops[index];
  const since = index > 0 ? script.stops[index - 1] : -Infinity;
  return script.log
    .filter((line) => line.at > since && line.at <= until)
    .map((line) => line.text)
    .join(" ");
}
