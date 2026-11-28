/**
 * The marks that say what a port is, shared by the diagram and its key so
 * the two cannot drift apart.
 *
 * Role is the shape and state is how full it is:
 *
 *   root        a triangle, pointing out of the switch toward the root
 *   designated  a disc
 *   alternate   a square
 *
 *   discarding  an outline in amber, empty
 *   learning    the same outline in green, half filled
 *   forwarding  solid green
 *
 * Colors are the site's own tokens, read by the browser, so the figure
 * follows the light and dark themes and high contrast without the code
 * knowing which is on.
 */

import type { Role } from "./rstp";

export const TOKEN = {
  signal: "hsl(var(--brand-signal))",
  amber: "hsl(var(--brand-amber))",
  danger: "hsl(var(--brand-danger))",
  bone: "hsl(var(--brand-bone))",
  boneDim: "hsl(var(--brand-bone-dim))",
  ash: "hsl(var(--brand-ash))",
  iron: "hsl(var(--brand-iron))",
  ground: "hsl(var(--brand-graphite))",
  plate: "hsl(var(--brand-carbon))",
} as const;

/** Outlines centered on the origin, pointing along +x. */
const SHAPE: Record<Exclude<Role, "down">, string> = {
  designated: "M -6.2 0 a 6.2 6.2 0 1 0 12.4 0 a 6.2 6.2 0 1 0 -12.4 0 Z",
  root: "M 9.5 0 L -4.5 -7.2 L -4.5 7.2 Z",
  alternate: "M -5.6 -5.6 H 5.6 V 5.6 H -5.6 Z",
};

interface GlyphProps {
  role: Exclude<Role, "down">;
  /** 0 discarding, 0.5 learning, 1 forwarding. */
  fill: number;
  x: number;
  y: number;
  /** Degrees. Only the triangle cares which way it points. */
  angle?: number;
  opacity?: number;
}

export function PortGlyph({ role, fill, x, y, angle = 0, opacity = 1 }: GlyphProps) {
  const d = SHAPE[role];
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`} opacity={opacity}>
      <path d={d} fill={TOKEN.ground} />
      {fill > 0.02 && <path d={d} fill={TOKEN.signal} transform={`scale(${fill})`} />}
      <path d={d} fill="none" stroke={TOKEN.amber} strokeWidth={1.8} strokeLinejoin="round" opacity={1 - fill} />
      <path d={d} fill="none" stroke={TOKEN.signal} strokeWidth={1.8} strokeLinejoin="round" opacity={fill} />
    </g>
  );
}
