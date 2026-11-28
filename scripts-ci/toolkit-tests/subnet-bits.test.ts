import assert from "node:assert/strict";
import {
  blendedChild,
  clampPrefix,
  prefixForKey,
  readout,
  restAnchor,
  splitOf,
  valueText,
} from "../../client/src/lib/toolkit/subnet-bits.ts";
import { calculate, ipToString, parseIpv4 } from "../../client/src/lib/toolkit/subnet-calculator.ts";
import {
  WIDE_FROM,
  boundaryPoint,
  cellX,
  edgeX,
  makeLayout,
  pointerPos,
  rowOf,
  rowTop,
} from "../../client/src/components/diagrams/subnet-bits/layout.ts";

let checks = 0;
function eq<T>(actual: T, expected: T, message?: string): void {
  assert.deepEqual(actual, expected, message);
  checks += 1;
}
function near(actual: number, expected: number, eps = 1e-9, message?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message ?? ""} ${actual} vs ${expected}`);
  checks += 1;
}

const ip = (s: string): number => parseIpv4(s) as number;

/* ------------------------------------------------------------------ keys */

eq(clampPrefix(-3), 0);
eq(clampPrefix(40), 32);
eq(clampPrefix(26.4), 26);
eq(prefixForKey("ArrowRight", 26), 27);
eq(prefixForKey("ArrowUp", 26), 27);
eq(prefixForKey("ArrowLeft", 26), 25);
eq(prefixForKey("ArrowDown", 26), 25);
eq(prefixForKey("PageUp", 26), 32, "an octet up stops at /32");
eq(prefixForKey("PageUp", 10), 18);
eq(prefixForKey("PageDown", 26), 18);
eq(prefixForKey("PageDown", 3), 0);
eq(prefixForKey("Home", 26), 0);
eq(prefixForKey("End", 26), 32);
eq(prefixForKey("ArrowRight", 32), 32, "the ends stop the slider");
eq(prefixForKey("ArrowLeft", 0), 0);
eq(prefixForKey("a", 26), null);
eq(prefixForKey("Tab", 26), null);

eq(restAnchor(26), 24);
eq(restAnchor(1), 0);
eq(restAnchor(0), 0);
eq(restAnchor(32), 30);

/* -------------------------------------------------------------- readout */

const r26 = readout(ip("192.168.10.55"), 26);
eq(r26, {
  network: "192.168.10.0",
  mask: "255.255.255.192",
  addresses: "64",
  usable: "62",
  usableNote: null,
});
eq(readout(ip("10.1.1.1"), 31), {
  network: "10.1.1.0",
  mask: "255.255.255.254",
  addresses: "2",
  usable: "2",
  usableNote: "RFC 3021",
});
eq(readout(ip("8.8.8.8"), 32), {
  network: "8.8.8.8",
  mask: "255.255.255.255",
  addresses: "1",
  usable: "1",
  usableNote: "host route",
});
eq(readout(ip("1.2.3.4"), 0).addresses, "4,294,967,296");
eq(
  valueText(ip("192.168.10.55"), 26),
  "/26, network 192.168.10.0, mask 255.255.255.192, 64 addresses, 62 usable",
);
eq(
  valueText(ip("10.1.1.1"), 31),
  "/31, network 10.1.1.0, mask 255.255.255.254, 2 addresses, 2 usable (RFC 3021)",
);

// The figure and the calculator cannot disagree: the readout is `calculate`.
for (let p = 0; p <= 32; p += 1) {
  const c = calculate(ip("201.202.203.204"), p);
  const r = readout(ip("201.202.203.204"), p);
  eq([r.network, r.mask, r.usable], [ipToString(c.network), ipToString(c.mask), c.usable.toLocaleString("en-US")]);
}

/* ----------------------------------------------------------------- split */

// The textbook picture: a /24 cut into four /26s, and .55 is in the first.
const s1 = splitOf(ip("192.168.10.55"), 24, 26);
eq([s1.lo, s1.hi, s1.n, s1.count, s1.childPrefix], [24, 26, 2, "4", 26]);
eq([s1.first, s1.last, s1.index], ["192.168.10.0", "192.168.10.255", 0]);
eq([s1.left, s1.width], [0, 0.25]);
// .200 is in the fourth /26 (192 to 255).
const s2 = splitOf(ip("192.168.10.200"), 24, 26);
eq([s2.index, s2.left, s2.width], [3, 0.75, 0.25]);
// .100 is the second /26 (64 to 127), and 1 bit less is the /25 holding it.
eq(splitOf(ip("192.168.10.100"), 24, 26).index, 1);
eq(splitOf(ip("192.168.10.100"), 24, 25).index, 0);
eq(splitOf(ip("192.168.10.200"), 24, 25).index, 1);

// Merging: the same picture from the other side. Boundary left of the anchor
// makes the block at the boundary, with the anchor's block as one child.
const merged = splitOf(ip("192.168.10.55"), 26, 22);
eq([merged.lo, merged.hi, merged.n, merged.count, merged.childPrefix], [22, 26, 4, "16", 26]);
eq([merged.first, merged.last], ["192.168.8.0", "192.168.11.255"]);
eq(merged.index, 2 * 4 + 0, "10 is two /24s into the /22, and .55 is the first /26 of its /24");

// No movement: one child, the whole block.
const still = splitOf(ip("192.168.10.55"), 26, 26);
eq([still.n, still.count, still.index, still.left, still.width], [0, "1", 0, 0, 1]);
eq([still.first, still.last], ["192.168.10.0", "192.168.10.63"]);

// The ends: 2^32 children, and the address is child number ip itself.
const wide = splitOf(ip("10.0.0.1"), 0, 32);
eq([wide.n, wide.count, wide.index], [32, "4,294,967,296", ip("10.0.0.1")]);
eq([wide.first, wide.last], ["0.0.0.0", "255.255.255.255"]);
near(wide.width, 1 / 4294967296);
// A single address block at the top of the space.
eq(splitOf(ip("255.255.255.255"), 31, 32).index, 1);

// The block at `lo` is the calculator's own block at that prefix, and the lit
// child is the calculator's block at `hi`, for every pair of prefixes.
const probe = ip("201.202.203.204");
for (let lo = 0; lo <= 32; lo += 1) {
  for (let hi = lo; hi <= 32; hi += 1) {
    const s = splitOf(probe, lo, hi);
    const parent = calculate(probe, lo);
    const child = calculate(probe, hi);
    eq(s.first, ipToString(parent.network), `first ${lo}/${hi}`);
    eq(s.last, ipToString(parent.network + 2 ** (32 - lo) - 1), `last ${lo}/${hi}`);
    const size = 2 ** (32 - hi);
    eq(parent.network + s.index * size, child.network, `child start ${lo}/${hi}`);
    assert.ok(s.index >= 0 && s.index < 2 ** s.n, `index in range ${lo}/${hi}`);
    checks += 1;
    // The direction does not matter: anchor and prefix swap to the same split.
    eq(splitOf(probe, hi, lo), s, `symmetric ${lo}/${hi}`);
  }
}

/* --------------------------------------------------------------- blending */

// Whole numbers are exact, so the figure rests on the true split.
for (const [lo, hi] of [[24, 26], [0, 0], [0, 32], [31, 32], [22, 26], [32, 32]]) {
  const s = splitOf(probe, lo, hi);
  const b = blendedChild(probe, lo, hi);
  near(b.left, s.left, 1e-12, `left ${lo}/${hi}`);
  near(b.width, s.width, 1e-12, `width ${lo}/${hi}`);
}
// Halfway between two splits is halfway between their children.
{
  const a = splitOf(probe, 24, 26);
  const b = splitOf(probe, 24, 27);
  const mid = blendedChild(probe, 24, 26.5);
  near(mid.left, (a.left + b.left) / 2, 1e-12);
  near(mid.width, (a.width + b.width) / 2, 1e-12);
}
// Never leaves the bar, however the two ends are chosen.
for (let t = 0; t <= 64; t += 1) {
  const lo = (t % 17) * 1.9;
  const hi = Math.min(32, lo + (t % 9) * 0.7);
  const b = blendedChild(probe, Math.min(lo, 32), hi);
  assert.ok(b.left >= -1e-12 && b.left + b.width <= 1 + 1e-12 && b.width > 0, `in bar ${lo}/${hi}`);
  checks += 1;
}

/* ----------------------------------------------------------------- layout */

const wideLayout = makeLayout(1052);
eq([wideLayout.rows, wideLayout.perRow], [1, 32]);
assert.ok(wideLayout.cellW <= 30 && wideLayout.cellW > 20);
checks += 1;
const phoneLayout = makeLayout(294);
eq([phoneLayout.rows, phoneLayout.perRow], [2, 16]);
eq(makeLayout(WIDE_FROM).rows, 1);
eq(makeLayout(WIDE_FROM - 1).rows, 2);
// Both fit inside their box.
for (const l of [wideLayout, phoneLayout, makeLayout(390), makeLayout(700)]) {
  assert.ok(cellX(l, 0) >= 0, `left edge ${l.width}`);
  assert.ok(cellX(l, l.perRow - 1) + l.cellW <= l.width, `right edge ${l.width}`);
  assert.ok(l.barX1 - l.barX0 > 0 && l.barX1 <= l.width);
  checks += 3;
}
eq(rowOf(phoneLayout, 15), 0);
eq(rowOf(phoneLayout, 16), 1);
eq(rowOf(wideLayout, 31), 0);
assert.ok(rowTop(phoneLayout, 1) > rowTop(phoneLayout, 0) + phoneLayout.cellH);
checks += 1;

for (const l of [wideLayout, phoneLayout]) {
  // Octet edges sit in the middle of the gap between octets.
  const row = (b: number) => Math.floor(Math.min(b, 31) / l.perRow);
  const mid = (cellX(l, 7) + l.cellW + cellX(l, 8)) / 2;
  near(edgeX(l, 0, 8), mid, 1e-9, "octet edge in the gap");
  // The seam inside an octet is where the two cells meet.
  near(edgeX(l, row(3), 3), cellX(l, 3), 1e-9);
  // Ends of a row are its outer edges.
  near(edgeX(l, 0, 0), cellX(l, 0));
  near(edgeX(l, 0, l.perRow), cellX(l, l.perRow - 1) + l.cellW);

  // A pointer at a boundary's x gives that boundary back, in whichever row
  // holds it, and x never goes backwards along a row.
  for (let b = 0; b <= 32; b += 1) {
    const { row: r, x } = boundaryPoint(l, b);
    const y = rowTop(l, r) + l.cellH / 2;
    near(pointerPos(l, x, y, r), b, 1e-6, `round trip ${b} at ${l.width}`);
  }
  for (let b = 0; b < 32; b += 1) {
    const a = boundaryPoint(l, b);
    const c = boundaryPoint(l, b + 0.5);
    if (a.row === c.row) assert.ok(c.x > a.x, `monotone ${b}`);
    checks += 1;
  }
}
// Two rows: the seam between them keeps the cursor on the first row, then wraps.
eq(boundaryPoint(phoneLayout, 16).row, 0);
eq(boundaryPoint(phoneLayout, 16.01).row, 1);
near(boundaryPoint(phoneLayout, 16).x, cellX(phoneLayout, 15) + phoneLayout.cellW);
near(boundaryPoint(phoneLayout, 16.01).x, cellX(phoneLayout, 16), 0.5);
// A pointer far left or right of a row clamps to its ends.
near(pointerPos(wideLayout, -500, 50), 0);
near(pointerPos(wideLayout, 5000, 50), 32);
near(pointerPos(phoneLayout, 5000, rowTop(phoneLayout, 1) + 5, 1), 32);
near(pointerPos(phoneLayout, -50, rowTop(phoneLayout, 0) + 5, 0), 0);
// The row only changes when the pointer is clearly nearer the other one.
{
  const y0 = rowTop(phoneLayout, 0) + phoneLayout.cellH / 2;
  const y1 = rowTop(phoneLayout, 1) + phoneLayout.cellH / 2;
  const between = (y0 + y1) / 2;
  const x = cellX(phoneLayout, 4);
  assert.ok(pointerPos(phoneLayout, x, between, 0) < 16, "stays in row 0 on the midline");
  assert.ok(pointerPos(phoneLayout, x, between, 1) >= 16, "stays in row 1 on the midline");
  assert.ok(pointerPos(phoneLayout, x, y1, 0) >= 16, "switches when clearly in row 1");
  assert.ok(pointerPos(phoneLayout, x, y0, 1) < 16, "switches back when clearly in row 0");
  checks += 4;
}

console.log(`${checks} assertions passed`);
