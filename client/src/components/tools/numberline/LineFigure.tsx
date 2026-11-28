/**
 * One address family's line, drawn as SVG from the springs in motion.ts.
 *
 * SVG and not canvas because there is nothing to render that a browser cannot
 * already draw crisply at any pixel ratio, the type is real text that follows
 * the site's font, and every color is a theme token the page's light and dark
 * palettes already redefine. It needs no WebGL and no canvas, so there is
 * nothing to fall back from.
 *
 * Motion runs only while something is moving. When every spring has settled
 * the frame loop stops, so a figure that is scrolled out of view or left alone
 * costs nothing, and a hidden tab pauses the browser's own frame callbacks.
 * With reduced motion the loop never starts: each change lands in one step.
 */

import { useId, useLayoutEffect, useRef, useState } from "react";
import { BAR, FRAME, SPAN, TICK, reconcile, step, type Entity } from "./motion";
import { LABEL_INSET, PAD_X, type Line } from "./layout";
import type { ScaleMode } from "@/lib/toolkit/cidr-numberline";

/*
  Colors are tokens. Blocks that nothing holds and that hold nothing are the
  neutral tone; the span that lies inside another block, which is the whole of
  the inner block, shifts to amber. Neutral to warm rather than two hues of
  one brightness, so it still separates for a reader who cannot tell lime from
  orange, and the wrap does the rest.
*/
const NEUTRAL_FILL = "hsl(var(--brand-bone) / 0.06)";
const NEUTRAL_LINE = "hsl(var(--brand-bone-dim) / 0.55)";
const WARM_LINE = "hsl(var(--brand-amber) / 0.9)";
const warmFill = (depth: number) => `hsl(var(--brand-amber) / ${Math.min(0.34, 0.16 + 0.06 * Math.max(0, depth - 1))})`;
const LABEL_FILL = "hsl(var(--brand-bone))";
const TICK_FILL = "hsl(var(--brand-ash))";
const AXIS_LINE = "hsl(var(--brand-ash) / 0.7)";

const TEXT = "font-mono-tight";

interface Props {
  line: Line;
  mode: ScaleMode;
  /** Short name for the picture. */
  label: string;
  /** Id of the element that holds the longer reading of it. */
  describedBy: string;
  reduced: boolean;
}

export function LineFigure({ line, mode, label, describedBy, reduced }: Props) {
  const entities = useRef(new Map<string, Entity>());
  const frameId = useRef(0);
  const lastTime = useRef(0);
  const lastWidth = useRef<number | null>(null);
  const [, redraw] = useState(0);
  const clipId = `numberline-clip-${useId().replace(/:/g, "")}`;

  useLayoutEffect(() => {
    // The first draw and a resize are not edits of the list, so nothing slides.
    const snap = reduced || lastWidth.current !== line.width;
    lastWidth.current = line.width;
    reconcile(entities.current, line.items, snap);

    const tick = (now: number) => {
      // Clamp so a tab that comes back after a long pause does not jump.
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime.current) / 1000));
      lastTime.current = now;
      const moving = step(entities.current, dt);
      redraw((n) => n + 1);
      frameId.current = moving ? requestAnimationFrame(tick) : 0;
    };

    if (snap) {
      cancelAnimationFrame(frameId.current);
      frameId.current = 0;
    } else if (frameId.current === 0) {
      lastTime.current = performance.now();
      frameId.current = requestAnimationFrame(tick);
    }
    redraw((n) => n + 1);
  }, [line, reduced]);

  // Zero, not just canceled: the effect above only starts a loop when none is recorded as running.
  useLayoutEffect(
    () => () => {
      cancelAnimationFrame(frameId.current);
      frameId.current = 0;
    },
    [],
  );

  const all = [...entities.current.values()];
  const frame = entities.current.get("frame");
  const height = frame?.vals[FRAME.height] ?? 0;
  const axisY = frame?.vals[FRAME.axis] ?? 0;
  const right = line.width - PAD_X;
  // Holders paint first so what they hold shows on top of them.
  const bars = all.filter((e) => e.props.kind === "bar").sort((a, b) => a.props.depth - b.props.depth);
  const ticks = all.filter((e) => e.props.kind === "tick");
  const spans = all.filter((e) => e.props.kind === "span");

  return (
    <svg
      role="img"
      aria-label={label}
      aria-describedby={describedBy}
      width={line.width}
      height={height}
      viewBox={`0 0 ${line.width} ${height}`}
      className="block max-w-full"
      data-testid="numberline-svg"
      data-mode={mode}
      data-moving={frameId.current !== 0}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={PAD_X - 2} y={0} width={line.width - PAD_X * 2 + 4} height={Math.max(height, 1)} />
        </clipPath>
      </defs>

      {/* A continuous line is a continuous scale. A dotted one says the gaps between marks are not to measure. */}
      <line
        x1={PAD_X}
        x2={right}
        y1={axisY}
        y2={axisY}
        stroke={AXIS_LINE}
        strokeWidth={mode === "even" ? 1.6 : 1}
        strokeLinecap="round"
        strokeDasharray={mode === "even" ? "0.01 5" : undefined}
      />

      {ticks.map((e) => (
        <g key={e.key} opacity={e.vals[TICK.alpha]}>
          <line
            x1={e.vals[TICK.x]}
            x2={e.vals[TICK.x]}
            y1={axisY}
            y2={axisY + 5}
            stroke={AXIS_LINE}
            strokeWidth={1}
          />
          {e.vals[TICK.label] > 0.01 ? (
            <text
              x={e.vals[TICK.x]}
              y={axisY + 19}
              textAnchor={e.props.anchor}
              opacity={e.vals[TICK.label]}
              className={TEXT}
              style={{ fontSize: 10, fill: TICK_FILL }}
            >
              {e.props.text}
            </text>
          ) : null}
        </g>
      ))}

      {spans.map((e) => (
        <rect
          key={e.key}
          x={e.vals[SPAN.x]}
          y={axisY - 1.5}
          width={Math.max(0, e.vals[SPAN.w])}
          height={3}
          rx={1.5}
          opacity={e.vals[SPAN.alpha]}
          style={{ fill: WARM_LINE }}
        />
      ))}

      <g clipPath={`url(#${clipId})`}>
        {bars.map((e) => {
          const v = e.vals;
          const [x, w, y, h] = [v[BAR.x], v[BAR.w], v[BAR.y], v[BAR.h]];
          const [alpha, labelAlpha, shift] = [v[BAR.alpha], v[BAR.label], v[BAR.shift]];
          const labelY = e.props.labelInStrip ? y + 12.5 : y + h / 2 + 3.5;
          return (
            <g key={e.key}>
              <rect
                x={x}
                y={y}
                width={Math.max(0, w)}
                height={Math.max(0, h)}
                rx={3}
                opacity={alpha}
                style={{ fill: NEUTRAL_FILL, stroke: NEUTRAL_LINE, strokeWidth: 1 }}
              />
              {shift > 0.004 ? (
                <rect
                  x={x}
                  y={y}
                  width={Math.max(0, w)}
                  height={Math.max(0, h)}
                  rx={3}
                  opacity={alpha * shift}
                  style={{ fill: warmFill(e.props.depth), stroke: WARM_LINE, strokeWidth: 1 }}
                />
              ) : null}
              {labelAlpha > 0.01 ? (
                <text
                  x={x + LABEL_INSET}
                  y={labelY}
                  opacity={alpha * labelAlpha}
                  className={TEXT}
                  style={{ fontSize: 10, fill: LABEL_FILL }}
                >
                  {e.props.text}
                </text>
              ) : null}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
