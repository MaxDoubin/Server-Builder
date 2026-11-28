/**
 * The drawing: one frame of the story as SVG.
 *
 * Everything paints from the site's --brand-* tokens, so the figure follows
 * the light and dark themes (and the high-contrast setting) with no theme
 * logic of its own. It is drawn from scratch on every frame from a Frame and
 * a Layout and keeps no state of its own.
 */

import type { CSSProperties, ReactNode } from "react";
import { pointAlong, routePath, type Layout, type Rect } from "./layout";
import { ROWS, type Frame } from "./script";

const INK = "hsl(var(--brand-bone))";
const ASH = "hsl(var(--brand-ash))";
const IRON = "hsl(var(--brand-iron))";
const SIGNAL = "hsl(var(--brand-signal))";
const AMBER = "hsl(var(--brand-amber))";
const GROUND = "hsl(var(--brand-graphite))";
const ON_SIGNAL = "hsl(var(--brand-obsidian))";

const hairline: CSSProperties = { stroke: IRON, fill: "none", strokeWidth: 1 };
const role: CSSProperties = { fill: ASH, letterSpacing: "0.12em" };

const SERVERS = [
  { role: "ROOT", host: "a.root-servers.net" },
  { role: "TLD", host: "a.gtld-servers.net" },
  { role: "AUTHORITATIVE", host: "ns1.example.com" },
] as const;

/** The answer the stub resolver ends up with: a documentation address (RFC 5737). */
const ADDRESS = "192.0.2.10";

const CHIP_WIDTH = { "?": 16, NS: 24, A: 18 } as const;

function Node({
  rect,
  glow,
  children,
}: {
  rect: Rect;
  glow: number;
  children: ReactNode;
}) {
  return (
    <g>
      <rect {...rect} rx={6} style={hairline} />
      {glow > 0.01 && (
        <rect
          {...rect}
          rx={6}
          style={{ fill: SIGNAL, stroke: SIGNAL, strokeWidth: 1.5 }}
          fillOpacity={glow * 0.08}
          strokeOpacity={glow}
        />
      )}
      {children}
    </g>
  );
}

export function Scene({ layout, frame }: { layout: Layout; frame: Frame }) {
  const { w, h, wide, panel, lanes, busX, rowX, portX, stub, servers } = layout;
  const mono = wide ? 11 : 10;
  const barWidth = portX - rowX;

  const chipPos = frame.chip
    ? pointAlong(routePath(layout, frame.chip.route, frame.chip.lane), frame.chip.u)
    : null;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width={w}
      height={h}
      className="block font-mono-tight"
      style={{ fontSize: 11 }}
      aria-hidden="true"
      focusable="false"
    >
      {/* the resolver */}
      <rect x={panel.x} y={panel.y} width={panel.w} height={panel.h} rx={8} style={hairline} />
      <text x={layout.title.x} y={layout.title.y} fontSize={10} style={role}>
        RECURSIVE RESOLVER
      </text>
      <text x={layout.cacheLabel.x} y={layout.cacheLabel.y} fontSize={10} style={role}>
        CACHE
      </text>

      {/* wiring: the stub resolver's link, the bus, one lane per server */}
      <path d={`M${layout.stubLink[0].x} ${layout.stubLink[0].y}L${layout.stubLink[1].x} ${layout.stubLink[1].y}`} style={hairline} />
      <path d={`M${layout.bus[0].x} ${layout.bus[0].y}L${layout.bus[1].x} ${layout.bus[1].y}`} style={hairline} />
      {lanes.map((y, i) => (
        <path key={i} d={`M${busX} ${y}H${servers[i].x}`} style={hairline} />
      ))}

      {/* the delegation links between servers, lit while an NS record points down them */}
      {[0, 1].map((i) => {
        const x = servers[i].x + servers[i].w / 2;
        const d = `M${x} ${servers[i].y + servers[i].h}V${servers[i + 1].y}`;
        return (
          <g key={i}>
            <path d={d} style={hairline} />
            <path d={d} style={{ stroke: SIGNAL, fill: "none", strokeWidth: 1.5 }} opacity={frame.edge[i]} />
          </g>
        );
      })}

      {/* cache rows, each on the lane of the server that taught the resolver it */}
      {ROWS.map((row, i) => {
        const f = frame.rows[i];
        const y = lanes[i];
        return (
          <g key={row.name}>
            {f.glow > 0.01 && (
              <rect
                x={rowX - 8}
                y={y - 26}
                width={barWidth + 16}
                height={40}
                rx={4}
                style={{ fill: SIGNAL }}
                opacity={f.glow * 0.14}
              />
            )}
            <text x={rowX} y={y - 11} opacity={f.shown}>
              <tspan style={{ fill: INK }}>{row.name}</tspan>
              <tspan dx={7} style={{ fill: SIGNAL }}>
                {row.type}
              </tspan>
            </text>
            <rect x={rowX - 0.5} y={y + 8.5} width={barWidth} height={2} style={{ fill: IRON }} opacity={0.5} />
            <rect x={rowX - 0.5} y={y + 8.5} width={barWidth * f.bar} height={2} style={{ fill: AMBER }} />
          </g>
        );
      })}

      {/* the stub resolver */}
      <Node rect={stub} glow={frame.stubGlow}>
        <text x={stub.x + 10} y={stub.y + 19} fontSize={10} style={role}>
          STUB RESOLVER
        </text>
        <text x={stub.x + 10} y={stub.y + 36} fontSize={mono} style={{ fill: INK }}>
          www.example.com
        </text>
        <text x={stub.x + 10} y={stub.y + 52} fontSize={mono} style={{ fill: SIGNAL }} opacity={frame.address}>
          {ADDRESS}
        </text>
      </Node>

      {/* the three servers */}
      {SERVERS.map((s, i) => (
        <Node key={s.role} rect={servers[i]} glow={frame.serverGlow[i]}>
          <text x={servers[i].x + 10} y={servers[i].y + 19} fontSize={10} style={role}>
            {s.role}
          </text>
          <text x={servers[i].x + 10} y={servers[i].y + 35} fontSize={mono} style={{ fill: INK }}>
            {s.host}
          </text>
        </Node>
      ))}

      {/* what is in flight. A question is hollow, a reply is filled. */}
      {frame.chip && chipPos && (
        <g transform={`translate(${chipPos.x} ${chipPos.y})`} opacity={frame.chip.alpha}>
          <ChipBody label={frame.chip.label} />
        </g>
      )}
    </svg>
  );
}

function ChipBody({ label }: { label: "?" | "NS" | "A" }) {
  const cw = CHIP_WIDTH[label];
  const question = label === "?";
  return (
    <>
      <rect
        x={-cw / 2}
        y={-6}
        width={cw}
        height={12}
        rx={3}
        style={
          question
            ? { fill: GROUND, stroke: SIGNAL, strokeWidth: 1.25 }
            : { fill: SIGNAL, stroke: "none" }
        }
      />
      <text
        y={3.2}
        textAnchor="middle"
        fontSize={9}
        fontWeight={600}
        style={{ fill: question ? SIGNAL : ON_SIGNAL }}
      >
        {label}
      </text>
    </>
  );
}
