/**
 * Owns the canvas: sizing, the palette, and which scene is on screen at time t.
 *
 * Scenes fade out and in through the plate rather than cutting, so the loop
 * does not jump. Everything else, including what a given t looks like, is the
 * business of the two scene painters, which only ever read the scene data.
 */

import { createLinkPainter } from "./linkPainter";
import { clamp01, type Palette, type Surface } from "./primitives";
import { createSegmentPainter } from "./segmentPainter";
import { FADE, locate, type Timeline } from "./timeline";

/** The dark-theme tokens, so a first paint before the palette is read is not blank. */
const DARK: Palette = {
  ink: "40 16% 92%",
  dim: "40 10% 72%",
  ash: "220 5% 56%",
  iron: "220 6% 22%",
  accent: "72 100% 50%",
  plate: "220 10% 9%",
  ground: "220 14% 2%",
};

export interface Painter {
  resize(width: number, height: number, dpr: number, rootPx: number, family: string): void;
  setPalette(palette: Palette): void;
  draw(t: number): void;
}

export function createPainter(ctx: CanvasRenderingContext2D, timeline: Timeline): Painter {
  const scenePainters = timeline.tracks.map(({ scene }) =>
    scene.id === "link" ? createLinkPainter(scene) : createSegmentPainter(scene),
  );
  const surface: Surface = {
    ctx,
    w: 0,
    h: 0,
    narrow: false,
    u: 1,
    fs: 11,
    family: "monospace",
    palette: DARK,
  };
  let dpr = 1;

  return {
    resize(width, height, ratio, rootPx, family) {
      surface.w = width;
      surface.h = height;
      surface.narrow = width < 520;
      surface.u = surface.narrow ? 0.875 : 1.15;
      // Text follows the reader's text size, never smaller than 11px.
      surface.fs = Math.max(11, Math.round(rootPx * 0.6875 * (surface.narrow ? 1 : 1.1)));
      surface.family = family;
      dpr = ratio;
    },
    setPalette(palette) {
      surface.palette = palette;
    },
    draw(t) {
      if (surface.w <= 0) return;
      const { index, local } = locate(timeline, t);
      const track = timeline.tracks[index];
      const alpha = Math.min(clamp01(local / FADE), clamp01((track.scene.duration - local) / FADE));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, surface.w, surface.h);
      ctx.globalAlpha = alpha;
      scenePainters[index].draw(surface, local);
      ctx.globalAlpha = 1;
    },
  };
}
