/**
 * Scene one: two routers on a link.
 *
 * Each router has its seven neighbor states in a ladder with a marker that
 * slides along it, and a row of LSA slots for its database. Packets cross the
 * link in two lanes, one per direction, and come out of one router and go
 * into the other, which is why the routers are drawn last. Cause comes
 * before effect: a card lands, the router rings once, then the marker moves.
 *
 * Where there is room the ladders stand in a column beside each router. On a
 * phone there is not, so they lie along the top and bottom instead and the
 * routers get the whole width between them for the link.
 *
 * Every number here is read off the scene, which the simulation built from
 * the RFC's rules, so nothing in the drawing is scripted separately from
 * the protocol.
 */

import { NEIGHBOR_STATES, type LsdbEvent, type Scene } from "./adjacency";
import {
  cardSize,
  clamp01,
  color,
  drawCard,
  drawMark,
  easeInOut,
  easeOut,
  font,
  lerp,
  roundedRect,
  wire,
  type Surface,
} from "./primitives";

interface Sweep {
  t: number;
  from: number;
  to: number;
}

interface Point {
  x: number;
  y: number;
}

/** One router's ladder: where each station is, and where its name is written. */
interface Ladder {
  stations: Point[];
  labels: Point[];
  align: CanvasTextAlign;
  labelFont: number;
  /** Where the router's mark goes, when the ladder is not beside the router. */
  tag: Point | null;
}

const PULSE = 0.6;
const LINK_UP_FADE = 0.9;
/** Monospace advance as a fraction of the font size. */
const ADVANCE = 0.6;
const LONGEST_STATE = Math.max(...NEIGHBOR_STATES.map((n) => n.length));
const TOTAL_CHARS = NEIGHBOR_STATES.reduce((n, state) => n + state.length, 0);

/** Ladders in a column beside each router, for a canvas with room. */
function columnLadders(s: Surface, margin: number): Ladder[] {
  const rowH = Math.round(26 * s.u);
  const top = (s.h - 6 * rowH) / 2;
  return [0, 1].map((r) => {
    const rail = r === 0 ? margin + 5 : s.w - margin - 5;
    const labelX = r === 0 ? rail + 11 : rail - 11;
    return {
      stations: NEIGHBOR_STATES.map((_, i) => ({ x: rail, y: top + i * rowH })),
      labels: NEIGHBOR_STATES.map((_, i) => ({ x: labelX, y: top + i * rowH + 0.5 })),
      align: r === 0 ? "left" : "right",
      labelFont: s.fs,
      tag: null,
    };
  });
}

/** Ladders along the top and bottom edge, for a phone. */
function stripLadders(s: Surface, margin: number): Ladder[] {
  const start = margin + 20;
  const avail = s.w - margin - start;
  // Shrink the type, to no less than 10px, before the labels run together.
  const labelFont = Math.max(10, Math.min(s.fs, Math.floor((avail - 6 * 6) / (TOTAL_CHARS * ADVANCE))));
  const widths = NEIGHBOR_STATES.map((n) => n.length * ADVANCE * labelFont);
  const gap = (avail - widths.reduce((a, b) => a + b, 0)) / 6;
  let cursor = start;
  const centers = widths.map((w) => {
    const c = cursor + w / 2;
    cursor += w + gap;
    return c;
  });
  return [0, 1].map((r) => {
    const rail = r === 0 ? 26 : s.h - 26;
    const labelY = r === 0 ? rail + 16 : rail - 16;
    return {
      stations: centers.map((x) => ({ x, y: rail })),
      labels: centers.map((x) => ({ x, y: labelY })),
      align: "center",
      labelFont,
      tag: { x: margin + 7, y: rail },
    };
  });
}

export function createLinkPainter(scene: Scene) {
  // Consecutive moves at one instant (Down, Init, 2-Way, ExStart for a single
  // Hello) are one sweep of the marker, not four stops.
  const sweeps: Sweep[][] = scene.routers.map(() => []);
  const at = scene.routers.map(() => 0);
  for (const move of scene.moves) {
    const to = NEIGHBOR_STATES.indexOf(move.to);
    const list = sweeps[move.router];
    const last = list[list.length - 1];
    if (last && last.t === move.t) last.to = to;
    else list.push({ t: move.t, from: at[move.router], to });
    at[move.router] = to;
  }
  const fullTimes = scene.moves.filter((m) => m.to === "Full").map((m) => m.t);
  const linkUpAt = fullTimes.length === scene.routers.length ? Math.max(...fullTimes) : Infinity;
  const lsdbBy: LsdbEvent[][] = scene.routers.map((_, r) => scene.lsdb.filter((e) => e.router === r));

  const markerPos = (router: number, t: number): number => {
    let pos = 0;
    for (const sweep of sweeps[router]) {
      if (sweep.t > t) break;
      const duration = 0.3 + 0.16 * Math.abs(sweep.to - sweep.from);
      pos = lerp(sweep.from, sweep.to, easeInOut((t - sweep.t) / duration));
    }
    return pos;
  };

  return {
    draw(s: Surface, t: number) {
      const { ctx, narrow, u } = s;
      const margin = narrow ? 8 : 24;
      const card = cardSize(s);
      const laneDy = card.h / 2 + 3 * u;
      // Wider than the cards, so a card that is inside a router is hidden.
      const boxW = card.w + 2;
      const boxH = 2 * laneDy + card.h;
      const ladders = narrow ? stripLadders(s, margin) : columnLadders(s, margin);
      const reach = narrow ? margin + boxW / 2 + 4 : margin + 5 + 11 + s.fs * ADVANCE * LONGEST_STATE + 36 + boxW / 2;
      const xs = [reach, s.w - reach];
      const clusterH = boxH + 46;
      const boxCy = s.h / 2 - clusterH / 2 + boxH / 2;
      const laneY = [boxCy - laneDy, boxCy + laneDy];
      const idY = boxCy + boxH / 2 + 15;
      const lsdbY = idY + 18;
      const up = clamp01((t - linkUpAt) / LINK_UP_FADE);

      // Lanes. When both routers are Full the link takes the accent.
      ctx.lineCap = "round";
      for (const y of laneY) {
        ctx.beginPath();
        ctx.moveTo(xs[0] + boxW / 2, y);
        ctx.lineTo(xs[1] - boxW / 2, y);
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(s, "iron");
        ctx.stroke();
        if (up > 0) {
          ctx.lineWidth = 2;
          ctx.strokeStyle = color(s, "accent", 0.9 * easeOut(up));
          ctx.stroke();
        }
      }

      // Ladders.
      ladders.forEach((ladder, r) => {
        const pos = markerPos(r, t);
        const lower = Math.min(Math.floor(pos), 5);
        const marker = {
          x: lerp(ladder.stations[lower].x, ladder.stations[lower + 1].x, pos - lower),
          y: lerp(ladder.stations[lower].y, ladder.stations[lower + 1].y, pos - lower),
        };
        const first = ladder.stations[0];
        const last = ladder.stations[6];

        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        ctx.lineTo(last.x, last.y);
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(s, "iron");
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        ctx.lineTo(marker.x, marker.y);
        ctx.lineWidth = 2;
        ctx.strokeStyle = color(s, "accent", 0.9);
        ctx.stroke();

        ctx.textAlign = ladder.align;
        ctx.textBaseline = "middle";
        NEIGHBOR_STATES.forEach((state, i) => {
          const near = clamp01(1 - Math.abs(pos - i));
          const passed = i < pos - 0.001;
          const current = near > 0.5;
          const dot = ladder.stations[i];
          ctx.beginPath();
          ctx.arc(dot.x, dot.y, 3, 0, Math.PI * 2);
          if (passed || current) {
            ctx.fillStyle = color(s, current ? "accent" : "dim", 0.9);
            ctx.fill();
          } else {
            ctx.fillStyle = color(s, "ground");
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = color(s, "iron");
            ctx.stroke();
          }
          ctx.font = font(s, ladder.labelFont, current ? 600 : 400);
          ctx.fillStyle = color(s, current ? "ink" : passed ? "dim" : "ash", current ? 1 : passed ? 0.8 : 0.7);
          ctx.fillText(state, ladder.labels[i].x, ladder.labels[i].y);
        });

        // The marker: where this router is right now.
        ctx.beginPath();
        ctx.arc(marker.x, marker.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = color(s, "accent");
        ctx.fill();
        ctx.beginPath();
        ctx.arc(marker.x, marker.y, 9, 0, Math.PI * 2);
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(s, "accent", 0.35);
        ctx.stroke();

        // Along a strip, the router's mark says which router it belongs to.
        if (ladder.tag) drawMark(s, r, ladder.tag.x, ladder.tag.y, 5, false, "dim");
      });

      // Packets in flight, under the routers so they leave and enter by the ports.
      for (const packet of scene.packets) {
        const hop = packet.hops[0];
        if (t < packet.sent || t > hop.arrive) continue;
        const f = wire((t - packet.sent) / (hop.arrive - packet.sent));
        if (f > 0.985) continue;
        const dir = packet.from === 0 ? 1 : -1;
        const cx = lerp(xs[packet.from], xs[hop.to], f);
        const cy = laneY[packet.from];
        const trail = ctx.createLinearGradient(cx - dir * 40, 0, cx, 0);
        trail.addColorStop(0, color(s, "dim", 0));
        trail.addColorStop(1, color(s, "dim", 0.45));
        ctx.beginPath();
        ctx.moveTo(cx - dir * 40, cy);
        ctx.lineTo(cx, cy);
        ctx.lineWidth = 2;
        ctx.strokeStyle = trail;
        ctx.stroke();
        drawCard(s, packet.kind, packet.payload, cx, cy);
      }

      // Routers.
      scene.routers.forEach((router, r) => {
        const cx = xs[r];
        roundedRect(ctx, cx - boxW / 2, boxCy - boxH / 2, boxW, boxH, 7);
        ctx.fillStyle = color(s, "plate");
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(s, "dim", 0.9);
        ctx.stroke();

        drawMark(s, r, cx, boxCy - 11 * u, 7 * u, false);
        ctx.font = font(s, s.fs, 600);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = color(s, "ink");
        ctx.fillText(router.name, cx, boxCy + 15 * u);
        ctx.font = font(s, s.fs - 1);
        ctx.fillStyle = color(s, "ash");
        ctx.fillText(router.id, cx, idY);

        // Ports on the side facing the link, lit once the adjacency is Full.
        const edge = r === 0 ? cx + boxW / 2 : cx - boxW / 2;
        for (const y of laneY) {
          ctx.beginPath();
          ctx.rect(edge - 1.5, y - 4, 3, 8);
          ctx.fillStyle = up > 0 ? color(s, "accent", 0.9 * easeOut(up)) : color(s, "iron");
          ctx.fill();
        }

        // Pulse once as each packet lands.
        for (const packet of scene.packets) {
          const hop = packet.hops[0];
          if (hop.to !== r) continue;
          const age = (t - hop.arrive) / PULSE;
          if (age < 0 || age > 1) continue;
          const grow = 2 + 8 * easeOut(age);
          roundedRect(ctx, cx - boxW / 2 - grow, boxCy - boxH / 2 - grow, boxW + grow * 2, boxH + grow * 2, 7 + grow);
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = color(s, "accent", 0.55 * (1 - age));
          ctx.stroke();
        }

        // The database: one slot per LSA.
        const slotW = Math.round(10 * u);
        const slotH = Math.round(14 * u);
        const slotGap = Math.round(4 * u);
        const rowW = scene.lsaCount * slotW + (scene.lsaCount - 1) * slotGap;
        for (let lsa = 0; lsa < scene.lsaCount; lsa++) {
          let status = scene.initialLsdb[r][lsa];
          let since = Infinity;
          for (const event of lsdbBy[r]) {
            if (event.lsa === lsa && event.t <= t) {
              status = event.status;
              since = t - event.t;
            }
          }
          const x = cx - rowW / 2 + lsa * (slotW + slotGap);
          const pop = status === "held" && since < 0.45 ? 1 + 0.3 * (1 - easeOut(since / 0.45)) : 1;
          const w = slotW * pop;
          const h = slotH * pop;
          roundedRect(ctx, x + (slotW - w) / 2, lsdbY - h / 2, w, h, 2);
          if (status === "held") {
            ctx.fillStyle = color(s, "dim", 0.9);
            ctx.fill();
          } else if (status === "requested") {
            ctx.setLineDash([2, 2]);
            ctx.lineWidth = 1.2;
            ctx.strokeStyle = color(s, "accent", clamp01(since / 0.3));
            ctx.stroke();
            ctx.setLineDash([]);
          } else {
            ctx.lineWidth = 1;
            ctx.strokeStyle = color(s, "iron");
            ctx.stroke();
          }
        }
      });
    },
  };
}
