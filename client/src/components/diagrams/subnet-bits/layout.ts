/**
 * Where everything sits in the prefix boundary figure, in CSS pixels.
 *
 * The SVG's viewBox is the container's measured width, so one unit is one
 * pixel at every size and the type never scales with the box. What changes
 * with width is the arrangement: 32 cells fit in one row on a desktop column
 * and not on a phone, where the same bits wrap to two rows of 16, two
 * octets each. Either way the bits read left to right, top to bottom, and
 * the boundary is a cursor between two of them.
 *
 * A boundary position is a number from 0 to 32. Whole numbers sit between
 * bit `b - 1` and bit `b`; fractions are where the easing has it mid-flight.
 * Pure functions, no DOM, so the mapping from a pointer to a prefix can be
 * checked without a browser.
 */

import { OCTET_BITS } from "@/lib/toolkit/subnet-bits";

/** Container width at which one row of 32 reads better than two of 16. */
export const WIDE_FROM = 640;

const PAD_X = 16;
/** Room above the cells for the grip: the pill and the stem under it. */
export const GRIP_ZONE = 32;
const UNDERLINE_GAP = 4;
const DECIMAL_ZONE = 28;
const ROW_GAP = 6;
const BAR_GAP = 16;
const BAR_H = 14;
const LABEL_DROP = 20;
const MAX_CELL_W = 30;

export interface Layout {
  width: number;
  height: number;
  rows: 1 | 2;
  /** Bits in each row: 32, or 16 on a phone. */
  perRow: number;
  cellW: number;
  cellH: number;
  octGap: number;
  /** Lowest y a pointer may start a drag from: the cells and the grip above. */
  grabBottom: number;
  barX0: number;
  barX1: number;
  barTop: number;
  barH: number;
  /** Baseline of the address labels under the bar. */
  labelY: number;
  /** The block count wraps to its own line when the labels would collide. */
  countY: number | null;
}

export function makeLayout(width: number): Layout {
  const rows: 1 | 2 = width >= WIDE_FROM ? 1 : 2;
  const perRow = 32 / rows;
  const octGap = rows === 1 ? 20 : 12;
  const gaps = (perRow / OCTET_BITS - 1) * octGap;
  const cellW = Math.min(MAX_CELL_W, (width - 2 * PAD_X - gaps) / perRow);
  const cellH = rows === 1 ? 44 : 36;
  const rowBlock = GRIP_ZONE + cellH + DECIMAL_ZONE + (rows === 2 ? ROW_GAP : 0);
  const barTop = rows * rowBlock + (rows === 1 ? BAR_GAP - ROW_GAP : BAR_GAP);
  const labelY = barTop + BAR_H + LABEL_DROP;
  const rowSpan = perRow * cellW + gaps;
  const barX0 = (width - rowSpan) / 2;
  return {
    width,
    height: labelY + (rows === 2 ? 28 : 8),
    rows,
    perRow,
    cellW,
    cellH,
    octGap,
    grabBottom: GRIP_ZONE + cellH + UNDERLINE_GAP + (rows === 2 ? rowBlock : 0),
    barX0,
    barX1: barX0 + rowSpan,
    barTop,
    barH: BAR_H,
    labelY,
    countY: rows === 2 ? labelY + 18 : null,
  };
}

/** Top of a row's cells. */
export function rowTop(layout: Layout, row: number): number {
  const rowBlock =
    GRIP_ZONE + layout.cellH + DECIMAL_ZONE + (layout.rows === 2 ? ROW_GAP : 0);
  return GRIP_ZONE + row * rowBlock;
}

export function rowOf(layout: Layout, bit: number): number {
  return Math.floor(bit / layout.perRow);
}

/** Left edge of bit `i`'s cell. */
export function cellX(layout: Layout, i: number): number {
  const col = i % layout.perRow;
  return layout.barX0 + col * layout.cellW + Math.floor(col / OCTET_BITS) * layout.octGap;
}

/**
 * x of the line for boundary `b` (0 to 32) when it is drawn in `row`. A
 * boundary inside an octet is the seam between two cells; one on an octet
 * edge sits in the middle of the gap; and one on the end of a row is that
 * row's outer edge.
 */
export function edgeX(layout: Layout, row: number, b: number): number {
  const col = b - row * layout.perRow;
  if (col <= 0) return cellX(layout, row * layout.perRow);
  if (col >= layout.perRow) return cellX(layout, row * layout.perRow + layout.perRow - 1) + layout.cellW;
  const x = cellX(layout, b);
  return col % OCTET_BITS === 0 ? x - layout.octGap / 2 : x;
}

/**
 * Which row draws the boundary at `pos`, and its x. On the seam between the
 * rows (pos 16 in two rows) it stays at the end of the first, like a text
 * cursor that has not wrapped yet.
 */
export function boundaryPoint(layout: Layout, pos: number): { row: number; x: number } {
  const row = layout.rows === 2 && pos > layout.perRow ? 1 : 0;
  const first = row * layout.perRow;
  const clamped = Math.min(first + layout.perRow, Math.max(first, pos));
  const b0 = Math.floor(clamped);
  const b1 = Math.min(first + layout.perRow, b0 + 1);
  const f = clamped - b0;
  return {
    row,
    x: edgeX(layout, row, b0) + (edgeX(layout, row, b1) - edgeX(layout, row, b0)) * f,
  };
}

/**
 * The boundary position under a pointer at (x, y), as a fraction. `rowHint`
 * is the row the boundary is in now: in two rows the pointer has to be
 * clearly nearer the other row before the answer switches, so a drag that
 * wobbles up and down does not make the boundary jump between rows.
 */
export function pointerPos(layout: Layout, x: number, y: number, rowHint = 0): number {
  let row = 0;
  if (layout.rows === 2) {
    const mid = (r: number) => rowTop(layout, r) + layout.cellH / 2;
    const toHint = Math.abs(y - mid(rowHint));
    const toOther = Math.abs(y - mid(1 - rowHint));
    row = toOther + 10 < toHint ? 1 - rowHint : rowHint;
  }
  const first = row * layout.perRow;
  for (let b = first; b < first + layout.perRow; b += 1) {
    const x0 = edgeX(layout, row, b);
    const x1 = edgeX(layout, row, b + 1);
    if (x < x1 || b === first + layout.perRow - 1) {
      return Math.min(first + layout.perRow, Math.max(first, b + (x - x0) / (x1 - x0)));
    }
  }
  return first;
}
