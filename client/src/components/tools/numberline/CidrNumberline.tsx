/**
 * The address line for the CIDR overlap checker: every block laid out as a
 * bar on a number line, and the overlap shown by where the bars sit.
 *
 * It is handed the blocks the checker already parsed, and the nesting it
 * draws is read from the checker's own analyze() (see lib/toolkit/
 * cidr-numberline), so the picture cannot say anything the pair table below
 * it does not. It loads on its own, after the tool, and the tool is complete
 * without it.
 *
 * Control: which axis. Even spacing shows structure and is labeled as not to
 * scale; to scale is proportional and zooms to one block.
 */

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { pluralise } from "@/lib/plural";
import { useReducedMotion } from "@/lib/motion/useReducedMotion";
import { blockText, formatCount, formatSize, type Block } from "@/lib/toolkit/cidr-overlap-checker";
import {
  MAX_DRAWN,
  buildAxis,
  describeNesting,
  nestBlocks,
  zoomKey,
  type Nesting,
  type ScaleMode,
} from "@/lib/toolkit/cidr-numberline";
import type { Family } from "@/lib/toolkit/ip-address-classifier";
import { LineFigure } from "./LineFigure";
import { MIN_BAR, layoutLine, type LineStats } from "./layout";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))]";
const FIELD_LABEL =
  "font-mono-tight text-[0.625rem] uppercase tracking-[0.32em] text-[hsl(var(--brand-ash))]";
/** Radio inputs are visually hidden and the label next to them is the control, so the focus ring is drawn on that. */
const SEGMENT =
  "inline-flex min-h-[44px] cursor-pointer items-center px-4 font-mono-tight text-[0.625rem] uppercase tracking-[0.18em] text-[hsl(var(--brand-ash))] transition-colors hover:text-[hsl(var(--brand-bone))] peer-checked:bg-[hsl(var(--brand-bone)/0.1)] peer-checked:text-[hsl(var(--brand-bone))] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-[hsl(var(--brand-signal))]";

const FAMILY_NAME: Record<Family, string> = { 4: "IPv4", 6: "IPv6" };

/** Width of the element, kept current. Without ResizeObserver it follows the window, which is the coarser version of the same thing. */
function useWidth(ref: React.RefObject<HTMLElement>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(Math.floor(el.clientWidth));
    read();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(read);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, [ref]);
  return width;
}

/** What the caption says about the axis in use and about whatever it could not show. */
function captionFor(
  mode: ScaleMode,
  rows: { nesting: Nesting; stats: LineStats; zoomedTo: string | null }[],
): string {
  const named = rows.length > 1;
  const out: string[] = [];
  if (mode === "even") {
    out.push(
      "Even spacing: the edges of the blocks are spaced equally, so a block's width does not show its size. Choose To scale to compare sizes.",
    );
  }
  for (const { nesting, stats, zoomedTo } of rows) {
    const who = named ? `${FAMILY_NAME[nesting.family]}: ` : "";
    const parts: string[] = [];
    if (stats.spans !== null) {
      parts.push(
        `${zoomedTo ? `Zoomed to ${zoomedTo}. ` : ""}The axis spans ${formatSize(stats.spans)} addresses, drawn to scale.`,
      );
      if (stats.hairlines > 0) {
        parts.push(
          `${formatCount(BigInt(stats.hairlines))} ${pluralise(stats.hairlines, "block")} narrower than ${MIN_BAR} pixels, drawn ${MIN_BAR} pixels wide so ${stats.hairlines === 1 ? "it" : "they"} can be seen.`,
        );
      }
      if (stats.outside > 0) {
        parts.push(`${formatCount(BigInt(stats.outside))} ${pluralise(stats.outside, "block")} outside this view.`);
      }
      if (stats.hairlines + stats.outside + stats.unlabeled > 0) parts.push("Zoom to a block to read the small ones.");
    }
    if (nesting.omitted > 0) {
      parts.push(
        `Drawing the first ${MAX_DRAWN} of ${formatCount(BigInt(nesting.total))} ${FAMILY_NAME[nesting.family]} blocks, in address order.`,
      );
    }
    if (parts.length > 0) out.push(`${who}${parts.join(" ")}`);
  }
  return out.join(" ");
}

export function CidrNumberline({ blocks }: { blocks: Block[] }) {
  const [mode, setMode] = useState<ScaleMode>("even");
  /** null until the reader picks: "" is a choice of every block. */
  const [zoom, setZoom] = useState<string | null>(null);
  const reduced = useReducedMotion();
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useWidth(wrapRef);
  const uid = useId().replace(/:/g, "");

  const nestings = useMemo(
    () => ([4, 6] as const).map((family) => nestBlocks(blocks, family)).filter((n) => n.total > 0),
    [blocks],
  );

  // One entry per distinct block, since repeats share a position.
  const zoomChoices = useMemo(() => {
    const seen = new Map<string, string>();
    for (const nesting of nestings) {
      for (const bar of nesting.bars) {
        const key = zoomKey(bar);
        if (!seen.has(key)) seen.set(key, blockText(bar.block));
      }
    }
    return [...seen];
  }, [nestings]);
  // Until a block is chosen, a to-scale view fits every block, unless that
  // would leave some of them narrower than a bar can be drawn. Then it opens
  // on the outermost block that holds others, which is the view that shows
  // containment at true size. The select shows what was picked either way, and
  // the caption says it, so this is a starting point and not a hidden setting.
  const startZoom = useMemo(() => {
    if (mode !== "linear" || zoom !== null) return "";
    for (const nesting of nestings) {
      const fit = layoutLine(nesting, buildAxis(nesting, "linear", null), width);
      if (fit.stats.hairlines === 0) continue;
      const holder = nesting.bars.find((b) => b.parent < 0 && b.levels > 1) ?? nesting.bars[0];
      return zoomKey(holder);
    }
    return "";
  }, [mode, zoom, nestings, width]);
  // A zoom whose block has since been edited away falls back to the whole line.
  const wanted = zoom ?? startZoom;
  const activeZoom = zoomChoices.some(([key]) => key === wanted) ? wanted : "";

  const rows = useMemo(
    () =>
      nestings.map((nesting) => {
        const axis = buildAxis(nesting, mode, activeZoom === "" ? null : activeZoom);
        const zoomedBar = activeZoom === "" ? undefined : nesting.bars.find((b) => zoomKey(b) === activeZoom);
        return {
          nesting,
          line: layoutLine(nesting, axis, width),
          zoomedTo: zoomedBar ? blockText(zoomedBar.block) : null,
        };
      }),
    [nestings, mode, activeZoom, width],
  );
  const caption = captionFor(
    mode,
    rows.map(({ nesting, line, zoomedTo }) => ({ nesting, stats: line.stats, zoomedTo })),
  );

  return (
    <figure className="m-0" data-testid="numberline">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className={`${FIELD_LABEL} p-0`}>Axis</legend>
          <div className="mt-2 inline-flex overflow-hidden rounded-full border border-[hsl(var(--brand-iron))]">
            {(
              [
                ["even", "Even spacing"],
                ["linear", "To scale"],
              ] as const
            ).map(([value, text]) => (
              <label key={value} className="relative">
                <input
                  type="radio"
                  name={`${uid}-axis`}
                  value={value}
                  checked={mode === value}
                  onChange={() => setMode(value)}
                  data-testid={`radio-axis-${value}`}
                  className="peer sr-only"
                />
                <span className={SEGMENT}>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {mode === "linear" && zoomChoices.length > 0 ? (
          <div className="min-w-0">
            <label htmlFor={`${uid}-zoom`} className={FIELD_LABEL}>
              Zoom to
            </label>
            <select
              id={`${uid}-zoom`}
              value={activeZoom}
              onChange={(e) => setZoom(e.target.value)}
              data-testid="select-zoom"
              className={`mt-2 block min-h-[44px] max-w-full rounded-lg border border-[hsl(var(--brand-iron))] bg-[hsl(var(--brand-obsidian)/0.6)] px-3 font-mono-tight text-xs text-[hsl(var(--brand-bone))] ${FOCUS}`}
            >
              <option value="">All blocks</option>
              {zoomChoices.map(([key, text]) => (
                <option key={key} value={key}>
                  {text}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      <div ref={wrapRef} className="mt-5 space-y-5">
        {width > 0
          ? rows.map(({ nesting, line }) => {
              const id = `${uid}-${nesting.family}`;
              return (
                <div key={nesting.family} data-testid={`numberline-v${nesting.family}`}>
                  {rows.length > 1 ? (
                    <p className={`${FIELD_LABEL} mb-1`}>{FAMILY_NAME[nesting.family]}</p>
                  ) : null}
                  <LineFigure
                    line={line}
                    mode={mode}
                    label={`${FAMILY_NAME[nesting.family]} address line: ${nesting.total} ${pluralise(nesting.total, "block")}`}
                    describedBy={id}
                    reduced={reduced}
                  />
                  <p id={id} className="sr-only">
                    {describeNesting(nesting)}
                  </p>
                </div>
              );
            })
          : null}
      </div>

      <figcaption className="mt-4">
        <p
          role="status"
          aria-live="polite"
          data-testid="text-numberline-caption"
          className="font-mono-tight text-xs leading-relaxed text-[hsl(var(--brand-ash))]"
        >
          {caption}
        </p>
      </figcaption>
    </figure>
  );
}
