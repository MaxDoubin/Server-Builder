/**
 * The geometry behind the CIDR overlap checker's address line.
 *
 * Nothing here decides what overlaps. That is analyze() in
 * cidr-overlap-checker, and this file only reads its answer: the nesting of
 * the drawn blocks comes from the pairs analyze() reports, so the picture
 * and the checker cannot disagree. What this adds is the part a picture
 * needs and a table does not: where each block sits on an axis, and which
 * axis.
 *
 * Two axes, and the control says which one is in use.
 *
 *   linear  Position and width are proportional to addresses. This is the
 *           honest axis, and on its own it is useless for a plan that mixes
 *           a /8 with a /32: the /32 is a sixteen-millionth of the width.
 *           So it zooms to one block, and a block narrower than a few
 *           pixels is drawn as a hairline and reported as one.
 *   even    The edges of the blocks, the first address of each and the one
 *           after its last, are spaced equally. Order and nesting survive,
 *           widths do not mean size. It is the readable view of structure,
 *           and it is never the default of anything that claims to be to
 *           scale: the axis is drawn broken and the caption says so.
 *
 * A third axis, logarithmic, was left out on purpose. Position on an address
 * line is an offset from a start, and the log of an offset depends on which
 * start you pick, so it would draw a distortion nobody could undo.
 *
 * Addresses are BigInt, so a 128-bit block keeps every bit. A position is the
 * only thing converted to a Number, and only after dividing by the span, so
 * the conversion cannot lose a bit that mattered to the picture.
 *
 * CIDR blocks never partially overlap (RFC 4632 section 3.1: a prefix is an
 * aligned power of two), so there is no straddling case to draw. Every pair is
 * disjoint, identical or nested, and nesting is what wraps one bar in another.
 */

import { analyze, blockText, type Block } from "./cidr-overlap-checker";
import { familyBits, formatIp, type Family } from "./ip-address-classifier";

/** Bars drawn per address family. Past this the line is a smear, so the list is cut and the cut is reported. */
export const MAX_DRAWN = 48;

/** Every pair of at most MAX_DRAWN blocks fits, so the nesting is read from the whole set, never a prefix of it. */
const ALL_PAIRS = (MAX_DRAWN * (MAX_DRAWN - 1)) / 2 + 1;

export type ScaleMode = "even" | "linear";

export interface Bar {
  block: Block;
  /** Stable across edits that leave the block alone, so a bar slides rather than being redrawn. */
  key: string;
  /** Which entry on its line, so an edited entry is recognized as the same bar. */
  slot: string;
  /** Index into the bar list of the smallest block holding this one, or -1. */
  parent: number;
  /** Blocks around this one. 0 is outermost. */
  depth: number;
  /** Rows of nesting in the bar and what it holds, counting itself. 1 for a bar that holds nothing. */
  levels: number;
}

export interface Nesting {
  family: Family;
  /** In address order, so a holder always comes before what it holds. */
  bars: Bar[];
  /** Blocks of this family that were read but not drawn. */
  omitted: number;
  /** Blocks of this family that were read. */
  total: number;
}

/** The key that names a block regardless of where it was typed. Repeats are told apart by `occurrence`. */
function keyOf(block: Block, occurrence: number): string {
  return `${block.family}:${block.network}:${block.prefix}#${occurrence}`;
}

/** The first `MAX_DRAWN` blocks of one family in address order, and how the drawn ones nest. */
export function nestBlocks(blocks: Block[], family: Family): Nesting {
  const mine = blocks.filter((b) => b.family === family);
  const ordered = [...mine].sort((a, b) => {
    if (a.network !== b.network) return a.network < b.network ? -1 : 1;
    if (a.prefix !== b.prefix) return a.prefix - b.prefix;
    return a.index - b.index;
  });
  const drawn = ordered.slice(0, MAX_DRAWN);

  // The shared checker, run on exactly what is drawn. Its pairs are the only
  // source of containment below.
  const { overlaps } = analyze(drawn, ALL_PAIRS);
  const holders = new Map<Block, Block[]>();
  for (const pair of overlaps) {
    const list = holders.get(pair.inner);
    if (list) list.push(pair.outer);
    else holders.set(pair.inner, [pair.outer]);
  }

  const seen = new Map<string, number>();
  const lineSeen = new Map<number, number>();
  const position = new Map<Block, number>();
  const bars: Bar[] = drawn.map((block, i) => {
    const base = keyOf(block, 0);
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    const onLine = lineSeen.get(block.line) ?? 0;
    lineSeen.set(block.line, onLine + 1);
    position.set(block, i);

    // The nearest holder is the one with the longest prefix, and among
    // identical blocks the latest of them, which is the one just before this.
    const outer = (holders.get(block) ?? []).reduce<Block | null>(
      (best, h) => (best === null || h.prefix > best.prefix || (h.prefix === best.prefix && h.index > best.index) ? h : best),
      null,
    );
    return {
      block,
      key: keyOf(block, occurrence),
      slot: `${block.line}.${onLine}`,
      parent: outer === null ? -1 : (position.get(outer) ?? -1),
      depth: holders.get(block)?.length ?? 0,
      levels: 1,
    };
  });

  // A holder precedes what it holds, so one backward pass settles every height.
  for (let i = bars.length - 1; i >= 0; i -= 1) {
    const parent = bars[i].parent;
    if (parent >= 0) bars[parent].levels = Math.max(bars[parent].levels, bars[i].levels + 1);
  }

  return { family, bars, omitted: mine.length - drawn.length, total: mine.length };
}

/* ---------------------------------------------------------------- axis */

export interface Axis {
  family: Family;
  mode: ScaleMode;
  /** Linear: first address of the view. Unused for an even axis. */
  lo: bigint;
  /** Linear: the address one past the view. Unused for an even axis. */
  hi: bigint;
  /** Even: every distinct edge, ascending. Empty for a linear axis. */
  edges: bigint[];
}

/** Room left on each side of a linear view, as a share of it, so an edge block is not flush with the frame. */
const MARGIN_PERCENT = 3n;

/**
 * Builds the axis for one family. `zoom` names a block (by Bar.key without its
 * occurrence suffix, see zoomKey) that a linear axis fits to; null fits every
 * drawn bar. A zoom that is not among the bars is ignored, so an edit that
 * removes the block falls back to the whole line instead of an empty one.
 */
export function buildAxis(nesting: Nesting, mode: ScaleMode, zoom: string | null): Axis {
  const { bars, family } = nesting;
  if (mode === "even") {
    const set = new Set<bigint>();
    for (const bar of bars) {
      set.add(bar.block.network);
      set.add(bar.block.last + 1n);
    }
    const edges = [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { family, mode, lo: 0n, hi: 0n, edges };
  }

  const target = zoom === null ? null : bars.find((b) => zoomKey(b) === zoom);
  const from = target ? [target] : bars;
  let lo = from[0]?.block.network ?? 0n;
  let hi = (from[0]?.block.last ?? 0n) + 1n;
  for (const bar of from) {
    if (bar.block.network < lo) lo = bar.block.network;
    if (bar.block.last + 1n > hi) hi = bar.block.last + 1n;
  }
  const pad = ((hi - lo) * MARGIN_PERCENT) / 100n || 1n;
  return { family, mode, lo: lo - pad, hi: hi + pad, edges: [] };
}

/** Identifies a block for the zoom control. Repeats of one block share it, since they share a position. */
export function zoomKey(bar: Pick<Bar, "key">): string {
  return bar.key.replace(/#\d+$/, "");
}

const FRACTION_SCALE = 1n << 52n;

/**
 * Where an address falls along the axis, 0 at the first edge and 1 at the
 * last. Outside the view it is below 0 or above 1, which is how a bar that
 * runs past the edge of a zoom knows to.
 */
export function fraction(axis: Axis, value: bigint): number {
  if (axis.mode === "linear") {
    return Number(((value - axis.lo) * FRACTION_SCALE) / (axis.hi - axis.lo)) / Number(FRACTION_SCALE);
  }
  // An even axis only ever asks about an edge it was built from.
  return indexOfEdge(axis.edges, value) / Math.max(1, axis.edges.length - 1);
}

function indexOfEdge(edges: bigint[], value: bigint): number {
  let lo = 0;
  let hi = edges.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (edges[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Number of bits in a positive BigInt. */
function bitLength(value: bigint): number {
  return value.toString(2).length;
}

export interface Tick {
  key: string;
  /** Position along the axis, 0 to 1 inside the view. */
  at: number;
  /** The address text, or null for an edge that has no address (one past the top of the space). */
  label: string | null;
}

/**
 * Tick marks. A linear axis gets a few at aligned powers of two, so every
 * label is an address a block could start on. An even axis gets one at every
 * edge, since the edges are the only thing it knows. `want` is a target count
 * for the linear case, from the width available.
 */
export function buildTicks(axis: Axis, want: number): Tick[] {
  const top = 1n << BigInt(familyBits(axis.family));
  const label = (value: bigint) => (value >= 0n && value < top ? formatIp(axis.family, value) : null);

  if (axis.mode === "even") {
    return axis.edges.map((edge) => ({ key: edge.toString(), at: fraction(axis, edge), label: label(edge) }));
  }

  const span = axis.hi - axis.lo;
  const raw = span / BigInt(Math.max(1, want));
  const step = 1n << BigInt(Math.max(0, bitLength(raw) - 1));
  const ticks: Tick[] = [];
  for (let at = ((axis.lo + step - 1n) / step) * step; at < axis.hi && ticks.length < 64; at += step) {
    if (at < 0n) continue;
    ticks.push({ key: at.toString(), at: fraction(axis, at), label: label(at) });
  }
  return ticks;
}

/* -------------------------------------------------------------- reading */

/** One sentence per outermost block, for a reader who cannot see the bars. */
export function describeNesting(nesting: Nesting, limit = 6): string {
  const { bars } = nesting;
  if (bars.length === 0) return "";
  const children = new Map<number, number[]>();
  bars.forEach((bar, i) => {
    if (bar.parent >= 0) children.set(bar.parent, [...(children.get(bar.parent) ?? []), i]);
  });
  const roots = bars.map((bar, i) => ({ bar, i })).filter(({ bar }) => bar.parent < 0);
  const name = (i: number) => blockText(bars[i].block);
  const sentence = ({ i }: { i: number }) => {
    const inside = children.get(i) ?? [];
    if (inside.length === 0) return `${name(i)} stands alone.`;
    const shown = inside.slice(0, 4).map(name).join(", ");
    const more = inside.length > 4 ? ` and ${inside.length - 4} more` : "";
    return `${name(i)} directly holds ${shown}${more}.`;
  };
  const head = roots.slice(0, limit).map(sentence).join(" ");
  return roots.length > limit ? `${head} ${roots.length - limit} more outermost blocks follow.` : head;
}
