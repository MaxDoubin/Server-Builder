/**
 * Canvas 2D drawing for the TLS 1.3 flights figure.
 *
 * One pure function of the sweep clock: paint(y) draws the whole frame for a
 * given position, so the React side can step, seek, pause and draw the
 * settled frame without the painter keeping any animation state.
 *
 * How a frame reads:
 *
 *   - Two lifelines, client on the left, server on the right, time down.
 *   - Each record is a ribbon from sender to receiver. A plaintext record is
 *     an open outline. A sealed one is filled and hatched, but only along the
 *     wire: the ends beside each lifeline stay open, because the endpoint is
 *     where the key is applied and removed. The solid block at the leading
 *     edge is the record header, which RFC 8446 section 5.2 keeps in the
 *     clear on every record.
 *   - Each lifeline wears a track for every secret its side holds, from the
 *     moment it derives it. A key at the head of the track marks that moment,
 *     and the two sides' keys are cut with the same teeth because they hold
 *     the same value.
 *
 * Colors come from the site's own tokens and are read again when the theme
 * changes, so the figure follows light and dark with the page. The only words
 * are the message and extension names, set in the site's monospace.
 */

import type { FlightMessage, KeyMoment, Protection, Side } from "./handshake";
import { FLIGHT, LADDER_END } from "./handshake";

type Rgb = readonly [number, number, number];

interface Palette {
  ground: Rgb;
  bone: Rgb;
  dim: Rgb;
  ash: Rgb;
  iron: Rgb;
  amber: Rgb;
  signal: Rgb;
}

/* Fallbacks are the dark theme, for a page that does not define the tokens. */
const FALLBACK: Palette = {
  ground: [22, 24, 28],
  bone: [236, 233, 226],
  dim: [196, 190, 180],
  ash: [137, 140, 146],
  iron: [58, 60, 64],
  amber: [255, 168, 20],
  signal: [204, 255, 0],
};

const TOKENS: Record<keyof Palette, string> = {
  ground: "--brand-graphite",
  bone: "--brand-bone",
  dim: "--brand-bone-dim",
  ash: "--brand-ash",
  iron: "--brand-iron",
  amber: "--brand-amber",
  signal: "--brand-signal",
};

function hslToRgb(h: number, s: number, l: number): Rgb {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/** Read one "H S% L%" custom property into rgb, or fall back. */
function readToken(style: CSSStyleDeclaration, name: string, fallback: Rgb): Rgb {
  const parts = style.getPropertyValue(name).trim().split(/[\s,/]+/).map(parseFloat);
  const [h, s, l] = parts;
  if (parts.length < 3 || ![h, s, l].every(Number.isFinite)) return fallback;
  return hslToRgb(h, s, l);
}

function readPalette(el: Element): Palette {
  const style = getComputedStyle(el);
  const out = { ...FALLBACK };
  for (const key of Object.keys(TOKENS) as (keyof Palette)[]) {
    out[key] = readToken(style, TOKENS[key], FALLBACK[key]);
  }
  return out;
}

function rgba(c: Rgb, a: number): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${a < 0 ? 0 : a > 1 ? 1 : a})`;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smooth(v: number): number {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
}

/* Layout, in design pixels. The canvas scales these with the reader's text size. */
const TOP = 112;
const BOTTOM = 30;
export const DESIGN_HEIGHT = TOP + LADDER_END + BOTTOM;
const TAPE = 9;
const HEADER_LEN = 7;
const TRACK = 4;
const TRACK_GAP = 1.5;
const RAIL_OUTER = 2.5 + 2 * TRACK + TRACK_GAP + 1;
const KEY_GAP = 6;
const KEY_LEN = 36;
const GUTTER = 8;
const MAX_SPAN = 560;
const NAME_PX = 12;
const EXT_PX = 11;
const LINE = 16;

/* The same teeth on both sides of a phase: that is what "same secret" looks like. */
const TEETH: Record<KeyMoment["phase"], readonly number[]> = {
  handshake: [5, 2, 6, 3, 5, 2],
  application: [3, 6, 2, 5, 1, 6],
};

export interface Ladder {
  /** Height in CSS pixels at the given text scale. */
  heightFor(scale: number): number;
  resize(cssWidth: number, dpr: number, scale: number, fontFamily: string): void;
  /** Re-read the site's color tokens (the theme changed). */
  readTheme(): void;
  /** Draw the whole frame for the sweep at clock position y. */
  paint(y: number): void;
}

export function createLadder(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  messages: FlightMessage[],
  moments: KeyMoment[],
): Ladder {
  let palette = readPalette(canvas);
  let width = 0;
  let dpr = 1;
  let scale = 1;
  let family = "monospace";
  let xClient = 0;
  let xServer = 0;

  function tint(p: Protection): Rgb {
    return p === "handshake" ? palette.amber : p === "application" ? palette.signal : palette.bone;
  }

  function railX(side: Side): number {
    return side === "client" ? xClient : xServer;
  }

  /** Outward from a lifeline: left for the client, right for the server. */
  function outward(side: Side): number {
    return side === "client" ? -1 : 1;
  }

  function resize(cssWidth: number, ratio: number, textScale: number, fontFamily: string): void {
    dpr = ratio;
    scale = textScale;
    family = fontFamily;
    // Everything below is drawn in design pixels, so the layout width is the
    // CSS width divided by the text scale.
    width = cssWidth / scale;
    const edge = RAIL_OUTER + KEY_GAP + KEY_LEN + GUTTER;
    const span = Math.min(MAX_SPAN, Math.max(120, width - 2 * edge));
    xClient = (width - span) / 2;
    xServer = xClient + span;
  }

  /** Stroke a rounded rectangle; roundRect is missing from older browsers. */
  function outline(x: number, y: number, w: number, h: number, r: number): void {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
    ctx.stroke();
  }

  function drawEndpoints(): void {
    const line = rgba(palette.bone, 0.9);
    ctx.lineWidth = 1.3;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = line;

    // The client: a screen on its base.
    const cx = xClient;
    outline(cx - 14, 16, 28, 19, 2);
    ctx.beginPath();
    ctx.moveTo(cx - 19, 40);
    ctx.lineTo(cx + 19, 40);
    ctx.stroke();

    // The server: one rack unit, drive bays and a power lamp.
    const sx = xServer;
    outline(sx - 21, 21, 42, 16, 1.5);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(palette.bone, 0.55);
    for (let i = 0; i < 4; i += 1) {
      ctx.strokeRect(sx - 17 + i * 8, 25, 5.5, 8);
    }
    ctx.fillStyle = rgba(palette.bone, 0.9);
    ctx.beginPath();
    ctx.arc(sx + 16, 29, 1.2, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawLifelines(): void {
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(palette.ash, 0.55);
    for (const x of [xClient, xServer]) {
      ctx.beginPath();
      ctx.moveTo(x, 50);
      ctx.lineTo(x, DESIGN_HEIGHT - 12);
      ctx.stroke();
    }
  }

  /** The pencil line of every record, so the course is known before it is inked. */
  function drawGuides(): void {
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(palette.iron, 0.9);
    ctx.setLineDash([2, 5]);
    for (const m of messages) {
      const [x0, x1] = ends(m);
      ctx.beginPath();
      ctx.moveTo(x0, TOP + m.sent);
      ctx.lineTo(x1, TOP + m.arrives);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  function ends(m: FlightMessage): [number, number] {
    return m.from === "client" ? [xClient, xServer] : [xServer, xClient];
  }

  function drawTracks(y: number): void {
    for (const k of moments) {
      if (y < k.at) continue;
      const side = railX(k.side);
      const dir = outward(k.side);
      const slot = k.phase === "handshake" ? 0 : 1;
      const color = k.phase === "handshake" ? palette.amber : palette.signal;
      const x0 = side + dir * (2.5 + slot * (TRACK + TRACK_GAP));
      const top = TOP + k.at;
      const bottom = TOP + Math.min(y, k.until);
      ctx.fillStyle = rgba(color, 0.92);
      ctx.fillRect(dir > 0 ? x0 : x0 - TRACK, top, TRACK, bottom - top);
      if (y >= k.until) {
        // The side is done with this secret: close the track with a cap.
        ctx.fillRect(dir > 0 ? x0 - 0.5 : x0 - TRACK - 0.5, bottom - 1.5, TRACK + 1, 1.5);
      }
    }
  }

  function drawKey(
    side: Side,
    atY: number,
    phase: KeyMoment["phase"],
    reveal: number,
    emphasis: number,
  ): void {
    if (reveal <= 0) return;
    const color = phase === "handshake" ? palette.amber : palette.signal;
    const dir = outward(side);
    const x0 = railX(side) + dir * (RAIL_OUTER + KEY_GAP);
    const y = TOP + atY;
    const bowR = 4.6;
    const alpha = 0.82 + 0.18 * emphasis;
    ctx.save();
    ctx.globalAlpha = smooth(reveal);
    ctx.strokeStyle = rgba(color, alpha);
    ctx.fillStyle = rgba(color, alpha);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x0 + dir * bowR, y, bowR, 0, Math.PI * 2);
    ctx.stroke();
    // The blade grows outward, tooth by tooth, as the secret settles.
    const teeth = TEETH[phase];
    const bladeStart = x0 + dir * (bowR * 2);
    const bladeLen = KEY_LEN - bowR * 2;
    const grown = smooth((reveal - 0.15) / 0.85) * bladeLen;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(bladeStart, y);
    ctx.lineTo(bladeStart + dir * grown, y);
    ctx.stroke();
    const pitch = (bladeLen - 5) / teeth.length;
    for (let i = 0; i < teeth.length; i += 1) {
      const along = 3 + i * pitch;
      if (along + 2 > grown) break;
      const tx = bladeStart + dir * along;
      ctx.fillRect(dir > 0 ? tx : tx - 2.4, y, 2.4, 1.5 + teeth[i] * 1.05);
    }
    ctx.restore();
  }

  /** A ring that opens once around a key when both sides hold the same secret. */
  function drawRing(side: Side, atY: number, phase: KeyMoment["phase"], t: number): void {
    if (t <= 0 || t >= 1) return;
    const color = phase === "handshake" ? palette.amber : palette.signal;
    const dir = outward(side);
    const x = railX(side) + dir * (RAIL_OUTER + KEY_GAP + 4.6);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(color, 0.7 * (1 - smooth(t)));
    ctx.beginPath();
    ctx.arc(x, TOP + atY, 7 + 11 * smooth(t), 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawKeys(y: number): void {
    for (const k of moments) {
      const since = y - k.at;
      // The two sides' keys light together when the later of the two arrives.
      const peer = moments.find((o) => o.phase === k.phase && o.side !== k.side);
      const both = peer ? Math.max(k.at, peer.at) : k.at;
      const emphasis = peer && y >= both ? 1 - smooth((y - both - 24) / 40) : 0;
      drawKey(k.side, k.at, k.phase, since / 30, emphasis);
      if (peer && k.at >= peer.at) {
        // Draw the ring once per pair, from the later side, around both keys.
        const t = (y - both) / 46;
        drawRing(k.side, k.at, k.phase, t);
        drawRing(peer.side, peer.at, k.phase, t);
      }
    }
  }

  function drawRibbon(m: FlightMessage, y: number): void {
    const progress = clamp01((y - m.sent) / FLIGHT);
    if (progress <= 0) return;
    const [x0, x1] = ends(m);
    const y0 = TOP + m.sent;
    const y1 = TOP + m.arrives;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const full = Math.hypot(dx, dy);
    const ux = dx / full;
    const uy = dy / full;
    const nx = -uy;
    const ny = ux;
    const len = full * progress;
    const half = TAPE / 2;
    const color = tint(m.protection);
    const sealed = m.protection !== "plain";

    const px = (s: number, n: number): number => x0 + ux * s + nx * n;
    const py = (s: number, n: number): number => y0 + uy * s + ny * n;

    ctx.beginPath();
    ctx.moveTo(px(0, -half), py(0, -half));
    ctx.lineTo(px(len, -half), py(len, -half));
    ctx.lineTo(px(len, half), py(len, half));
    ctx.lineTo(px(0, half), py(0, half));
    ctx.closePath();
    if (sealed) {
      ctx.fillStyle = rgba(color, 0.14);
      ctx.fill();
    }

    if (sealed) {
      // Hatch only along the wire: open at both ends, where the key is applied.
      const flip = m.protection === "application" ? -1 : 1;
      const pitch = 4.2;
      ctx.lineWidth = 1;
      for (let s = pitch; s < len - HEADER_LEN * 0.5; s += pitch) {
        const f = s / full;
        const env = smooth((f - 0.05) / 0.12) * (1 - smooth((f - 0.83) / 0.12));
        if (env <= 0.02) continue;
        ctx.strokeStyle = rgba(color, 0.85 * env);
        ctx.beginPath();
        ctx.moveTo(px(s - flip * half, -half), py(s - flip * half, -half));
        ctx.lineTo(px(s + flip * half, half), py(s + flip * half, half));
        ctx.stroke();
      }
    } else {
      // Plaintext: the content is there to be read, so it is drawn as lines.
      ctx.strokeStyle = rgba(color, 0.5);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(px(0, 0), py(0, 0));
      ctx.lineTo(px(len, 0), py(len, 0));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.beginPath();
    ctx.moveTo(px(0, -half), py(0, -half));
    ctx.lineTo(px(len, -half), py(len, -half));
    ctx.moveTo(px(0, half), py(0, half));
    ctx.lineTo(px(len, half), py(len, half));
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = rgba(color, sealed ? 0.95 : 0.9);
    ctx.stroke();

    // The record header at the leading edge: always plaintext, always solid.
    const head = Math.min(HEADER_LEN, len);
    const hh = half + 2;
    ctx.beginPath();
    ctx.moveTo(px(len - head, -hh), py(len - head, -hh));
    ctx.lineTo(px(len, -hh), py(len, -hh));
    ctx.lineTo(px(len, hh), py(len, hh));
    ctx.lineTo(px(len - head, hh), py(len - head, hh));
    ctx.closePath();
    ctx.fillStyle = rgba(color, 1);
    ctx.fill();
  }

  function drawLabel(m: FlightMessage, y: number): void {
    const a = smooth((y - m.sent) / 20);
    if (a <= 0) return;
    const fromClient = m.from === "client";
    const x = (fromClient ? xClient + 15 : xServer - 15);
    ctx.textAlign = fromClient ? "left" : "right";
    ctx.textBaseline = "alphabetic";
    const rows = m.extensions.length;
    // The last row sits just above the ribbon; the name is the top row.
    const base = TOP + m.sent - TAPE / 2 - 7;
    const nameY = base - rows * LINE;
    ctx.font = `500 ${NAME_PX}px ${family}`;
    ctx.fillStyle = rgba(palette.bone, a);
    ctx.fillText(m.name, x, nameY);
    ctx.font = `400 ${EXT_PX}px ${family}`;
    ctx.fillStyle = rgba(palette.dim, 0.82 * a);
    m.extensions.forEach((ext, i) => {
      const text = ext.bytes === undefined ? ext.name : `${ext.name}  ${ext.bytes} bytes`;
      ctx.fillText(text, x, nameY + (i + 1) * LINE);
    });
  }

  function paint(y: number): void {
    if (width <= 0) return;
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    ctx.clearRect(0, 0, width, DESIGN_HEIGHT);
    ctx.fillStyle = rgba(palette.ground, 1);
    ctx.fillRect(0, 0, width, DESIGN_HEIGHT);

    drawLifelines();
    drawGuides();
    drawEndpoints();
    drawTracks(y);
    for (const m of messages) drawRibbon(m, y);
    drawKeys(y);
    for (const m of messages) drawLabel(m, y);
  }

  return {
    heightFor: (textScale) => Math.round(DESIGN_HEIGHT * textScale),
    resize,
    readTheme: () => {
      palette = readPalette(canvas);
    },
    paint,
  };
}
