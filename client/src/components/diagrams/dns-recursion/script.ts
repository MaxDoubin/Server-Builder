/**
 * The story behind the DNS recursion figure, as a pure function of time.
 *
 * frameAt(t) says what is on screen at second t and nothing else: no pixels,
 * no React, no clock. That is what lets the figure be paused, stepped and
 * scrubbed without any state to keep in sync, and it is why the still frame
 * for reduced motion is just frameAt(END).
 *
 * What the story shows, and where it comes from:
 *
 *   - A recursive resolver with an empty cache walks down from a root server.
 *     Root and TLD servers cannot answer, so each returns a referral, NS
 *     records for the next zone down. The server that holds the zone returns
 *     the answer. RFC 1034 section 5.3.3, steps 2 to 4: find the best servers
 *     to ask, query them, and either cache the answer or cache the better
 *     delegation and start again at step 2.
 *   - A second lookup is answered from the cache (step 1) without a query.
 *   - A cached record may be used until its TTL runs out (RFC 1035 section
 *     3.2.1, RFC 2181 section 8: a maximum, not a mandatory time).
 *   - Only the A record expires. The NS records that the walk cached have much
 *     longer TTLs, so the next lookup starts at "the best servers" it already
 *     knows: the example.com servers. The root and the TLD are not asked again.
 *     Showing a full walk after expiry would be simpler and wrong.
 */

export type Lane = 0 | 1 | 2;

/** The four things that travel, named by where they run. */
export type Route = "ask" | "out" | "back" | "reply";

export interface ChipFrame {
  route: Route;
  /** Which server lane, for "out" and "back". "reply" always uses lane 2. */
  lane: Lane;
  /** Eased progress along the route, 0 to 1. */
  u: number;
  label: "?" | "NS" | "A";
  /** Fade at both ends so a chip never pops. */
  alpha: number;
}

export interface RowFrame {
  /** How much of the cache entry's text is visible. */
  shown: number;
  /** Fraction of the entry's TTL left. */
  bar: number;
  /** A soft highlight when the entry is written or read. */
  glow: number;
}

export interface Frame {
  beat: number;
  chip: ChipFrame | null;
  rows: [RowFrame, RowFrame, RowFrame];
  stubGlow: number;
  serverGlow: [number, number, number];
  /** The delegation link from one server to the next, lit while its NS record is in use. */
  edge: [number, number];
  /** The answer shown on the stub resolver. */
  address: number;
}

type Kind =
  | "ask"
  | "out"
  | "think"
  | "back"
  | "write"
  | "look"
  | "reply"
  | "idle"
  | "wait"
  | "expire"
  | "hold";

interface Seg {
  kind: Kind;
  lane: Lane;
  label: ChipFrame["label"];
  edge: 0 | 1 | null;
  t0: number;
  t1: number;
}

/** What a cache row holds, top to bottom: learned from root, TLD, authoritative. */
export const ROWS = [
  { name: "com", type: "NS" },
  { name: "example.com", type: "NS" },
  { name: "www.example.com", type: "A" },
] as const;

/**
 * The referral TTLs the root and .com servers hand out are two days
 * (172800 s); the A record uses the 300 s example from the post. The bars
 * show the fraction of each entry's own TTL left, so the ratio sets how fast
 * each one drains: the A record visibly, the delegations not at all.
 */
const DELEGATION_TTL_OVER_ANSWER_TTL = 172800 / 300;

/* ---- the timeline ------------------------------------------------------ */

const segs: Seg[] = [];
const beatEnds: number[] = [];
let clock = 0;

function add(
  kind: Kind,
  dur: number,
  opts: { lane?: Lane; label?: ChipFrame["label"]; edge?: 0 | 1 } = {},
): void {
  segs.push({
    kind,
    lane: opts.lane ?? 0,
    label: opts.label ?? "?",
    edge: opts.edge ?? null,
    t0: clock,
    t1: clock + dur,
  });
  clock += dur;
}

function endBeat(): void {
  beatEnds.push(clock);
}

// 1. First lookup, cold cache: ask the root.
add("ask", 0.9);
add("out", 1.1, { lane: 0 });
add("think", 0.6, { lane: 0 });
add("back", 1.0, { lane: 0, label: "NS" });
add("write", 0.6, { lane: 0, edge: 0 });
add("hold", 0.8, { edge: 0 });
endBeat();

// 2. The referral names the .com servers.
add("out", 1.1, { lane: 1, edge: 0 });
add("think", 0.6, { lane: 1 });
add("back", 1.0, { lane: 1, label: "NS" });
add("write", 0.6, { lane: 1, edge: 1 });
add("hold", 0.8, { edge: 1 });
endBeat();

// 3. The authoritative server answers, and the answer goes back to the stub.
add("out", 1.1, { lane: 2, edge: 1 });
add("think", 0.6, { lane: 2 });
add("back", 1.0, { lane: 2, label: "A" });
add("write", 0.7, { lane: 2 });
add("idle", 0.3);
add("reply", 1.4, { label: "A" });
add("hold", 1.0);
endBeat();

// 4. The same name again: answered from the cache, no query leaves.
add("ask", 0.9);
add("look", 0.7, { lane: 2 });
add("reply", 1.4, { label: "A" });
add("hold", 1.0);
endBeat();

// 5. Nothing is asked. Time passes, the A record's TTL runs out, it is dropped.
add("wait", 3.5);
add("expire", 0.9, { lane: 2 });
add("hold", 0.4);
endBeat();

// 6. The next lookup reads the cached NS for example.com and asks that server.
add("ask", 0.9);
add("look", 0.7, { lane: 1, edge: 1 });
add("out", 1.1, { lane: 2, edge: 1 });
add("think", 0.6, { lane: 2 });
add("back", 1.0, { lane: 2, label: "A" });
add("write", 0.7, { lane: 2 });
add("idle", 0.3);
add("reply", 1.4, { label: "A" });
add("hold", 1.2);
endBeat();

/** Seconds from the start to the settled end of each step. */
export const BEAT_ENDS: readonly number[] = beatEnds;
export const END: number = clock;

/** Words for each step, shown under the figure. */
export const CAPTIONS: readonly string[] = [
  "The stub resolver asks the recursive resolver for www.example.com. The cache is empty, so the resolver asks a root server. The root cannot answer, but it refers the resolver to the servers for com with NS records, and the resolver keeps them.",
  "The .com server does not hold the name either. It refers the resolver one level down, to the servers for example.com, and that NS record is cached too.",
  "The authoritative server for example.com holds the record and answers with an A record. The resolver caches it with its TTL and passes the address to the stub resolver.",
  "The second lookup of the same name never leaves the resolver. The answer is read from the cache, and the bar shows how much of the record's TTL is left.",
  "Nothing is asked while time passes. When the TTL reaches zero the A record is dropped. The NS records have far longer TTLs, so they stay.",
  "The next lookup needs a server again, but not the whole walk. The cached NS record for example.com already names the authoritative server, so the resolver asks it directly and caches the fresh answer.",
];

/* ---- lookups over the timeline ----------------------------------------- */

const MOVING: ReadonlySet<Kind> = new Set(["ask", "out", "back", "reply"]);

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (u: number): number => 1 - (1 - u) * (1 - u) * (1 - u);
const easeInOut = (u: number): number =>
  u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
/** Up over the first part, down over the last, flat between. */
const plateau = (u: number, edge: number): number => clamp01(Math.min(u / edge, (1 - u) / edge));

const ofKind = (kind: Kind, lane?: Lane): Seg[] =>
  segs.filter((s) => s.kind === kind && (lane === undefined || s.lane === lane));

const WRITES = [0, 1, 2].map((lane) => ofKind("write", lane as Lane));
const EXPIRES = [0, 1, 2].map((lane) => ofKind("expire", lane as Lane));
const LOOKS = [0, 1, 2].map((lane) => ofKind("look", lane as Lane));
const THINKS = [0, 1, 2].map((lane) => ofKind("think", lane as Lane));
const ASKS = ofKind("ask");
const REPLIES = ofKind("reply");

/**
 * The A record is written once before the wait and drains until the wait
 * ends, so the wait is what sets the drain rate: it is the stretch that ends
 * exactly when the bar reaches zero.
 */
const WAIT = ofKind("wait")[0];
const DRAIN_PER_SECOND = 1 / (WAIT.t1 - WRITES[2][0].t1);
const DRAIN = [
  DRAIN_PER_SECOND / DELEGATION_TTL_OVER_ANSWER_TTL,
  DRAIN_PER_SECOND / DELEGATION_TTL_OVER_ANSWER_TTL,
  DRAIN_PER_SECOND,
];

/** Runs of consecutive segments that light the same delegation link. */
const EDGE_WINDOWS: Array<Array<[number, number]>> = [[], []];
for (const seg of segs) {
  if (seg.edge === null) continue;
  const windows = EDGE_WINDOWS[seg.edge];
  const last = windows[windows.length - 1];
  if (last && Math.abs(last[1] - seg.t0) < 1e-9) last[1] = seg.t1;
  else windows.push([seg.t0, seg.t1]);
}

const latest = (list: Seg[], t: number, key: "t0" | "t1"): Seg | undefined => {
  let found: Seg | undefined;
  for (const s of list) if (s[key] <= t) found = s;
  return found;
};

function rowAt(lane: Lane, t: number): RowFrame {
  const look = LOOKS[lane].find((s) => t >= s.t0 && t <= s.t1);
  const lookGlow = look ? Math.sin(Math.PI * ((t - look.t0) / (look.t1 - look.t0))) : 0;

  const write = latest(WRITES[lane], t, "t0");
  if (!write) return { shown: 0, bar: 0, glow: lookGlow };

  const into = clamp01((t - write.t0) / (write.t1 - write.t0));
  let shown = clamp01(into * 2.5);
  const bar = t < write.t1 ? easeOut(into) : Math.max(0, 1 - DRAIN[lane] * (t - write.t1));
  const writeGlow = t < write.t1 ? 1 - into : 0;

  // An entry that has since expired fades out. Only the A record does.
  const expire = EXPIRES[lane].find((s) => s.t0 >= write.t1 && s.t0 <= t);
  if (expire) shown = 1 - easeOut(clamp01((t - expire.t0) / (expire.t1 - expire.t0)));

  return { shown, bar, glow: Math.max(lookGlow, writeGlow) };
}

function chipAt(t: number): ChipFrame | null {
  const seg = segs.find((s) => MOVING.has(s.kind) && t >= s.t0 && t < s.t1);
  if (!seg) return null;
  const raw = (t - seg.t0) / (seg.t1 - seg.t0);
  return {
    route: seg.kind as Route,
    lane: seg.kind === "reply" ? 2 : seg.lane,
    u: easeInOut(raw),
    label: seg.kind === "ask" || seg.kind === "out" ? "?" : seg.label,
    alpha: clamp01(Math.min(raw / 0.12, (1 - raw) / 0.12)),
  };
}

function addressAt(t: number): number {
  const reply = latest(REPLIES, t, "t1");
  if (!reply) return 0;
  const ask = latest(ASKS, t, "t0");
  // A new question clears the previous answer, so each lookup starts blank.
  if (ask && ask.t0 > reply.t1) return 1 - clamp01((t - ask.t0) / 0.4);
  return clamp01((t - reply.t1) / 0.4);
}

function stubGlowAt(t: number): number {
  const reply = latest(REPLIES, t, "t0");
  if (!reply) return 0;
  // Brightest as the answer lands, then settles.
  const span = (t - (reply.t1 - 0.3)) / 1.0;
  return span < 0 || span > 1 ? 0 : Math.sin(Math.PI * span);
}

/** The step a time falls in: the one in progress, or just completed at its end. */
export function beatOf(t: number): number {
  const i = beatEnds.findIndex((end) => end >= t);
  return i === -1 ? beatEnds.length - 1 : i;
}

export function frameAt(time: number): Frame {
  const t = Math.max(0, Math.min(END, time));
  return {
    beat: beatOf(t),
    chip: chipAt(t),
    rows: [rowAt(0, t), rowAt(1, t), rowAt(2, t)],
    stubGlow: stubGlowAt(t),
    serverGlow: [0, 1, 2].map((lane) => {
      const think = THINKS[lane].find((s) => t >= s.t0 && t <= s.t1);
      return think ? plateau((t - think.t0) / (think.t1 - think.t0), 0.3) : 0;
    }) as Frame["serverGlow"],
    edge: EDGE_WINDOWS.map((windows) =>
      windows.reduce(
        (best, [from, to]) => Math.max(best, clamp01(Math.min((t - from) / 0.35, (to - t) / 0.35))),
        0,
      ),
    ) as Frame["edge"],
    address: addressAt(t),
  };
}
