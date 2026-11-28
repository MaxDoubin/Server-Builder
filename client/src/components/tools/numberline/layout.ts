/**
 * Turns one family's nesting and axis into pixels.
 *
 * Every bar rests on a ground line just above the axis. A bar that holds
 * others is taller, and each bar inside it is inset from the top, where the
 * holder keeps its label, and from the bottom, so the holder visibly wraps
 * what it holds. Disjoint blocks stand side by side because their spans do
 * not meet, and nothing needs to be told that.
 *
 * The overlapping span of a nested pair is always the inner block's whole
 * extent (CIDR blocks never straddle), so the span is simply the inner bar,
 * and it takes the warm color. The band under the axis repeats those spans
 * where the axis can measure them.
 */

import { blockText } from "@/lib/toolkit/cidr-overlap-checker";
import { buildTicks, fraction, type Axis, type Nesting } from "@/lib/toolkit/cidr-numberline";
import { BAR, FRAME, SPAN, TICK, type Item, type Props } from "./motion";

/** Value arrays in the order motion.ts indexes them, built by name so a reorder there cannot silently scramble them here. */
function barTarget(v: { x: number; w: number; y: number; h: number; label: number; shift: number }): number[] {
  const out: number[] = [];
  out[BAR.x] = v.x;
  out[BAR.w] = v.w;
  out[BAR.y] = v.y;
  out[BAR.h] = v.h;
  out[BAR.alpha] = 1;
  out[BAR.label] = v.label;
  out[BAR.shift] = v.shift;
  return out;
}
function tickTarget(x: number, label: number): number[] {
  const out: number[] = [];
  out[TICK.x] = x;
  out[TICK.alpha] = 1;
  out[TICK.label] = label;
  return out;
}
function spanTarget(x: number, w: number): number[] {
  const out: number[] = [];
  out[SPAN.x] = x;
  out[SPAN.w] = w;
  out[SPAN.alpha] = 1;
  return out;
}
function frameTarget(height: number, axis: number): number[] {
  const out: number[] = [];
  out[FRAME.height] = height;
  out[FRAME.axis] = axis;
  return out;
}

export const PAD_X = 14;
const LEAF = 26;
const STEP_MAX = 24;
/** Share of a holder's extra height that sits above what it holds, where its label goes. */
const TOP_SHARE = 0.68;
const MAX_PLOT = 156;
const V_MARGIN = 8;
const AXIS_GAP = 10;
const LABEL_ROOM = 26;
/** A bar narrower than this is drawn this wide, and counted, so it can be seen at all. */
export const MIN_BAR = 3;
/** Width of one character at the label size, for deciding what fits. The face is monospaced. */
const CHAR = 6.2;
/** The bar's own text starts this far in, and needs the same clear space after it. */
export const LABEL_INSET = 7;
/** How far past the frame a bar that runs on is allowed to be drawn. It is clipped there. */
const OVERRUN = 60;

export interface LineStats {
  /** Bars inside the view that are narrower than MIN_BAR and drawn at MIN_BAR. */
  hairlines: number;
  /** Bars wholly outside a zoomed view. */
  outside: number;
  /** Bars inside the view whose label does not fit. */
  unlabeled: number;
  /** Addresses the axis spans, margins included, for a linear axis. Null for an even one, which has no such number. */
  spans: bigint | null;
}

export interface Line {
  width: number;
  items: Item[];
  stats: LineStats;
}

const props = (partial: Partial<Props> & Pick<Props, "kind">): Props => ({
  depth: 0,
  text: "",
  anchor: "middle",
  labelInStrip: false,
  ...partial,
});

export function layoutLine(nesting: Nesting, axis: Axis, width: number): Line {
  const plotW = Math.max(60, width - PAD_X * 2);
  const px = (f: number) => PAD_X + f * plotW;
  const items: Item[] = [];
  const stats: LineStats = {
    hairlines: 0,
    outside: 0,
    unlabeled: 0,
    spans: axis.mode === "linear" ? axis.hi - axis.lo : null,
  };

  const maxLevels = nesting.bars.reduce((m, b) => Math.max(m, b.levels), 1);
  const step = maxLevels > 1 ? Math.min(STEP_MAX, (MAX_PLOT - LEAF) / (maxLevels - 1)) : 0;
  const plotH = LEAF + step * (maxLevels - 1) + V_MARGIN * 2;
  const ground = plotH - V_MARGIN;
  const axisY = plotH + AXIS_GAP;
  const bottoms: number[] = [];
  const bottomInset = step * (1 - TOP_SHARE);

  // Spans of bars that sit inside another, in pixels, for the band on the axis.
  const inner: { key: string; x0: number; x1: number }[] = [];

  nesting.bars.forEach((bar, i) => {
    const bottom = bar.parent < 0 ? ground : bottoms[bar.parent] - bottomInset;
    bottoms[i] = bottom;
    const h = LEAF + step * (bar.levels - 1);

    const f0 = fraction(axis, bar.block.network);
    const f1 = fraction(axis, bar.block.last + 1n);
    if (f1 <= 0 || f0 >= 1) {
      stats.outside += 1;
      return;
    }
    let x0 = Math.max(-OVERRUN, px(f0));
    let x1 = Math.min(width + OVERRUN, px(f1));
    let w = x1 - x0;
    if (w < MIN_BAR) {
      const mid = (x0 + x1) / 2;
      x0 = mid - MIN_BAR / 2;
      w = MIN_BAR;
      stats.hairlines += 1;
    }

    const text = blockText(bar.block);
    // A holder's label sits in the strip above what it holds. When the rows
    // are squeezed that strip is too thin to read, and the label goes.
    const strip = step * TOP_SHARE;
    const holds = bar.levels > 1;
    const room = holds ? strip >= 13 : true;
    const fits = w >= text.length * CHAR + LABEL_INSET * 2 && room;
    if (!fits) stats.unlabeled += 1;

    items.push({
      key: `b:${bar.key}`,
      slot: bar.slot,
      target: barTarget({ x: x0, w, y: bottom - h, h, label: fits ? 1 : 0, shift: bar.depth > 0 ? 1 : 0 }),
      props: props({ kind: "bar", depth: bar.depth, text, labelInStrip: holds }),
    });
    if (bar.depth > 0) inner.push({ key: bar.key, x0, x1: x0 + w });
  });

  // Merge the inner spans so touching neighbors read as one band.
  inner.sort((a, b) => a.x0 - b.x0);
  const merged: { key: string; x0: number; x1: number }[] = [];
  for (const span of inner) {
    const last = merged[merged.length - 1];
    if (last && span.x0 <= last.x1 + 0.5) last.x1 = Math.max(last.x1, span.x1);
    else merged.push({ ...span });
  }
  for (const span of merged) {
    const x0 = Math.max(PAD_X, span.x0);
    const x1 = Math.min(PAD_X + plotW, span.x1);
    if (x1 <= x0) continue;
    items.push({
      key: `s:${span.key}`,
      slot: null,
      target: spanTarget(x0, x1 - x0),
      props: props({ kind: "span" }),
    });
  }

  // Tick marks. Labels go on greedily from the left wherever they do not
  // collide, since an even axis has a tick at every edge and no room for all.
  const ticks = buildTicks(axis, Math.max(2, Math.min(7, Math.floor(plotW / 120))));
  let clearUntil = -Infinity;
  for (const tick of ticks) {
    const x = px(tick.at);
    if (x < PAD_X - 0.5 || x > PAD_X + plotW + 0.5) continue;
    let label = 0;
    let anchor: Props["anchor"] = "middle";
    if (tick.label !== null) {
      const half = (tick.label.length * CHAR) / 2;
      const left = x - half;
      const right = x + half;
      anchor = left < 0 ? "start" : right > width ? "end" : "middle";
      const from = anchor === "start" ? x : anchor === "end" ? x - half * 2 : left;
      if (from >= clearUntil + 10) {
        label = 1;
        clearUntil = from + half * 2;
      }
    }
    items.push({
      key: `t:${tick.key}`,
      slot: null,
      target: tickTarget(x, label),
      props: props({ kind: "tick", text: tick.label ?? "", anchor }),
    });
  }

  items.push({
    key: "frame",
    slot: null,
    target: frameTarget(axisY + LABEL_ROOM, axisY),
    props: props({ kind: "frame" }),
  });

  return { width, items, stats };
}
