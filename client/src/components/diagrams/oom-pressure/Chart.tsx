/**
 * The figure's drawing: one Scene in, one SVG out.
 *
 * SVG rather than canvas because everything here is a rectangle or a line,
 * the colors are the site's own --brand-* tokens (so light and dark theme and
 * high contrast all work with no script), and the type is real text in the
 * site's mono face at a real pixel size. The SVG is sized to the pixels it is
 * shown at, not scaled from a fixed viewBox, so a phone gets 10px labels and
 * not 5px ones.
 *
 * The only words on it are the memory regions, "anon", "page cache" and
 * "swap", and "victim". Everything else is shape.
 */

import type { ReactNode } from "react";
import type { Bar, Box, Item, Row, Scene, VariantId } from "./scene";

const INK = "hsl(var(--brand-bone))";
const DIM = "hsl(var(--brand-bone-dim))";
const ASH = "hsl(var(--brand-ash))";
const IRON = "hsl(var(--brand-iron))";
const GROUND = "hsl(var(--brand-obsidian))";
const AMBER = "hsl(var(--brand-amber))";
const DANGER = "hsl(var(--brand-danger))";

/** Anything narrower than this gets the compact metrics. */
const COMPACT_BELOW = 520;

interface Metrics {
  pad: number;
  font: number;
  boxGap: number;
  labelY: number;
  barY: number;
  barH: number;
  swapLabelY: number;
  swapY: number;
  swapH: number;
  rowsY: number;
  rowH: number;
  rowGap: number;
  height: number;
}

function metricsFor(variant: VariantId, width: number): Metrics {
  const compact = width < COMPACT_BELOW;
  const pad = compact ? 16 : 24;
  const font = compact ? 10 : 11;
  const boxGap = compact ? 6 : 10;
  const labelY = compact ? 18 : 20;
  const barY = labelY + (compact ? 8 : 8);

  if (variant === "container") {
    const barH = compact ? 38 : 44;
    const swapH = compact ? 20 : 22;
    const swapLabelY = barY + barH + (compact ? 18 : 20);
    const swapY = swapLabelY + 8;
    const rowH = compact ? 10 : 12;
    const rowGap = compact ? 6 : 7;
    const rowsY = swapY + swapH + (compact ? 30 : 34);
    const height = rowsY + 4 * rowH + 3 * rowGap + (compact ? 18 : 20);
    return { pad, font, boxGap, labelY, barY, barH, swapLabelY, swapY, swapH, rowsY, rowH, rowGap, height };
  }

  const barH = compact ? 64 : 76;
  const rowH = compact ? 12 : 14;
  const rowGap = compact ? 8 : 9;
  const rowsY = barY + barH + (compact ? 46 : 56);
  const height = rowsY + 3 * rowH + 2 * rowGap + (compact ? 18 : 20);
  return {
    pad, font, boxGap, labelY, barY, barH,
    swapLabelY: 0, swapY: 0, swapH: 0, rowsY, rowH, rowGap, height,
  };
}

/**
 * One height for both runs, so switching between them does not move the
 * article under the figure.
 */
export function chartHeight(width: number): number {
  return Math.max(metricsFor("container", width).height, metricsFor("scoped", width).height);
}

/** Advance of one character in the mono face, in em. Used to keep labels inside the chart. */
const MONO_ADVANCE = 0.6;
const textWidth = (text: string, font: number) => text.length * font * MONO_ADVANCE;

interface Props {
  scene: Scene;
  width: number;
  /** Unique per instance: SVG pattern ids are document-global. */
  uid: string;
  label: string;
}

export function Chart({ scene, width, uid, label }: Props) {
  const m = metricsFor(scene.variant, width);
  const height = chartHeight(width);
  const chartW = width - 2 * m.pad;
  const gaps = Math.max(...scene.bars.map((bar) => bar.boxes.length)) - 1;
  const scale = (chartW - gaps * m.boxGap) / scene.spanMib;

  const hatch = `${uid}-hatch`;
  const memory = scene.bars[0];
  const boxX = (bar: Bar) => {
    const xs: number[] = [];
    let x = m.pad;
    for (const box of bar.boxes) {
      xs.push(x);
      x += box.mib * scale + m.boxGap;
    }
    return xs;
  };

  const rowsX = boxX(memory)[scene.rowsBox];
  const rowPitch = m.rowH + m.rowGap;

  const labels = regionLabels(memory, boxX(memory), scale, m);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      className="block font-mono-tight"
    >
      <defs>
        {/* Diagonal hatch: reclaimable cache reads as lighter than anonymous memory. */}
        <pattern id={hatch} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="5" style={{ stroke: ASH }} strokeWidth="1.25" />
        </pattern>
      </defs>

      {labels.map((l) => (
        <text key={l.text} x={l.x} y={l.y} style={{ fill: ASH, fontSize: m.font }}>
          {l.text}
        </text>
      ))}
      {scene.bars.some((bar) => bar.id === "swap") && (
        <text x={m.pad} y={m.swapLabelY} style={{ fill: ASH, fontSize: m.font }}>
          swap
        </text>
      )}

      {scene.bars.map((bar) => (
        <BarShape
          key={bar.id}
          bar={bar}
          xs={boxX(bar)}
          y={bar.id === "memory" ? m.barY : m.swapY}
          h={bar.id === "memory" ? m.barH : m.swapH}
          scale={scale}
          hatch={hatch}
        />
      ))}

      {scene.rows.map((row, i) => (
        <RowShape key={row.key} row={row} x={rowsX} y={m.rowsY + i * rowPitch} h={m.rowH} scale={scale} />
      ))}

      {scene.marker && (
        <MarkerShape
          x={rowsX + scene.marker.mib * scale}
          y={m.rowsY + scene.marker.row * rowPitch}
          h={m.rowH}
          alpha={scene.marker.alpha}
          victim={scene.marker.victim}
          font={m.font}
        />
      )}
    </svg>
  );
}

/**
 * "anon" sits over where anonymous memory starts and "page cache" over the
 * cache, clamped so it never runs past the end of the box it belongs to. The
 * cache label has to move: the cache starts in the middle and ends as a sliver
 * at the limit.
 */
function regionLabels(bar: Bar, xs: number[], scale: number, m: Metrics) {
  const out: { text: string; x: number; y: number }[] = [];
  const anon = bar.items.find((item) => item.kind === "anon");
  if (anon) out.push({ text: "anon", x: xs[anon.box], y: m.labelY });

  const cache = bar.items.find((item) => item.kind === "cache");
  if (cache) {
    let start = xs[cache.box];
    for (const item of bar.items) {
      if (item === cache) break;
      if (item.box === cache.box) start += item.mib * scale;
    }
    const end = xs[cache.box] + bar.boxes[cache.box].mib * scale;
    const w = textWidth("page cache", m.font);
    out.push({ text: "page cache", x: Math.min(start, end - w), y: m.labelY });
  }
  return out;
}

function BarShape({
  bar, xs, y, h, scale, hatch,
}: { bar: Bar; xs: number[]; y: number; h: number; scale: number; hatch: string }) {
  // Items run left to right inside their own box.
  const cursor = [...xs];
  const placed = bar.items.map((item) => {
    const x = cursor[item.box];
    const w = item.mib * scale;
    cursor[item.box] += w;
    return { item, x, w };
  });

  return (
    <g>
      {bar.boxes.map((box, i) => (
        <BoxFrame key={i} box={box} x={xs[i]} y={y} w={box.mib * scale} h={h} />
      ))}
      {placed.map(({ item, x, w }) => (
        <Segment key={item.key} item={item} x={x} y={y + 1} w={w} h={h - 2} hatch={hatch} />
      ))}
    </g>
  );
}

function BoxFrame({ box, x, y, w, h }: { box: Box; x: number; y: number; w: number; h: number }) {
  const dash = box.free ? "1.5 3" : box.dashed ? "4 3" : undefined;
  return (
    <g opacity={box.weight}>
      <rect
        x={x + 0.5}
        y={y + 0.5}
        width={Math.max(0, w - 1)}
        height={h - 1}
        rx={2}
        fill="none"
        strokeWidth={1}
        strokeDasharray={dash}
        style={{ stroke: IRON }}
      />
      {box.limit && (
        // memory.max: a hard edge that reaches past the bar on both sides.
        <line
          x1={x + w - 0.5}
          x2={x + w - 0.5}
          y1={y - 6}
          y2={y + h + 6}
          strokeWidth={2}
          style={{ stroke: DIM }}
        />
      )}
    </g>
  );
}

function Segment({
  item, x, y, w, h, hatch,
}: { item: Item; x: number; y: number; w: number; h: number; hatch: string }): ReactNode {
  // Too thin to see, and a stroked sliver would render as a smear.
  if (w < 0.75) return null;
  const opacity = item.tone * item.weight;
  return (
    <g>
      {item.kind === "cache" ? (
        <>
          <rect x={x} y={y} width={w} height={h} style={{ fill: ASH }} fillOpacity={0.16} />
          <rect x={x} y={y} width={w} height={h} fill={`url(#${hatch})`} />
        </>
      ) : (
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          strokeWidth={1.5}
          style={{ fill: item.kind === "swap" ? AMBER : INK, stroke: GROUND }}
          fillOpacity={opacity}
        />
      )}
      {item.victim > 0.01 && (
        <rect x={x} y={y} width={w} height={h} style={{ fill: DANGER }} fillOpacity={0.88 * item.victim} />
      )}
    </g>
  );
}

/**
 * A score: resident memory, then swap, then oom_score_adj as an outlined
 * block, in the same MiB scale as the bars above, because that is what the
 * adjustment is, a quantity of memory. A negative one is the outlined part
 * cut off the end of what the task holds.
 */
function RowShape({ row, x, y, h, scale }: { row: Row; x: number; y: number; h: number; scale: number }) {
  const r = row.reveal;
  if (r <= 0.001) return null;
  const base = row.rss + row.swap;
  const solid = Math.max(0, Math.min(base, row.net));
  const solidRss = Math.min(row.rss, solid);
  const solidSwap = solid - solidRss;

  // The outlined block: past the end of the base for a positive adj, over its tail for a negative one.
  const adjFrom = row.adj >= 0 ? base : solid;
  const adjLen = row.adj >= 0 ? row.adj : base - solid;

  const px = (mib: number) => mib * scale * r;
  return (
    <g opacity={row.weight}>
      <rect x={x} y={y} width={px(solidRss)} height={h} style={{ fill: INK }} fillOpacity={row.tone} />
      <rect
        x={x + px(solidRss)}
        y={y}
        width={px(solidSwap)}
        height={h}
        style={{ fill: AMBER }}
        fillOpacity={row.tone}
      />
      {adjLen > 0 && (
        <rect
          x={x + px(adjFrom) + 0.5}
          y={y + 0.5}
          width={Math.max(0, px(adjLen) - 1)}
          height={h - 1}
          strokeWidth={1}
          style={{ fill: INK, stroke: DIM }}
          fillOpacity={0.07}
        />
      )}
      {row.victim > 0.01 && (
        <rect x={x} y={y} width={px(solid)} height={h} style={{ fill: DANGER }} fillOpacity={0.88 * row.victim} />
      )}
    </g>
  );
}

function MarkerShape({
  x, y, h, alpha, victim, font,
}: { x: number; y: number; h: number; alpha: number; victim: number; font: number }) {
  const top = y - 4;
  const bottom = y + h + 4;
  return (
    <g>
      <line x1={x} x2={x} y1={top} y2={bottom} strokeWidth={2} style={{ stroke: INK }} opacity={alpha * (1 - victim)} />
      <line x1={x} x2={x} y1={top} y2={bottom} strokeWidth={2} style={{ stroke: DANGER }} opacity={alpha * victim} />
      <text
        x={x + 9}
        y={y + h / 2 + font * 0.35}
        style={{ fill: DANGER, fontSize: font }}
        opacity={alpha * victim}
      >
        victim
      </text>
    </g>
  );
}
