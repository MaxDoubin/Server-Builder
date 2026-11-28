/**
 * Scene one: two routers on a link.
 *
 * Each router has a column of its seven neighbor states with a marker that
 * slides down it, and a row of LSA slots for its database. Packets cross the
 * link in two lanes, one per direction, and come out of one router and go
 * into the other, which is why the routers are drawn last. Cause comes
 * before effect: a card lands, the router rings once, then the marker moves.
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

const PULSE = 0.6;
const LINK_UP_FADE = 0.9;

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
      const { ctx } = s;
      const { narrow } = s;
      const margin = narrow ? 8 : 24;
      const railOff = 5;
      const labelGap = 11;
      const colW = railOff + labelGap + s.fs * 0.62 * 8;
      const card = cardSize(s);
      const laneDy = card.h / 2 + 3;
      const boxW = narrow ? 46 : 62;
      const boxH = 2 * laneDy + card.h;
      const x1 = margin + colW + (narrow ? 6 : 36) + boxW / 2;
      const xs = [x1, s.w - x1];
      const rowH = narrow ? 25 : 28;
      const ladderTop = (s.h - 6 * rowH) / 2;
      const clusterH = boxH + 44;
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
      scene.routers.forEach((_, r) => {
        const left = r === 0;
        const railX = left ? margin + railOff : s.w - margin - railOff;
        const labelX = left ? railX + labelGap : railX - labelGap;
        const pos = markerPos(r, t);
        const yAt = (i: number) => ladderTop + i * rowH;

        ctx.beginPath();
        ctx.moveTo(railX, yAt(0));
        ctx.lineTo(railX, yAt(6));
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(s, "iron");
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(railX, yAt(0));
        ctx.lineTo(railX, yAt(pos));
        ctx.lineWidth = 2;
        ctx.strokeStyle = color(s, "accent", 0.9);
        ctx.stroke();

        ctx.textAlign = left ? "left" : "right";
        ctx.textBaseline = "middle";
        NEIGHBOR_STATES.forEach((state, i) => {
          const near = clamp01(1 - Math.abs(pos - i));
          const passed = i < pos - 0.001;
          const current = near > 0.5;
          ctx.beginPath();
          ctx.arc(railX, yAt(i), 3, 0, Math.PI * 2);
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
          ctx.font = font(s, s.fs, current ? 600 : 400);
          ctx.fillStyle = color(s, current ? "ink" : passed ? "dim" : "ash", current ? 1 : passed ? 0.8 : 0.7);
          ctx.fillText(state, labelX, yAt(i) + 0.5);
        });

        // The marker: where this router is right now.
        const y = yAt(pos);
        ctx.beginPath();
        ctx.arc(railX, y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = color(s, "accent");
        ctx.fill();
        ctx.beginPath();
        ctx.arc(railX, y, 9, 0, Math.PI * 2);
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(s, "accent", 0.35);
        ctx.stroke();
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

        drawMark(s, r, cx, boxCy - 11, 7, false);
        ctx.font = font(s, s.fs, 600);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = color(s, "ink");
        ctx.fillText(router.name, cx, boxCy + 15);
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
        const slotW = narrow ? 8 : 10;
        const slotH = narrow ? 12 : 14;
        const slotGap = narrow ? 3 : 4;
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
