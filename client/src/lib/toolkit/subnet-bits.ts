/**
 * What the prefix boundary figure shows, as pure functions.
 *
 * The figure is a 32-bit row with a draggable boundary and, under it, a bar
 * that shows what the boundary has done to the block. Everything it prints
 * comes from @/lib/toolkit/subnet-calculator (the calculator's own
 * `calculate`), and this file only adds the geometry of the split.
 *
 * The split is a statement about two prefixes: the one the boundary is on
 * now, and an anchor it is measured from. Call the shorter of the two `lo`
 * and the longer `hi`. The block at `lo` holds 2^(hi - lo) blocks of prefix
 * `hi`, and the address sits in exactly one of them. The `hi - lo` bits
 * between the two prefixes are what number those blocks. Moving the boundary
 * right of the anchor splits the anchor's block; moving it left of the
 * anchor merges, and the anchor's own block becomes one child of the result.
 * Both directions are the same picture, so one function draws both.
 *
 * Counts use ordinary arithmetic and never shifts: 2 ** 32 does not fit in
 * an int32 and `1 << 32` is 1.
 */

import { calculate, formatCount, ipToString } from "./subnet-calculator";

export const PREFIX_MIN = 0;
export const PREFIX_MAX = 32;

/** Bits in an octet, and the step PageUp and PageDown take. */
export const OCTET_BITS = 8;

/**
 * How far above the prefix the anchor starts. Two bits gives four children
 * at rest, which is enough to show the idea without drawing a texture, and
 * it is the classic worked example when the prefix is a /26 (a /24 cut in
 * four).
 */
const REST_BITS = 2;

export function clampPrefix(value: number): number {
  return Math.min(PREFIX_MAX, Math.max(PREFIX_MIN, Math.round(value)));
}

/** The anchor a prefix starts with, before the boundary has been moved. */
export function restAnchor(prefix: number): number {
  return clampPrefix(prefix - REST_BITS);
}

/**
 * The prefix a key press asks for, or null when the key is not one the
 * slider handles. Arrow keys move one bit, PageUp and PageDown a whole
 * octet, Home and End go to /0 and /32, which are the slider's ends.
 */
export function prefixForKey(key: string, prefix: number): number | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return clampPrefix(prefix + 1);
    case "ArrowLeft":
    case "ArrowDown":
      return clampPrefix(prefix - 1);
    case "PageUp":
      return clampPrefix(prefix + OCTET_BITS);
    case "PageDown":
      return clampPrefix(prefix - OCTET_BITS);
    case "Home":
      return PREFIX_MIN;
    case "End":
      return PREFIX_MAX;
    default:
      return null;
  }
}

/** The numbers under the figure for one prefix. */
export interface Readout {
  network: string;
  mask: string;
  addresses: string;
  usable: string;
  /** Why usable is not total minus two, when it is not. */
  usableNote: string | null;
}

export function readout(ip: number, prefix: number): Readout {
  const subnet = calculate(ip, prefix);
  return {
    network: ipToString(subnet.network),
    mask: ipToString(subnet.mask),
    addresses: formatCount(subnet.total),
    usable: formatCount(subnet.usable),
    // RFC 3021 for the point-to-point link; a /32 has no network or
    // broadcast address to give up either, but it is a route, not a link.
    usableNote: prefix === 31 ? "RFC 3021" : prefix === 32 ? "host route" : null,
  };
}

/** The sentence a screen reader gets with the slider's value. */
export function valueText(ip: number, prefix: number): string {
  const r = readout(ip, prefix);
  const hosts = r.usableNote ? `${r.usable} usable (${r.usableNote})` : `${r.usable} usable`;
  return `/${prefix}, network ${r.network}, mask ${r.mask}, ${r.addresses} addresses, ${hosts}`;
}

/** One block cut into equal children, with the address's child marked. */
export interface Split {
  lo: number;
  hi: number;
  /** Bits between the two prefixes. The block holds 2^n children. */
  n: number;
  /** First and last address of the block at `lo`. */
  first: string;
  last: string;
  /** How many children, formatted, and their prefix. */
  count: string;
  childPrefix: number;
  /** Which child holds the address, counted from the first. */
  index: number;
  /** Where that child sits in the block, as fractions of its width. */
  left: number;
  width: number;
}

export function splitOf(ip: number, anchor: number, prefix: number): Split {
  const lo = Math.min(anchor, prefix);
  const hi = Math.max(anchor, prefix);
  const n = hi - lo;
  const blockSize = 2 ** (PREFIX_MAX - lo);
  const childSize = 2 ** (PREFIX_MAX - hi);
  const start = Math.floor(ip / blockSize) * blockSize;
  const index = Math.floor((ip - start) / childSize);
  const children = 2 ** n;
  return {
    lo,
    hi,
    n,
    first: ipToString(start),
    last: ipToString(start + blockSize - 1),
    count: formatCount(children),
    childPrefix: hi,
    index,
    left: index / children,
    width: 1 / children,
  };
}

/**
 * The lit child for a boundary that is between two prefixes, so the figure
 * can glide from one split to the next instead of jumping. `lo` and `hi`
 * may be fractional; the result is the bilinear blend of the four whole
 * splits around them, which is exact whenever both are whole.
 */
export function blendedChild(
  ip: number,
  lo: number,
  hi: number,
): { left: number; width: number } {
  const lo0 = Math.floor(lo);
  const hi0 = Math.floor(hi);
  const fl = lo - lo0;
  const fh = hi - hi0;
  let left = 0;
  let width = 0;
  for (const [l, wl] of [[lo0, 1 - fl], [lo0 + 1, fl]] as const) {
    if (wl === 0) continue;
    for (const [h, wh] of [[hi0, 1 - fh], [hi0 + 1, fh]] as const) {
      if (wh === 0) continue;
      const s = splitOf(ip, l, Math.max(l, Math.min(PREFIX_MAX, h)));
      left += wl * wh * s.left;
      width += wl * wh * s.width;
    }
  }
  return { left, width };
}
