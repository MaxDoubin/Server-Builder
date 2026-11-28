/**
 * Scene two: four routers on one segment.
 *
 * The routers sit on a bus, which is where the Hellos travel: a Hello is
 * multicast, so it goes down the sender's stub, along the bus and up into every
 * other router. Above them is the logical picture, an arc for each pair of
 * routers, drawn as two halves because each router keeps its own state for
 * its neighbor. A half is a dotted line at Init, thin at 2-Way, marching
 * dashes while the adjacency forms, and a heavy accent line at Full. The end
 * state is the point of the figure: five heavy arcs, all touching the DR or
 * the BDR, and one thin one between the routers that are neither.
 */

import { BUS_HOP, BUS_STUB, type Move, type NeighborState, type Role, type RoleEvent, type Scene } from "./adjacency";
import { cardSize, clamp01, color, drawCard, drawMark, easeInOut, easeOut, font, lerp, roundedRect, type Surface } from "./primitives";

const ARC_STEPS = 24;
const LABEL_FADE = 0.3;
const ROLE_FADE = 0.3;
const RING_IN = 0.5;
const SHOWN_AS_LABEL = new Set<NeighborState>(["2-Way", "ExStart", "Exchange", "Loading", "Full"]);

interface HalfState {
  state: NeighborState;
  since: number;
}

function stateAt(moves: Move[], t: number): HalfState {
  let out: HalfState = { state: "Down", since: 0 };
  for (const move of moves) {
    if (move.t > t) break;
    out = { state: move.to, since: move.t };
  }
  return out;
}

export function createSegmentPainter(scene: Scene) {
  const n = scene.routers.length;
  const movesBy: Move[][][] = Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, p) => scene.moves.filter((m) => m.router === r && m.peer === p)),
  );
  const rolesBy: RoleEvent[][] = scene.routers.map((_, r) => scene.roles.filter((e) => e.router === r));

  const roleAt = (r: number, t: number) => {
    let role: Role | null = null;
    let prev: Role | null = null;
    let since = -Infinity;
    for (const event of rolesBy[r]) {
      if (event.t > t) break;
      prev = role;
      role = event.role;
      since = event.t;
    }
    return { role, prev, since };
  };

  return {
    draw(s: Surface, t: number) {
      const { ctx, narrow, u } = s;
      const card = cardSize(s);
      const margin = narrow ? 14 : 40;
      // Wider than the cards, so a Hello that is going into a router is hidden.
      const boxW = card.w + 2;
      const boxH = Math.round(36 * u);
      const gap = (s.w - 2 * margin - boxW) / (n - 1);
      const xs = scene.routers.map((_, i) => margin + boxW / 2 + i * gap);
      const rise = Math.min(0.3 * gap, 46);
      const stub = card.h + 12;
      const labelRoom = 22;
      const content = (n - 1) * rise + labelRoom + boxH + stub + 46;
      const top = (s.h - content) / 2;
      const boxTop = top + (n - 1) * rise + labelRoom;
      const boxBottom = boxTop + boxH;
      const busY = boxBottom + stub;
      const idY = busY + card.h / 2 + 12;
      const roleY = idY + 16;

      // The bus and each router's stub to it.
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(xs[0] - boxW / 2, busY);
      ctx.lineTo(xs[n - 1] + boxW / 2, busY);
      ctx.lineWidth = 3;
      ctx.strokeStyle = color(s, "iron");
      ctx.stroke();
      for (const x of xs) {
        ctx.beginPath();
        ctx.moveTo(x, boxBottom);
        ctx.lineTo(x, busY);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = color(s, "iron");
        ctx.stroke();
      }

      // One arc per pair. Where an arc leaves a router depends on how far it
      // goes, so that the longer arcs enclose the shorter ones and do not cross
      // them at the routers.
      const attach = (router: number, peer: number) => {
        const peers = Array.from({ length: n }, (_, p) => p).filter((p) => p !== router);
        const order = [
          ...peers.filter((p) => p < router).sort((a, b) => a - b),
          ...peers.filter((p) => p > router).sort((a, b) => b - a),
        ];
        return xs[router] + (order.indexOf(peer) - (order.length - 1) / 2) * 7;
      };

      interface Arc {
        pts: { x: number; y: number }[];
        a: HalfState;
        b: HalfState;
        i: number;
        j: number;
      }
      const arcs: Arc[] = [];
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const xa = attach(i, j);
          const xb = attach(j, i);
          const lift = (4 / 3) * rise * (j - i);
          const pts: Arc["pts"] = [];
          for (let k = 0; k <= ARC_STEPS; k++) {
            const u = k / ARC_STEPS;
            const v = 1 - u;
            // Cubic Bezier with both inner control points straight above the ends.
            pts.push({
              x: v * v * v * xa + 3 * v * v * u * xa + 3 * v * u * u * xb + u * u * u * xb,
              y: boxTop - (3 * v * u * u + 3 * v * v * u) * lift,
            });
          }
          arcs.push({ pts, a: stateAt(movesBy[i][j], t), b: stateAt(movesBy[j][i], t), i, j });
        }
      }

      const strokeHalf = (pts: Arc["pts"], state: NeighborState) => {
        if (state === "Down" || pts.length < 2) return;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
        ctx.lineCap = "butt";
        ctx.lineJoin = "round";
        switch (state) {
          case "Init":
            ctx.setLineDash([1.5, 4]);
            ctx.lineWidth = 1;
            ctx.strokeStyle = color(s, "ash", 0.7);
            break;
          case "2-Way":
            ctx.setLineDash([]);
            ctx.lineWidth = 1.2;
            ctx.strokeStyle = color(s, "dim", 0.85);
            break;
          case "ExStart":
            ctx.setLineDash([5, 4]);
            ctx.lineDashOffset = -t * 22;
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = color(s, "dim");
            break;
          case "Full":
            ctx.setLineDash([]);
            ctx.lineWidth = 2.6;
            ctx.strokeStyle = color(s, "accent");
            break;
          default:
            // Exchange and Loading: denser dashes, moving faster, brighter.
            ctx.setLineDash([9, 3]);
            ctx.lineDashOffset = -t * 40;
            ctx.lineWidth = 2;
            ctx.strokeStyle = color(s, "ink");
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
      };

      const half = ARC_STEPS / 2;
      // Full arcs last, so the finished adjacencies sit on top of the rest.
      const ordered = [...arcs].sort((p, q) => Number(p.a.state === "Full") - Number(q.a.state === "Full"));
      for (const arc of ordered) {
        strokeHalf(arc.pts.slice(0, half + 1), arc.a.state);
        strokeHalf(arc.pts.slice(half).reverse(), arc.b.state);
      }

      // A state name where both halves agree, on a knockout of the plate.
      ctx.font = font(s, s.fs - 1, 500);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const arc of arcs) {
        if (arc.a.state !== arc.b.state || !SHOWN_AS_LABEL.has(arc.a.state)) continue;
        const apex = arc.pts[half];
        const fade = clamp01((t - Math.max(arc.a.since, arc.b.since)) / LABEL_FADE);
        const text = arc.a.state;
        const width = ctx.measureText(text).width + 8;
        ctx.globalAlpha = fade;
        ctx.fillStyle = color(s, "ground");
        ctx.fillRect(apex.x - width / 2, apex.y - 17, width, 13);
        ctx.fillStyle = color(s, arc.a.state === "Full" ? "accent" : arc.a.state === "2-Way" ? "dim" : "ink");
        ctx.fillText(text, apex.x, apex.y - 10.5);
        ctx.globalAlpha = 1;
      }

      // Hellos on the bus.
      const stubTop = boxBottom - card.h / 2;
      for (const packet of scene.packets) {
        for (const hop of packet.hops) {
          const elapsed = t - packet.sent;
          const total = hop.arrive - packet.sent;
          if (elapsed < 0 || elapsed > total) continue;
          const dist = Math.abs(hop.to - packet.from);
          const along = BUS_HOP * dist;
          let cx = xs[packet.from];
          let cy = stubTop;
          if (elapsed < BUS_STUB) {
            cy = lerp(stubTop, busY, easeInOut(elapsed / BUS_STUB));
          } else if (elapsed < BUS_STUB + along) {
            cy = busY;
            cx = lerp(xs[packet.from], xs[hop.to], (elapsed - BUS_STUB) / along);
          } else {
            cx = xs[hop.to];
            cy = lerp(busY, stubTop, easeInOut((elapsed - BUS_STUB - along) / BUS_STUB));
          }
          drawCard(s, packet.kind, packet.payload, cx, cy);
        }
      }

      // Routers, with their role as a ring and a name under the bus.
      scene.routers.forEach((router, r) => {
        const cx = xs[r];
        const { role, prev, since } = roleAt(r, t);
        const x = cx - boxW / 2;

        const ring = easeOut((t - since) / RING_IN);
        if ((role === "DR" || role === "BDR") && ring > 0) {
          const rings = role === "DR" ? [4.5, 8] : [5];
          ctx.setLineDash(role === "DR" ? [] : [4, 3]);
          ctx.lineWidth = role === "DR" ? 1.6 : 1.3;
          for (const inflate of rings) {
            const grow = inflate + 6 * (1 - ring);
            roundedRect(ctx, x - grow, boxTop - grow, boxW + grow * 2, boxH + grow * 2, 6 + grow);
            ctx.strokeStyle = color(s, "accent", ring);
            ctx.stroke();
          }
          ctx.setLineDash([]);
        }

        roundedRect(ctx, x, boxTop, boxW, boxH, 6);
        ctx.fillStyle = color(s, "plate");
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = color(s, "dim", 0.9);
        ctx.stroke();

        // The router's mark, and its priority.
        drawMark(s, r, cx - boxW * 0.22, boxTop + boxH / 2, 6 * u, false);
        ctx.font = font(s, s.fs + 2, 600);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = color(s, router.priority === 0 ? "ash" : "ink");
        ctx.fillText(String(router.priority), cx + boxW * 0.2, boxTop + boxH / 2 + 0.5);

        ctx.font = font(s, s.fs - 1);
        ctx.fillStyle = color(s, "dim");
        ctx.fillText(router.id, cx, idY);

        // The interface state, cross-fading when it changes.
        const fade = clamp01((t - since) / ROLE_FADE);
        const roleText = (value: Role | null, alpha: number) => {
          if (!value || alpha <= 0) return;
          ctx.globalAlpha = alpha;
          ctx.font = font(s, s.fs, value === "DR" || value === "BDR" ? 600 : 400);
          ctx.fillStyle = color(s, value === "DR" || value === "BDR" ? "accent" : value === "Waiting" ? "ash" : "dim");
          ctx.fillText(value, cx, roleY);
          ctx.globalAlpha = 1;
        };
        roleText(prev, 1 - fade);
        roleText(role, fade);
      });
    },
  };
}
