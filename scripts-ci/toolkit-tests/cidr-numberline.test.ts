import assert from "node:assert/strict";
import { analyze, parseBlocks, type Block } from "../../client/src/lib/toolkit/cidr-overlap-checker";
import {
  MAX_DRAWN,
  buildAxis,
  buildTicks,
  describeNesting,
  fraction,
  nestBlocks,
  zoomKey,
} from "../../client/src/lib/toolkit/cidr-numberline";
import { BAR, TICK, reconcile, step, type Entity, type Item, type Props } from "../../client/src/components/tools/numberline/motion";

let n = 0;
const t = (name: string, fn: () => void) => {
  try {
    fn();
    n += 1;
  } catch (e) {
    console.error("FAIL:", name);
    throw e;
  }
};

function blocks(text: string): Block[] {
  const r = parseBlocks(text);
  assert.equal(r.problemCount, 0, `unexpected problems: ${JSON.stringify(r.problems)}`);
  return r.blocks;
}

const VPC = blocks(["10.0.0.0/16", "10.0.128.0/17", "10.1.0.0/16", "10.1.200.5/24", "192.168.10.0/24"].join("\n"));

/* ------------------------------------------------------------- nesting */

t("nesting of the example plan: one block holds one, another holds one, one stands alone", () => {
  const { bars, omitted, total } = nestBlocks(VPC, 4);
  assert.equal(omitted, 0);
  assert.equal(total, 5);
  const text = bars.map((b) => `${b.block.network}/${b.block.prefix}:${b.depth}:${b.levels}:${b.parent}`);
  // Address order: 10.0.0.0/16, 10.0.128.0/17, 10.1.0.0/16, 10.1.200.0/24, 192.168.10.0/24.
  assert.deepEqual(text, [
    "167772160/16:0:2:-1",
    "167804928/17:1:1:0",
    "167837696/16:0:2:-1",
    "167888896/24:1:1:2",
    "3232238080/24:0:1:-1",
  ]);
});

t("a holder comes before what it holds, so one forward pass can paint holders first", () => {
  const { bars } = nestBlocks(blocks("10.0.0.0/24 10.0.0.0/8 10.0.0.0/16 10.0.0.0/8 10.0.0.128/25"), 4);
  bars.forEach((bar, i) => assert.ok(bar.parent < i, `bar ${i} has parent ${bar.parent}`));
});

t("identical blocks nest in list order and each is held by the one before it", () => {
  const { bars } = nestBlocks(blocks("10.0.0.0/16 10.0.0.0/16 10.0.0.0/16"), 4);
  assert.deepEqual(bars.map((b) => [b.depth, b.parent, b.levels]), [[0, -1, 3], [1, 0, 2], [2, 1, 1]]);
  assert.equal(new Set(bars.map((b) => b.key)).size, 3, "repeats need distinct keys");
  assert.equal(new Set(bars.map(zoomKey)).size, 1, "repeats share one zoom target");
});

t("the nearest holder is the longest prefix, not the first to be found", () => {
  const { bars } = nestBlocks(blocks("10.0.0.0/8 10.0.0.0/16 10.0.0.0/24"), 4);
  assert.equal(bars[2].parent, 1);
  assert.equal(bars[2].depth, 2);
  assert.equal(bars[0].levels, 3);
});

t("depth is the number of blocks around a block, exactly as the checker's own pairs count them", () => {
  // The picture and the table must not be able to disagree. Random plans over a small space force many nestings.
  let seed = 12345;
  const rand = (m: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % m;
  };
  for (let round = 0; round < 200; round += 1) {
    const lines: string[] = [];
    for (let i = 0; i < 1 + rand(14); i += 1) lines.push(`10.${rand(4)}.${rand(256)}.0/${8 + rand(20)}`);
    const list = blocks(lines.join("\n"));
    const { bars } = nestBlocks(list, 4);
    const { overlaps, overlapPairs } = analyze(list, 10_000);
    assert.equal(overlaps.length, overlapPairs);
    for (const bar of bars) {
      const holders = overlaps.filter((o) => o.inner === bar.block).length;
      assert.equal(bar.depth, holders, `${lines.join(" ")}`);
      if (bar.parent >= 0) {
        const p = bars[bar.parent].block;
        assert.ok(p.network <= bar.block.network && p.last >= bar.block.last, "a parent contains its child");
      }
    }
  }
});

t("only the first MAX_DRAWN blocks of a family are drawn, in address order, and the rest are counted", () => {
  const lines = Array.from({ length: MAX_DRAWN + 12 }, (_, i) => `10.${255 - i}.0.0/16`);
  const nesting = nestBlocks(blocks(lines.join("\n")), 4);
  assert.equal(nesting.bars.length, MAX_DRAWN);
  assert.equal(nesting.omitted, 12);
  assert.equal(nesting.total, MAX_DRAWN + 12);
  assert.equal(nesting.bars[0].block.network, (10n << 24n) | (BigInt(255 - (MAX_DRAWN + 11)) << 16n));
});

t("families are separate", () => {
  const list = blocks("10.0.0.0/8 2001:db8::/32 2001:db8:1::/48");
  assert.equal(nestBlocks(list, 4).bars.length, 1);
  const v6 = nestBlocks(list, 6);
  assert.deepEqual(v6.bars.map((b) => b.depth), [0, 1]);
});

t("reading in words names holders and the blocks that stand alone", () => {
  const text = describeNesting(nestBlocks(VPC, 4));
  assert.match(text, /10\.0\.0\.0\/16 directly holds 10\.0\.128\.0\/17\./);
  assert.match(text, /10\.1\.0\.0\/16 directly holds 10\.1\.200\.0\/24\./);
  assert.match(text, /192\.168\.10\.0\/24 stands alone\./);
  assert.equal(describeNesting(nestBlocks([], 4)), "");
});

/* ---------------------------------------------------------------- axes */

t("an even axis spaces the edges equally and keeps their order", () => {
  const nesting = nestBlocks(VPC, 4);
  const axis = buildAxis(nesting, "even", null);
  // 10.0.0.0, 10.0.128.0, 10.1.0.0, 10.1.200.0, 10.1.201.0, 10.2.0.0, 192.168.10.0, 192.168.11.0
  assert.equal(axis.edges.length, 8);
  const f = axis.edges.map((e) => fraction(axis, e));
  assert.equal(f[0], 0);
  assert.equal(f[f.length - 1], 1);
  for (let i = 1; i < f.length; i += 1) assert.ok(Math.abs(f[i] - f[i - 1] - 1 / 7) < 1e-12);
  // The /16 wraps the /17 and the order of edges is the order of addresses.
  const [outer, inner] = nesting.bars;
  assert.ok(fraction(axis, outer.block.network) <= fraction(axis, inner.block.network));
  assert.ok(fraction(axis, inner.block.last + 1n) <= fraction(axis, outer.block.last + 1n));
});

t("a linear axis is proportional: a /17 is half of the /16 that holds it", () => {
  const nesting = nestBlocks(blocks("10.0.0.0/16 10.0.128.0/17"), 4);
  const axis = buildAxis(nesting, "linear", null);
  const [outer, inner] = nesting.bars;
  const wOuter = fraction(axis, outer.block.last + 1n) - fraction(axis, outer.block.network);
  const wInner = fraction(axis, inner.block.last + 1n) - fraction(axis, inner.block.network);
  assert.ok(Math.abs(wInner / wOuter - 0.5) < 1e-9);
});

t("a linear axis fitted to everything leaves a margin, and zooming fits one block", () => {
  const nesting = nestBlocks(VPC, 4);
  const all = buildAxis(nesting, "linear", null);
  const first = nesting.bars[0].block;
  assert.ok(fraction(all, first.network) > 0 && fraction(all, first.network) < 0.05, "margin on the left");
  const zoomed = buildAxis(nesting, "linear", zoomKey(nesting.bars[1]));
  const inner = nesting.bars[1].block;
  const a = fraction(zoomed, inner.network);
  const b = fraction(zoomed, inner.last + 1n);
  assert.ok(a > 0.02 && a < 0.04 && b > 0.96 && b < 0.98, `zoomed block fills the view, got ${a} to ${b}`);
  // Its holder runs off both ends, which is how the drawing knows to clip it.
  const holder = nesting.bars[0].block;
  assert.ok(fraction(zoomed, holder.network) < 0 && fraction(zoomed, holder.last + 1n) > 1 || fraction(zoomed, holder.network) <= a);
});

t("a zoom that names no drawn block falls back to the whole line", () => {
  const nesting = nestBlocks(VPC, 4);
  const whole = buildAxis(nesting, "linear", null);
  const gone = buildAxis(nesting, "linear", "4:1:1");
  assert.equal(gone.lo, whole.lo);
  assert.equal(gone.hi, whole.hi);
});

t("128 bit blocks keep every bit: a /128 inside a /32 is placed exactly when zoomed to it", () => {
  const nesting = nestBlocks(blocks("2001:db8::/32 2001:db8::1/128"), 6);
  const host = nesting.bars[1];
  assert.equal(host.block.prefix, 128);
  const axis = buildAxis(nesting, "linear", zoomKey(host));
  // One address with one address of margin each side: thirds.
  assert.ok(Math.abs(fraction(axis, host.block.network) - 1 / 3) < 1e-12);
  assert.ok(Math.abs(fraction(axis, host.block.last + 1n) - 2 / 3) < 1e-12);
  // Fitted to everything, the host sits one address in from the /32's start, a point on the margin's edge: finite, not NaN, not lost.
  const wide = buildAxis(nesting, "linear", null);
  const f = fraction(wide, host.block.network);
  const edge = fraction(wide, nesting.bars[0].block.network);
  assert.ok(Number.isFinite(f) && f >= edge && f - edge < 1e-9, `got ${f} against ${edge}`);
  assert.ok(Math.abs(edge - 3 / 106) < 1e-9, `the /32 starts after a 3% margin, got ${edge}`);
});

t("the largest blocks do not overflow: ::/0 spans the whole axis", () => {
  const nesting = nestBlocks(blocks("::/0 2001:db8::/32"), 6);
  const axis = buildAxis(nesting, "linear", null);
  const [outer, inner] = nesting.bars;
  assert.ok(fraction(axis, outer.block.network) > 0);
  assert.ok(fraction(axis, outer.block.last + 1n) < 1);
  assert.ok(fraction(axis, inner.block.network) > fraction(axis, outer.block.network));
});

t("ticks on a linear axis sit on aligned powers of two and read as addresses", () => {
  const nesting = nestBlocks(blocks("10.0.0.0/16 10.1.0.0/16"), 4);
  const axis = buildAxis(nesting, "linear", null);
  const ticks = buildTicks(axis, 4);
  assert.ok(ticks.length >= 3 && ticks.length <= 9, `${ticks.length} ticks`);
  for (const tick of ticks) {
    assert.ok(tick.at >= 0 && tick.at <= 1);
    assert.match(tick.label ?? "", /^10\.\d+\.\d+\.\d+$/);
  }
  const values = ticks.map((k) => BigInt(k.key));
  const gap = values[1] - values[0];
  assert.equal(gap & (gap - 1n), 0n, "the step is a power of two");
  assert.ok(values.every((v) => v % gap === 0n), "every tick is a multiple of the step");
});

t("an even axis has a tick at every edge, and the top of the space has no address to print", () => {
  const nesting = nestBlocks(blocks("255.255.255.0/24 10.0.0.0/8"), 4);
  const axis = buildAxis(nesting, "even", null);
  const ticks = buildTicks(axis, 4);
  assert.equal(ticks.length, axis.edges.length);
  assert.equal(ticks[ticks.length - 1].label, null);
  assert.equal(ticks[0].label, "10.0.0.0");
});

t("a single block, a single address and an empty list all give a usable axis", () => {
  for (const text of ["10.0.0.0/8", "10.1.2.3", "0.0.0.0/0", "255.255.255.255/32"]) {
    const nesting = nestBlocks(blocks(text), 4);
    for (const mode of ["even", "linear"] as const) {
      const axis = buildAxis(nesting, mode, null);
      const bar = nesting.bars[0];
      const a = fraction(axis, bar.block.network);
      const b = fraction(axis, bar.block.last + 1n);
      assert.ok(Number.isFinite(a) && Number.isFinite(b) && b > a, `${text} ${mode}: ${a} ${b}`);
      assert.ok(buildTicks(axis, 4).length >= 1);
    }
  }
  const empty = buildAxis(nestBlocks([], 4), "linear", null);
  assert.ok(empty.hi > empty.lo);
});

/* -------------------------------------------------------------- motion */

const barProps: Props = { kind: "bar", depth: 0, text: "x", anchor: "middle", labelInStrip: false };
const tickProps: Props = { kind: "tick", depth: 0, text: "x", anchor: "middle", labelInStrip: false };

function bar(key: string, slot: string, x: number, w: number): Item {
  const target: number[] = [];
  target[BAR.x] = x;
  target[BAR.w] = w;
  target[BAR.y] = 10;
  target[BAR.h] = 26;
  target[BAR.alpha] = 1;
  target[BAR.label] = 1;
  target[BAR.shift] = 0;
  return { key, slot, target, props: barProps };
}

function run(map: Map<string, Entity>, seconds: number, dt = 1 / 60): void {
  for (let t0 = 0; t0 < seconds; t0 += dt) step(map, dt);
}

t("a snap puts every value on its target and starts nothing", () => {
  const map = new Map<string, Entity>();
  reconcile(map, [bar("a", "1.0", 20, 100)], true);
  const a = map.get("a")!;
  assert.deepEqual(a.vals, a.target);
  assert.equal(step(map, 1 / 60), false);
});

t("a bar that moves arrives on its target, from rest, without overshooting", () => {
  const map = new Map<string, Entity>();
  reconcile(map, [bar("a", "1.0", 20, 100)], true);
  reconcile(map, [bar("a", "1.0", 220, 100)], false);
  const a = map.get("a")!;
  assert.equal(a.vals[BAR.x], 20);
  let peak = 0;
  let moved = 0;
  for (let i = 0; i < 120; i += 1) {
    step(map, 1 / 60);
    peak = Math.max(peak, a.vals[BAR.x]);
    if (i === 0) moved = a.vals[BAR.x] - 20;
  }
  assert.ok(peak <= 220 + 1e-9, `overshot to ${peak}`);
  assert.ok(moved < 0.04 * 200, `eases out of rest, moved ${moved} of 200 in the first frame`);
  assert.equal(a.vals[BAR.x], 220);
  assert.equal(step(map, 1 / 60), false, "nothing is moving once settled");
});

t("the result does not depend on the frame rate", () => {
  const at = (dt: number) => {
    const map = new Map<string, Entity>();
    reconcile(map, [bar("a", "1.0", 0, 100)], true);
    reconcile(map, [bar("a", "1.0", 300, 100)], false);
    for (let t0 = 0; t0 < 0.3 - 1e-9; t0 += dt) step(map, dt);
    return map.get("a")!.vals[BAR.x];
  };
  assert.ok(Math.abs(at(1 / 30) - at(1 / 120)) < 0.01);
});

t("a new target mid-slide is taken up at the speed the bar already has", () => {
  const map = new Map<string, Entity>();
  reconcile(map, [bar("a", "1.0", 0, 100)], true);
  reconcile(map, [bar("a", "1.0", 400, 100)], false);
  run(map, 0.2);
  const a = map.get("a")!;
  const before = a.vals[BAR.x];
  const speed = a.vel[BAR.x];
  assert.ok(speed > 100, `moving at ${speed}`);
  reconcile(map, [bar("a", "1.0", 100, 100)], false);
  assert.equal(a.vals[BAR.x], before, "no jump");
  assert.equal(a.vel[BAR.x], speed, "no change of speed");
});

t("an edited entry carries the old bar to the new place instead of ending one and starting another", () => {
  const map = new Map<string, Entity>();
  reconcile(map, [bar("b:old", "3.0", 20, 300)], true);
  reconcile(map, [bar("b:new", "3.0", 20, 80)], false);
  assert.equal(map.has("b:old"), false);
  const e = map.get("b:new")!;
  assert.equal(e.vals[BAR.w], 300, "starts at the old width");
  assert.equal(e.vals[BAR.alpha], 1, "and is not faded in");
  run(map, 1);
  assert.equal(e.vals[BAR.w], 80);
});

t("a new bar unfolds from its own place and a removed one folds away and is dropped", () => {
  const map = new Map<string, Entity>();
  reconcile(map, [bar("a", "1.0", 20, 100)], true);
  reconcile(map, [bar("a", "1.0", 20, 100), bar("b", "2.0", 200, 80)], false);
  const b = map.get("b")!;
  assert.equal(b.vals[BAR.h], 0);
  assert.equal(b.vals[BAR.alpha], 0);
  assert.equal(b.vals[BAR.x], 200, "it does not fly in from elsewhere");
  run(map, 1);
  assert.equal(b.vals[BAR.h], 26);
  reconcile(map, [bar("b", "2.0", 200, 80)], false);
  assert.equal(map.get("a")!.leaving, true);
  run(map, 1.5);
  assert.equal(map.has("a"), false);
  assert.equal(map.has("b"), true);
});

t("ticks fade in and out where they stand", () => {
  const map = new Map<string, Entity>();
  const tick = (key: string, x: number): Item => {
    const target: number[] = [];
    target[TICK.x] = x;
    target[TICK.alpha] = 1;
    target[TICK.label] = 1;
    return { key, slot: null, target, props: tickProps };
  };
  reconcile(map, [tick("t:1", 50)], true);
  reconcile(map, [tick("t:2", 90)], false);
  assert.equal(map.get("t:2")!.vals[TICK.x], 90);
  assert.equal(map.get("t:2")!.vals[TICK.alpha], 0);
  run(map, 1.5);
  assert.equal(map.has("t:1"), false);
  assert.equal(map.get("t:2")!.vals[TICK.alpha], 1);
});

console.log(`${n} tests passed`);
