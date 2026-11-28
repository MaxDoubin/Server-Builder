/**
 * Drawing pieces shared by both scenes: the palette, easing, router marks and
 * the packet card.
 *
 * Colors come from the site's own --brand-* tokens, read off the canvas, so the
 * figure follows the light and dark themes and the high-contrast setting
 * instead of carrying a palette of its own. Everything is drawn in ink on the
 * plate; the one accent (the signal color) is spent on what the figure is
 * about: where an adjacency is, and what is happening right now.
 */

import type { Payload, PacketKind } from "./adjacency";

export type Tone = "ink" | "dim" | "ash" | "iron" | "accent" | "plate" | "ground";

/** token name and the dark-theme value, used if the canvas is outside the page. */
const TOKENS: Record<Tone, [string, string]> = {
  ink: ["--brand-bone", "40 16% 92%"],
  dim: ["--brand-bone-dim", "40 10% 72%"],
  ash: ["--brand-ash", "220 5% 56%"],
  iron: ["--brand-iron", "220 6% 22%"],
  accent: ["--brand-signal", "72 100% 50%"],
  plate: ["--brand-graphite", "220 10% 9%"],
  ground: ["--brand-void", "220 14% 2%"],
};

export type Palette = Record<Tone, string>;

export function readPalette(el: Element): Palette {
  const style = getComputedStyle(el);
  const out = {} as Palette;
  for (const tone of Object.keys(TOKENS) as Tone[]) {
    const [name, fallback] = TOKENS[tone];
    out[tone] = style.getPropertyValue(name).trim() || fallback;
  }
  return out;
}

/** Everything a scene painter needs to know about the canvas it draws on. */
export interface Surface {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  narrow: boolean;
  /** Drawing scale: small on a phone, a little larger where there is room. */
  u: number;
  /** Base text size in px: follows the reader's root font size. */
  fs: number;
  family: string;
  palette: Palette;
}

export function color(s: Surface, tone: Tone, alpha = 1): string {
  return `hsl(${s.palette[tone]} / ${alpha})`;
}

export function font(s: Surface, px: number, weight = 400): string {
  return `${weight} ${px}px ${s.family}`;
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
export const easeInOut = (x: number) => {
  const v = clamp01(x);
  return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
};
export const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
/** Mostly linear with soft ends: a packet on a wire, not a slide in a deck. */
export const wire = (x: number) => {
  const v = clamp01(x);
  return 0.55 * v + 0.45 * (0.5 - 0.5 * Math.cos(Math.PI * v));
};

/** Rounded rectangle path. Path2D.roundRect is too new to rely on. */
export function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * A router's mark: a circle, square, triangle or diamond. It is how a Hello's
 * neighbor list can name a router without a word on the packet.
 */
export function drawMark(s: Surface, index: number, x: number, y: number, r: number, filled: boolean, tone: Tone = "ink") {
  const { ctx } = s;
  ctx.beginPath();
  switch (index % 4) {
    case 0:
      ctx.arc(x, y, r, 0, Math.PI * 2);
      break;
    case 1:
      ctx.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
      break;
    case 2:
      ctx.moveTo(x, y - r * 1.05);
      ctx.lineTo(x + r * 1.05, y + r * 0.8);
      ctx.lineTo(x - r * 1.05, y + r * 0.8);
      ctx.closePath();
      break;
    default:
      ctx.moveTo(x, y - r * 1.15);
      ctx.lineTo(x + r * 1.15, y);
      ctx.lineTo(x, y + r * 1.15);
      ctx.lineTo(x - r * 1.15, y);
      ctx.closePath();
  }
  if (filled) {
    ctx.fillStyle = color(s, tone);
    ctx.fill();
  } else {
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = color(s, tone);
    ctx.stroke();
  }
}

export function cardSize(s: Surface): { w: number; h: number } {
  return { w: Math.round(64 * s.u), h: Math.round(32 * s.u) };
}

/**
 * A packet, centered on (cx, cy). The name is the packet type. Below it is
 * what it carries, in the same slots the databases use: headers as outlines,
 * requests dashed, full LSAs solid, a Hello's neighbor list as router marks
 * and its DR and BDR fields as a heavy and a light box.
 */
export function drawCard(s: Surface, kind: PacketKind, payload: Payload, cx: number, cy: number) {
  const { ctx, u } = s;
  const { w, h } = cardSize(s);
  const left = cx - w / 2;
  const top = cy - h / 2;
  const right = left + w;
  const rowTwo = top + h - 9 * u;
  /** LSA slots in a card line up with the slots of the databases. */
  const pitch = 9 * u;

  roundedRect(ctx, left, top, w, h, 5 * u);
  ctx.fillStyle = color(s, "plate");
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = color(s, "dim", 0.85);
  ctx.stroke();

  ctx.font = font(s, s.fs - 0.5, 600);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color(s, "ink");
  ctx.fillText(kind, left + 6 * u, top + 9.5 * u);

  if (payload.bits) {
    // I, M and MS, left to right: filled when set.
    payload.bits.forEach((set, i) => {
      const x = right - 25 * u + i * 7 * u;
      ctx.beginPath();
      ctx.rect(x, top + 7 * u, 5 * u, 5 * u);
      if (set) {
        ctx.fillStyle = color(s, "ink");
        ctx.fill();
      } else {
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(s, "dim");
        ctx.stroke();
      }
    });
  }

  if (kind === "Hello") {
    const seen = payload.seen.slice(0, 3);
    if (seen.length === 0) {
      ctx.beginPath();
      ctx.setLineDash([1.5, 2.5]);
      ctx.arc(left + 8 * u, rowTwo, 3 * u, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = color(s, "dim");
      ctx.stroke();
      ctx.setLineDash([]);
    }
    seen.forEach((router, i) => drawMark(s, router, left + 8 * u + i * pitch, rowTwo, 2.6 * u, true));
    // DR then BDR: a heavy box and a light one, empty while they read 0.0.0.0.
    ([
      [payload.dr, right - 21 * u, 1.8],
      [payload.bdr, right - 8 * u, 1],
    ] as const).forEach(([router, x, weight]) => {
      ctx.beginPath();
      ctx.rect(x - 4.5 * u, rowTwo - 4.5 * u, 9 * u, 9 * u);
      ctx.lineWidth = weight;
      ctx.strokeStyle = color(s, weight > 1 ? "accent" : "dim");
      ctx.stroke();
      if (router >= 0) drawMark(s, router, x, rowTwo, 2.2 * u, true);
    });
  } else if (payload.lsas) {
    for (const lsa of payload.lsas) {
      const x = left + 6 * u + lsa * pitch;
      ctx.beginPath();
      ctx.rect(x, rowTwo - 4.5 * u, 6.5 * u, 9 * u);
      if (kind === "LSU") {
        ctx.fillStyle = color(s, "dim");
        ctx.fill();
      } else {
        if (kind === "LSR") ctx.setLineDash([2, 1.5]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(s, kind === "LSR" ? "accent" : "ink");
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }
}
