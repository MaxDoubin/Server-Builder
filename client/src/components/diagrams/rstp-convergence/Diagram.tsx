/**
 * The ring, drawn from a layout and one frame.
 *
 * SVG rather than canvas because the figure is a few dozen shapes, its type
 * has to match the page's, and its colors have to follow the theme: all of
 * that is free here and would be hand-built on a canvas. It works with no
 * WebGL and no canvas at all.
 *
 * Paint order is the order things are physically stacked: cables, plates,
 * port marks, then the BPDUs that travel over everything.
 */

import { RING } from "./rstp";
import type { Frame, Layout, PacketKind, PortView } from "./scene";
import { portSite, TRACE } from "./scene";
import { PortGlyph, TOKEN } from "./glyphs";

const PILL_W = 38;
const PILL_H = 18;
/** How far a BPDU starts and stops from the plate edge, clear of the port mark. */
const PILL_CLEAR = 20;
/** Where the cable half begins, past the port mark. */
const CABLE_CLEAR = 7;
/**
 * BPDUs travelling opposite ways keep to their own side of the cable instead
 * of overlapping: each rides to the right of its direction of travel. A tag
 * is wider than it is tall, so beside a vertical cable the lane has to be
 * wider.
 */
const LANE_BESIDE_HORIZONTAL = PILL_H / 2 + 4;
const LANE_BESIDE_VERTICAL = PILL_W / 2 + 4;

const angleOf = (dx: number, dy: number) => (Math.atan2(dy, dx) * 180) / Math.PI;

const PILL: Record<PacketKind, { fill: string; stroke: string; width: number; text: string }> = {
  bpdu: { fill: TOKEN.ground, stroke: TOKEN.boneDim, width: 1.2, text: TOKEN.bone },
  proposal: { fill: TOKEN.ground, stroke: TOKEN.amber, width: 2, text: TOKEN.bone },
  agreement: { fill: TOKEN.signal, stroke: TOKEN.signal, width: 1.2, text: TOKEN.ground },
};

const RING_COLOR: Record<PacketKind, string> = {
  bpdu: TOKEN.boneDim,
  proposal: TOKEN.amber,
  agreement: TOKEN.signal,
};

function portAt(frame: Frame, bridge: number, link: number): PortView {
  return frame.ports.find((p) => p.bridge === bridge && p.link === link)!;
}

interface Props {
  lay: Layout;
  frame: Frame;
  label: string;
}

export function Diagram({ lay, frame, label }: Props) {
  const { links, bridges } = RING;
  const cutLink = frame.cut > 0 ? TRACE.cutLink : -1;

  return (
    <svg
      width={lay.width}
      height={lay.height}
      viewBox={`0 0 ${lay.width} ${lay.height}`}
      role="img"
      aria-label={label}
      className="block"
    >
      {/* The cables: a hairline for the wire, then each end's half in the color of its port. */}
      {links.map((l, i) => {
        const a = portSite(lay, l.a, i);
        const b = portSite(lay, l.b, i);
        const severed = i === cutLink;
        return (
          <g key={i}>
            <line
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={TOKEN.iron}
              strokeWidth={1}
              strokeDasharray={severed ? "2 5" : undefined}
              opacity={severed ? 1 - 0.4 * frame.cut : 1}
            />
            {[
              [l.a, a],
              [l.b, b],
            ].map(([bridge, site]) => {
              const s = site as typeof a;
              const view = portAt(frame, bridge as number, i);
              if (!view.live || view.role === "down") return null;
              const mid = lay.mids[i];
              const x1 = s.x + s.dx * CABLE_CLEAR;
              const y1 = s.y + s.dy * CABLE_CLEAR;
              return (
                <g key={bridge as number} strokeLinecap="butt">
                  <line x1={x1} y1={y1} x2={mid.x} y2={mid.y} stroke={TOKEN.amber} strokeWidth={1.75} strokeDasharray="4 4" opacity={0.9 * (1 - view.fill)} />
                  <line x1={x1} y1={y1} x2={mid.x} y2={mid.y} stroke={TOKEN.signal} strokeWidth={2.75} opacity={view.fill} />
                </g>
              );
            })}
          </g>
        );
      })}

      {cutLink >= 0 && (
        <g
          transform={`translate(${lay.mids[cutLink].x} ${lay.mids[cutLink].y}) scale(${0.6 + 0.4 * frame.cut})`}
          opacity={frame.cut}
        >
          <circle r={10} fill={TOKEN.ground} />
          <path d="M -6 -6 L 6 6 M -6 6 L 6 -6" stroke={TOKEN.danger} strokeWidth={2.4} strokeLinecap="round" />
        </g>
      )}

      {/* The switches. A second outline marks one that believes it is the root. */}
      {bridges.map((spec, i) => {
        const c = lay.centers[i];
        const view = frame.bridges[i];
        const x = c.x - lay.plateW / 2;
        const y = c.y - lay.plateH / 2;
        return (
          <g key={spec.name} opacity={0.4 + 0.6 * view.power}>
            <rect
              x={x - 5}
              y={y - 5}
              width={lay.plateW + 10}
              height={lay.plateH + 10}
              rx={12}
              fill="none"
              stroke={TOKEN.boneDim}
              strokeWidth={1.2}
              opacity={view.crown}
            />
            <rect x={x} y={y} width={lay.plateW} height={lay.plateH} rx={7} fill={TOKEN.plate} stroke={TOKEN.iron} strokeWidth={1.25} />
            <text
              x={c.x}
              y={c.y - 1}
              textAnchor="middle"
              className="font-mono-tight"
              fill={TOKEN.bone}
              style={{ fontSize: "0.8125rem", fontWeight: 600 }}
            >
              {spec.name}
            </text>
            <text
              x={c.x}
              y={c.y + 13}
              textAnchor="middle"
              className="font-mono-tight"
              fill={TOKEN.ash}
              style={{ fontSize: "0.625rem" }}
            >
              {spec.priority}
            </text>
          </g>
        );
      })}

      {/* Port marks. A dead or unpowered port is an unlit socket. */}
      {frame.ports.map((p) => {
        const s = portSite(lay, p.bridge, p.link);
        const key = `${p.bridge}:${p.link}`;
        if (!p.live || p.role === "down") {
          return <circle key={key} cx={s.x} cy={s.y} r={2.5} fill={TOKEN.ground} stroke={TOKEN.iron} strokeWidth={1.2} />;
        }
        const angle = angleOf(s.dx, s.dy);
        return (
          <g key={key}>
            {p.previous && p.previous !== "down" && (
              <PortGlyph role={p.previous} fill={p.fill} x={s.x} y={s.y} angle={angle} opacity={1 - p.change} />
            )}
            <PortGlyph role={p.role} fill={p.fill} x={s.x} y={s.y} angle={angle} opacity={p.previous ? p.change : 1} />
          </g>
        );
      })}

      {frame.landings.map((l, i) => {
        const s = portSite(lay, l.bridge, l.link);
        return (
          <circle
            key={i}
            cx={s.x}
            cy={s.y}
            r={7 + 11 * l.age}
            fill="none"
            stroke={RING_COLOR[l.kind]}
            strokeWidth={1.5}
            opacity={0.55 * (1 - l.age)}
          />
        );
      })}

      {/* BPDUs, each tagged with the root bridge it names. */}
      {frame.packets.map((p) => {
        const from = portSite(lay, p.from, p.link);
        const to = portSite(lay, p.to, p.link);
        const x1 = from.x + from.dx * PILL_CLEAR;
        const y1 = from.y + from.dy * PILL_CLEAR;
        const x2 = to.x + to.dx * PILL_CLEAR;
        const y2 = to.y + to.dy * PILL_CLEAR;
        const lane = from.dx === 0 ? LANE_BESIDE_VERTICAL : LANE_BESIDE_HORIZONTAL;
        const x = x1 + (x2 - x1) * p.at - from.dy * lane;
        const y = y1 + (y2 - y1) * p.at + from.dx * lane;
        const style = PILL[p.kind];
        return (
          <g key={p.id} transform={`translate(${x} ${y})`} opacity={p.opacity}>
            <rect
              x={-PILL_W / 2}
              y={-PILL_H / 2}
              width={PILL_W}
              height={PILL_H}
              rx={5}
              fill={style.fill}
              stroke={style.stroke}
              strokeWidth={style.width}
            />
            <text
              y={3.5}
              textAnchor="middle"
              className="font-mono-tight"
              fill={style.text}
              style={{ fontSize: "0.625rem", fontWeight: 600 }}
            >
              {bridges[p.root].name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
