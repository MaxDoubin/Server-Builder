/**
 * What the memory-pressure figure shows, as a function of time.
 *
 * Nothing in here draws. `sceneAt(variant, t)` returns the whole picture as
 * plain numbers in MiB (how long each bar segment is, how far each score bar
 * has grown, where the victim marker sits), and the SVG in Chart.tsx turns
 * those into pixels. Keeping the two apart is what makes the animation
 * deterministic: any frame is reproducible from a time, which is also how it
 * is tested and how the reduced-motion still is chosen.
 *
 * The sizes are a schematic. They are chosen so each step is visible, they
 * are not measurements, and no number is ever printed on the picture. What is
 * NOT free to choose is the rule that picks the victim, so that is not
 * reimplemented: badness() is the model the site's /oom page already uses,
 * which is the expression in mm/oom_kill.c, and the victim is whichever task
 * the walk below ends on.
 *
 * Two runs:
 *
 *   container  One cgroup with memory.max. Its tasks' anonymous memory grows.
 *              Usage is anon plus page cache, so once the cgroup is full the
 *              page cache is what gives way, then anonymous pages go to swap
 *              (which is counted apart from memory.max, in memory.swap.current),
 *              and when swap is exhausted too, reclaim cannot lower usage and
 *              the killer runs inside the cgroup.
 *   scoped     The same host with a second, unlimited cgroup beside it. The
 *              limited one fills and the killer runs, but it walks only the
 *              limited cgroup's tasks: the biggest process on the host, in the
 *              other cgroup, is never a candidate, and the host has free memory
 *              the whole time.
 */

import { adjWorth, badness } from "@/lib/oom/model";
import type { Process } from "@/lib/oom/types";

export type VariantId = "container" | "scoped";

/** One anonymous-memory owner inside the cgroup that runs out. */
interface TaskSpec {
  id: string;
  /** Memory the task owns, resident plus swapped, at the start and the end of the run. */
  from: number;
  to: number;
  /** MiB of it that is swapped out once swap is full. Sets how swap is shared out. */
  swapped: number;
  oomScoreAdj: number;
  /** Opacity of its segment, which is how a task is told from its neighbors. */
  tone: number;
}

/** A segment of a bar. Positions come from the order of the items. */
export interface Item {
  key: string;
  kind: "anon" | "cache" | "swap";
  /** Which box the item sits in (index into Bar.boxes). */
  box: number;
  mib: number;
  tone: number;
  /** 1 normally, lower while another task is being scored or the box is out of the walk. */
  weight: number;
  /** 0 to 1: how far the segment has taken the victim color. */
  victim: number;
}

/** A framed region of a bar: a cgroup's allowance, or the host's free memory. */
export interface Box {
  /** How much room it spans, in MiB. */
  mib: number;
  /** A hard memory.max edge, drawn heavier than a plain frame. */
  limit: boolean;
  /** No limit: frame it with a dashed line. */
  dashed: boolean;
  /** Unused host memory: frame only, nothing inside. */
  free: boolean;
  weight: number;
}

export interface Bar {
  id: "memory" | "swap";
  boxes: Box[];
  items: Item[];
}

/** One task's score as a stacked bar, in the same MiB scale as the memory above it. */
export interface Row {
  key: string;
  tone: number;
  rss: number;
  swap: number;
  /** What oom_score_adj is worth here, signed. Drawn as an outlined block. */
  adj: number;
  /** The task's badness: what the killer compares. */
  net: number;
  /** 0 to 1: how much of the row has been drawn. */
  reveal: number;
  weight: number;
  victim: number;
}

export interface Marker {
  /** Fractional row index, so it can travel between rows. */
  row: number;
  /** Where along the row it sits, in MiB. */
  mib: number;
  alpha: number;
  /** 0 while it is only the standing choice, 1 once it is the victim. */
  victim: number;
}

export interface Scene {
  variant: VariantId;
  /** Width that maps to the full chart width, in MiB. */
  spanMib: number;
  bars: Bar[];
  rows: Row[];
  /** Index of the memory bar box whose x the score rows start under. */
  rowsBox: number;
  marker: Marker | null;
}

export interface Timeline {
  /** Total length in seconds. */
  duration: number;
  /** A settled frame where the whole argument is on screen, for stills. */
  poster: number;
}

/* ---------------------------------------------------------------- helpers */

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const ramp = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));

/** Cubic in-out: slow away from rest, slow into rest, no velocity jump. */
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/**
 * Growth progress. Half linear, half smoothstep: it leaves rest and settles
 * gently but keeps moving at a steady pace between, so the three reclaim
 * steps read as one continuous squeeze rather than three separate tweens.
 */
function growth(u: number): number {
  const s = u * u * (3 - 2 * u);
  return 0.5 * u + 0.5 * s;
}

/** 0 to 1 to 0: up over [a,b], hold to c, down over [c,d]. */
function bump(t: number, a: number, b: number, c: number, d: number): number {
  return Math.min(ramp(t, a, b), 1 - ramp(t, c, d));
}

/**
 * A page table entry is eight bytes and maps four kilobytes, so tables cost
 * one five hundred and twelfth of what a task maps. It is a term in the score
 * and invisible at this scale, so it is computed rather than drawn.
 */
const pageTablesFor = (mappedMib: number) => mappedMib / 512;

/* -------------------------------------------------------------------- run */

interface Run {
  /** Seconds. */
  start: number;
  growEnd: number;
  firstRow: number;
  rowStep: number;
  rowDur: number;
  mark: number;
  collapse: number;
  collapseDur: number;
  end: number;
}

interface Walk {
  /** Row indices that become the standing choice, in order. */
  leaders: number[];
  victim: number;
}

/**
 * The walk in mm/oom_kill.c: tasks are evaluated in order, and one displaces
 * the standing choice unless its score is strictly lower. Equal scores
 * therefore go to the later task, which is the rule the posts spell out.
 */
function walk(scores: number[]): Walk {
  const leaders: number[] = [];
  let best = -Infinity;
  scores.forEach((score, i) => {
    if (score >= best) {
      best = score;
      leaders.push(i);
    }
  });
  return { leaders, victim: leaders[leaders.length - 1] };
}

const rowStart = (run: Run, i: number) => run.firstRow + i * run.rowStep;

/** Rows, markers and weights, shared by both runs. */
function scoring(run: Run, w: Walk, rows: Omit<Row, "reveal" | "weight" | "victim">[], t: number) {
  const scan = ramp(t, run.firstRow - 0.15, run.firstRow) * (1 - ramp(t, run.mark - 0.2, run.mark + 0.3));
  const marked = ease(ramp(t, run.mark, run.mark + 0.6));
  const collapsing = ease(ramp(t, run.collapse - 0.2, run.collapse + 0.5));

  // How strongly each task is the one being scored right now.
  const emphasis = rows.map((_, i) => {
    const s = rowStart(run, i);
    return bump(t, s - 0.1, s + 0.15, s + run.rowDur, s + run.rowDur + 0.25);
  });
  // While the walk runs, every task but the current one steps back.
  const weightOf = (i: number) => 1 - 0.58 * scan * (1 - emphasis[i]);

  const scored: Row[] = rows.map((row, i) => {
    const isVictim = i === w.victim;
    return {
      ...row,
      reveal: ease(ramp(t, rowStart(run, i), rowStart(run, i) + run.rowDur)),
      // Once the victim is chosen the other rows recede and the victim's stays.
      weight: isVictim ? 1 : 1 - 0.7 * collapsing,
      victim: isVictim ? marked : 0,
    };
  });

  // The marker rests on the standing choice and travels when a task displaces it.
  const done = (i: number) => rowStart(run, i) + run.rowDur;
  let marker: Marker | null = null;
  const reached = w.leaders.filter((i) => t >= done(i));
  if (reached.length > 0) {
    const cur = reached[reached.length - 1];
    const prev = reached.length > 1 ? reached[reached.length - 2] : cur;
    const move = prev === cur ? 1 : ease(ramp(t, done(cur), done(cur) + 0.5));
    marker = {
      row: prev + (cur - prev) * move,
      mib: rows[prev].net + (rows[cur].net - rows[prev].net) * move,
      alpha: prev === cur ? ramp(t, done(cur), done(cur) + 0.3) : 1,
      victim: marked,
    };
  }
  return { scored, weightOf, marked, marker };
}

/* ---------------------------------------------------------- run: container */

const MEM_MAX = 1024;
const SWAP_MAX = 512;
const CACHE_START = 380;
const CACHE_FLOOR = 64;

/**
 * In walk order, which is also bar order and row order.
 *
 * The values are chosen so the picture argues something. Resident memory
 * ranks api, worker, batch, sidecar, which is what `top` would show. The
 * score ranks worker, batch, sidecar, api: batch holds the most memory in
 * total but most of it is swapped, and the two oom_score_adj settings, +200 on
 * the worker and -200 on the api, move one task up and one down. The sums are
 * constrained: owned memory at the end is 1472, of which 512 is the swap that
 * is by then full and 960 is what fits beside the 64 MiB that cannot be
 * reclaimed.
 */
const CONTAINER_TASKS: TaskSpec[] = [
  { id: "api", from: 200, to: 370, swapped: 40, oomScoreAdj: -200, tone: 0.92 },
  { id: "batch", from: 60, to: 570, swapped: 330, oomScoreAdj: 0, tone: 0.62 },
  { id: "sidecar", from: 60, to: 122, swapped: 22, oomScoreAdj: 0, tone: 0.8 },
  { id: "worker", from: 150, to: 410, swapped: 120, oomScoreAdj: 200, tone: 0.48 },
];

/**
 * What the score is a proportion of. The kernel's constrained_alloc() sets
 * totalpages for a cgroup OOM to mem_cgroup_get_max(), which is memory.max
 * plus the swap the cgroup may use (min(memory.swap.max, total swap)) while
 * swappiness is nonzero, and it is nonzero for cgroup v2. So it is the limit
 * plus the swap here, not the limit alone.
 */
const CONTAINER_TOTAL = MEM_MAX + SWAP_MAX;

const CONTAINER_RUN: Run = {
  start: 0.5,
  growEnd: 6.0,
  firstRow: 6.9,
  rowStep: 0.8,
  rowDur: 0.7,
  mark: 10.3,
  collapse: 11.4,
  collapseDur: 1.2,
  end: 13.8,
};

function processFor(spec: TaskSpec, cgroup: string): Process {
  return {
    name: spec.id,
    pid: 0,
    rss: spec.to - spec.swapped,
    swap: spec.swapped,
    pageTables: pageTablesFor(spec.to),
    oomScoreAdj: spec.oomScoreAdj,
    cgroup,
  };
}

function containerScene(t: number): Scene {
  const run = CONTAINER_RUN;
  const p = growth(ramp(t, run.start, run.growEnd));

  const owned = CONTAINER_TASKS.map((task) => task.from + p * (task.to - task.from));
  const demand = owned.reduce((a, b) => a + b, 0);
  // Usage is anon plus page cache, and the cache is what gives first.
  const cache = Math.min(CACHE_START, Math.max(CACHE_FLOOR, MEM_MAX - demand));
  const resident = Math.min(demand, MEM_MAX - cache);
  // Only what does not fit in memory goes to swap, shared out by final share.
  const swapTotal = demand - resident;
  const swapOf = (i: number) => (swapTotal * CONTAINER_TASKS[i].swapped) / SWAP_MAX;

  // The scores are those of the end state, which is when the killer runs.
  const procs = CONTAINER_TASKS.map((task) => processFor(task, "/container"));
  const score = procs.map((proc) => badness(proc, CONTAINER_TOTAL) ?? -Infinity);
  const decided = walk(score);

  const rows = CONTAINER_TASKS.map((task, i) => ({
    key: task.id,
    tone: task.tone,
    rss: procs[i].rss,
    swap: procs[i].swap,
    adj: adjWorth(task.oomScoreAdj, CONTAINER_TOTAL),
    net: score[i],
  }));
  const s = scoring(run, decided, rows, t);

  const gone = 1 - ease(ramp(t, run.collapse, run.collapse + run.collapseDur));
  const scale = (i: number) => (i === decided.victim ? gone : 1);

  const memory: Bar = {
    id: "memory",
    boxes: [{ mib: MEM_MAX, limit: true, dashed: false, free: false, weight: 1 }],
    items: [
      ...CONTAINER_TASKS.map<Item>((task, i) => ({
        key: task.id,
        kind: "anon",
        box: 0,
        mib: (owned[i] - swapOf(i)) * scale(i),
        tone: task.tone,
        weight: s.weightOf(i),
        victim: i === decided.victim ? s.marked : 0,
      })),
      { key: "cache", kind: "cache", box: 0, mib: cache, tone: 1, weight: 1, victim: 0 },
    ],
  };
  const swap: Bar = {
    id: "swap",
    boxes: [{ mib: SWAP_MAX, limit: false, dashed: false, free: false, weight: 1 }],
    items: CONTAINER_TASKS.map<Item>((task, i) => ({
      key: task.id,
      kind: "swap",
      box: 0,
      mib: swapOf(i) * scale(i),
      tone: task.tone,
      weight: s.weightOf(i),
      victim: i === decided.victim ? s.marked : 0,
    })),
  };

  return { variant: "container", spanMib: MEM_MAX, bars: [memory, swap], rows: s.scored, rowsBox: 0, marker: s.marker };
}

/* ------------------------------------------------------------ run: scoped */

const LIMITED_MAX = 512;
const LIMITED_CACHE_START = 180;
const LIMITED_CACHE_FLOOR = 32;
/** Memory the neighbor cgroup holds. Not growing: it is not the one in trouble. */
const NEIGHBOR = [
  { key: "big", mib: 640, tone: 0.92 },
  { key: "small", mib: 120, tone: 0.55 },
] as const;
const NEIGHBOR_CACHE = 60;
const NEIGHBOR_MIB = NEIGHBOR.reduce((n, item) => n + item.mib, NEIGHBOR_CACHE);
const HOST_RAM = 1536;
const HOST_FREE = HOST_RAM - LIMITED_MAX - NEIGHBOR_MIB;

/**
 * No swap in this cgroup (memory.swap.max of 0), so memory.max is a real
 * ceiling and the kill follows as soon as the page cache is down to what
 * cannot be reclaimed. The neighbor's `big` task is larger than every task
 * here, which is the point.
 */
const SCOPED_TASKS: TaskSpec[] = [
  { id: "a", from: 90, to: 150, swapped: 0, oomScoreAdj: 0, tone: 0.62 },
  { id: "b", from: 40, to: 70, swapped: 0, oomScoreAdj: 0, tone: 0.8 },
  { id: "c", from: 120, to: 260, swapped: 0, oomScoreAdj: 0, tone: 0.92 },
];

const SCOPED_RUN: Run = {
  start: 0.4,
  growEnd: 3.4,
  firstRow: 4.2,
  rowStep: 0.8,
  rowDur: 0.7,
  mark: 6.8,
  collapse: 7.9,
  collapseDur: 1.2,
  end: 10.3,
};

function scopedScene(t: number): Scene {
  const run = SCOPED_RUN;
  const p = growth(ramp(t, run.start, run.growEnd));

  const owned = SCOPED_TASKS.map((task) => task.from + p * (task.to - task.from));
  const demand = owned.reduce((a, b) => a + b, 0);
  const cache = Math.min(LIMITED_CACHE_START, Math.max(LIMITED_CACHE_FLOOR, LIMITED_MAX - demand));

  // Only the limited cgroup's tasks are candidates, and swap adds nothing to its total.
  const procs = SCOPED_TASKS.map((task) => processFor(task, "/limited"));
  const score = procs.map((proc) => badness(proc, LIMITED_MAX) ?? -Infinity);
  const decided = walk(score);

  const rows = SCOPED_TASKS.map((task, i) => ({
    key: task.id,
    tone: task.tone,
    rss: procs[i].rss,
    swap: 0,
    adj: adjWorth(task.oomScoreAdj, LIMITED_MAX),
    net: score[i],
  }));
  const s = scoring(run, decided, rows, t);

  const gone = 1 - ease(ramp(t, run.collapse, run.collapse + run.collapseDur));
  // The neighbor is outside the walk, so it steps back once the walk begins.
  const outside = 1 - 0.5 * ramp(t, run.firstRow - 0.15, run.firstRow + 0.3);

  const host: Bar = {
    id: "memory",
    boxes: [
      { mib: LIMITED_MAX, limit: true, dashed: false, free: false, weight: 1 },
      { mib: NEIGHBOR_MIB, limit: false, dashed: true, free: false, weight: outside },
      { mib: HOST_FREE, limit: false, dashed: false, free: true, weight: 1 },
    ],
    items: [
      ...SCOPED_TASKS.map<Item>((task, i) => ({
        key: task.id,
        kind: "anon",
        box: 0,
        mib: owned[i] * (i === decided.victim ? gone : 1),
        tone: task.tone,
        weight: s.weightOf(i),
        victim: i === decided.victim ? s.marked : 0,
      })),
      { key: "cache", kind: "cache", box: 0, mib: cache, tone: 1, weight: 1, victim: 0 },
      ...NEIGHBOR.map<Item>((item) => ({
        key: item.key,
        kind: "anon",
        box: 1,
        mib: item.mib,
        tone: item.tone,
        weight: 1,
        victim: 0,
      })),
      { key: "neighbor-cache", kind: "cache", box: 1, mib: NEIGHBOR_CACHE, tone: 1, weight: 1, victim: 0 },
    ],
  };

  return { variant: "scoped", spanMib: HOST_RAM, bars: [host], rows: s.scored, rowsBox: 0, marker: s.marker };
}

/* ----------------------------------------------------------------- public */

export function timelineOf(variant: VariantId): Timeline {
  const run = variant === "container" ? CONTAINER_RUN : SCOPED_RUN;
  return { duration: run.end, poster: run.mark + 0.8 };
}

export function sceneAt(variant: VariantId, t: number): Scene {
  return variant === "container" ? containerScene(t) : scopedScene(t);
}

/** The variants in the order the control offers them. */
export const VARIANTS: { id: VariantId; label: string }[] = [
  { id: "container", label: "One cgroup" },
  { id: "scoped", label: "Two cgroups" },
];
