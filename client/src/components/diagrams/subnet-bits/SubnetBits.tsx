/**
 * The prefix boundary: 32 bits of an IPv4 address with a boundary you drag.
 *
 * Bits left of the boundary are the network, bits right of it are the host,
 * and under the row a bar shows what moving the boundary does to the block:
 * right of where it started, the block splits into 2^n equal children and the
 * address's child lights up; left of it, blocks merge.
 *
 * This is the calculator's own state, not a copy of it. The page hands in the
 * parsed address and prefix and gets every drag and key press back as a new
 * prefix, which it writes into the same input the calculator reads. The
 * numbers printed here are `calculate` from the shared toolkit module.
 *
 * It is a real slider. The grip is a `role="slider"` element with the full
 * ARIA value set, arrow keys, PageUp and PageDown (one octet), Home and End,
 * and a visible focus ring. Touch drags the grip with the page still
 * scrolling everywhere else; a tap on the bits moves the boundary there.
 *
 * Motion has one job: after the boundary moves, the colors and the split
 * follow it on a critically damped spring so the cause and its effect stay
 * connected. Nothing runs while nothing moves (the frame loop starts on a
 * change and stops when it settles, so there is no offscreen cost to pause).
 * With prefers-reduced-motion every state is drawn at its end value, with
 * the same information. Per-frame values are written straight to the SVG,
 * not through React state, so a drag re-renders the page once per bit and
 * this figure not at all between bits.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { useReducedMotion } from "@/lib/motion/useReducedMotion";
import { toBits } from "@/lib/toolkit/subnet-calculator";
import {
  PREFIX_MAX,
  blendedChild,
  clampPrefix,
  prefixForKey,
  readout,
  restAnchor,
  splitOf,
  valueText,
} from "@/lib/toolkit/subnet-bits";
import {
  GRIP_ZONE,
  boundaryPoint,
  cellX,
  makeLayout,
  pointerPos,
  rowOf,
  rowTop,
  type Layout,
} from "./layout";

export interface SubnetBitsProps {
  /** The address, as an unsigned 32-bit integer. */
  ip: number;
  /** The prefix length the boundary is on. */
  prefix: number;
  onPrefixChange: (prefix: number) => void;
}

/** Spring rate in 1/s. Critically damped, so it settles without overshoot. */
const OMEGA = 22;
const GRIP_W = 56;
const GRIP_H = 22;
/** Narrowest a bar segment may be drawn before that level of division is left out. */
const MIN_PITCH = 4;
const MAX_LEVELS = 8;
/** A touch that moves farther than this is a scroll or a drag, not a tap. */
const TAP_SLOP = 8;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** Fixed-precision opacity so repeated writes do not churn the style string. */
function alpha(v: number): string {
  return v.toFixed(3);
}

/** The container's width in px, kept current without assuming ResizeObserver. */
function useWidth(ref: RefObject<HTMLElement>): number {
  const [width, setWidth] = useState(1000);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(Math.max(240, Math.round(el.getBoundingClientRect().width)));
    read();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** Everything the frame loop writes to, collected by callback refs. */
interface Painted {
  host: (SVGTextElement | null)[];
  net: (SVGTextElement | null)[];
  tint: (SVGRectElement | null)[];
  under: (SVGRectElement | null)[];
  levels: (SVGPathElement | null)[];
  line: SVGLineElement | null;
  lit: SVGRectElement | null;
  grip: HTMLDivElement | null;
}

interface Motion {
  pos: number;
  vel: number;
  anchor: number;
  anchorVel: number;
  last: number;
  raf: number;
}

/** One axis of a critically damped spring, exact for any step. */
function spring(value: number, vel: number, target: number, dt: number): [number, number] {
  const d = value - target;
  const k = vel + OMEGA * d;
  const decay = Math.exp(-OMEGA * dt);
  return [target + (d + k * dt) * decay, (vel - OMEGA * k * dt) * decay];
}

/** Dividers for level k: the new cuts that bit k makes, at odd multiples of 1/2^k. */
function levelPath(layout: Layout, k: number): string {
  const span = layout.barX1 - layout.barX0;
  const y0 = layout.barTop;
  const y1 = layout.barTop + layout.barH;
  const cuts = 2 ** (k - 1);
  let d = "";
  for (let j = 0; j < cuts; j += 1) {
    const x = layout.barX0 + ((2 * j + 1) / 2 ** k) * span;
    d += `M${x.toFixed(2)} ${y0}V${y1}`;
  }
  return d;
}

export function SubnetBits({ ip, prefix, onPrefixChange }: SubnetBitsProps) {
  const reduced = useReducedMotion();
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useWidth(wrapRef);
  const layout = useMemo(() => makeLayout(width), [width]);
  const bits = useMemo(() => toBits(ip), [ip]);

  // The anchor is what the split is measured from. It follows the typed
  // prefix, and stays put while the boundary is being moved here.
  const [anchor, setAnchor] = useState(() => restAnchor(prefix));
  const engaged = useRef({ dragging: false, focused: false });
  useEffect(() => {
    if (!engaged.current.dragging && !engaged.current.focused) setAnchor(restAnchor(prefix));
  }, [prefix]);

  const els = useRef<Painted>({
    host: [],
    net: [],
    tint: [],
    under: [],
    levels: [],
    line: null,
    lit: null,
    grip: null,
  });
  const motion = useRef<Motion>({ pos: prefix, vel: 0, anchor, anchorVel: 0, last: 0, raf: 0 });
  const live = useRef({ layout, ip });
  live.current = { layout, ip };

  /* ------------------------------------------------------------- painting */

  const paint = useCallback(() => {
    const { layout: l, ip: address } = live.current;
    const { pos, anchor: a } = motion.current;
    const e = els.current;

    for (let i = 0; i < 32; i += 1) {
      const t = clamp01(pos - i);
      e.net[i]?.setAttribute("opacity", alpha(t));
      e.host[i]?.setAttribute("opacity", alpha(1 - t));
      e.tint[i]?.setAttribute("opacity", alpha(t * 0.14));
    }

    // The bits between the anchor and the boundary are the ones that number
    // the children, so they get the underline.
    const lo = Math.min(pos, a);
    const hi = Math.max(pos, a);
    const n = hi - lo;
    for (let i = 0; i < 32; i += 1) {
      e.under[i]?.setAttribute("opacity", alpha(clamp01(Math.min(i + 1, hi) - Math.max(i, lo))));
    }

    const point = boundaryPoint(l, pos);
    const top = rowTop(l, point.row);
    if (e.line) {
      e.line.setAttribute("x1", point.x.toFixed(2));
      e.line.setAttribute("x2", point.x.toFixed(2));
      e.line.setAttribute("y1", String(top - GRIP_ZONE + GRIP_H));
      e.line.setAttribute("y2", String(top + l.cellH + 6));
    }
    if (e.grip) {
      e.grip.style.transform = `translate(${(point.x - GRIP_W / 2).toFixed(2)}px, ${top - GRIP_ZONE}px)`;
    }

    // The lit child, and the cuts that bring it into being: each level of
    // division fades in as the boundary passes one more bit from the anchor.
    const span = l.barX1 - l.barX0;
    const child = blendedChild(address, lo, hi);
    const litW = Math.max(child.width * span, 2);
    const litX = Math.min(l.barX0 + child.left * span, l.barX1 - litW);
    if (e.lit) {
      e.lit.setAttribute("x", litX.toFixed(2));
      e.lit.setAttribute("width", litW.toFixed(2));
    }
    for (let k = 1; k <= MAX_LEVELS; k += 1) {
      e.levels[k - 1]?.setAttribute("opacity", alpha(clamp01(n - (k - 1))));
    }
  }, []);

  /* ------------------------------------------------------------ the motion */

  const targets = useRef({ pos: prefix, anchor });

  const tick = useCallback(
    (now: number) => {
      const m = motion.current;
      const dt = m.last === 0 ? 1 / 60 : Math.min(0.05, (now - m.last) / 1000);
      m.last = now;
      [m.pos, m.vel] = spring(m.pos, m.vel, targets.current.pos, dt);
      [m.anchor, m.anchorVel] = spring(m.anchor, m.anchorVel, targets.current.anchor, dt);
      const settled =
        Math.abs(m.pos - targets.current.pos) < 0.002 &&
        Math.abs(m.anchor - targets.current.anchor) < 0.002 &&
        Math.abs(m.vel) < 0.02 &&
        Math.abs(m.anchorVel) < 0.02;
      if (settled) {
        m.pos = targets.current.pos;
        m.anchor = targets.current.anchor;
        m.vel = 0;
        m.anchorVel = 0;
        m.raf = 0;
        m.last = 0;
      } else {
        m.raf = requestAnimationFrame(tick);
      }
      paint();
    },
    [paint],
  );
  useEffect(() => {
    targets.current = { pos: prefix, anchor };
    const m = motion.current;
    if (reduced) {
      cancelAnimationFrame(m.raf);
      Object.assign(m, { pos: prefix, anchor, vel: 0, anchorVel: 0, raf: 0, last: 0 });
      paint();
    } else if (m.raf === 0) {
      m.raf = requestAnimationFrame(tick);
    }
  }, [prefix, anchor, reduced, paint, tick]);

  useEffect(() => {
    const m = motion.current;
    return () => {
      // Reset the handle too: a remount (StrictMode does one in development)
      // must see no loop running, or it never starts one.
      cancelAnimationFrame(m.raf);
      m.raf = 0;
      m.last = 0;
    };
  }, []);

  // A new layout or address needs the dynamic attributes written again,
  // before the browser paints, so a resize never shows an unpositioned grip.
  useLayoutEffect(() => paint(), [layout, ip, paint]);

  /* ----------------------------------------------------------- the control */

  const latest = useRef(prefix);
  if (!engaged.current.dragging) latest.current = prefix;
  const emit = useCallback(
    (next: number) => {
      if (next === latest.current) return;
      latest.current = next;
      onPrefixChange(next);
    },
    [onPrefixChange],
  );

  const gripRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ id: number; offset: number } | null>(null);
  const tap = useRef<{ id: number; x: number; y: number } | null>(null);

  const local = (event: PointerEvent): { x: number; y: number } => {
    const rect = wrapRef.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };
  const posAt = (x: number, y: number): number =>
    pointerPos(layout, x, y, boundaryPoint(layout, motion.current.pos).row);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const onGrip = (event.target as Element).closest("[data-grip]") !== null;
    const { x, y } = local(event);
    if (!onGrip && y > layout.grabBottom) return;
    if (!onGrip && event.pointerType === "touch") {
      // The page has to keep scrolling under a finger that lands on the bits,
      // so a touch there only counts if it lifts again without moving.
      tap.current = { id: event.pointerId, x, y };
      return;
    }
    event.preventDefault();
    wrapRef.current?.setPointerCapture(event.pointerId);
    const at = posAt(x, y);
    drag.current = { id: event.pointerId, offset: onGrip ? at - latest.current : 0 };
    engaged.current.dragging = true;
    gripRef.current?.focus({ preventScroll: true });
    emit(clampPrefix(at - drag.current.offset));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d && event.pointerId === d.id) {
      const { x, y } = local(event);
      emit(clampPrefix(posAt(x, y) - d.offset));
      return;
    }
    const t = tap.current;
    if (t && event.pointerId === t.id) {
      const { x, y } = local(event);
      if (Math.hypot(x - t.x, y - t.y) > TAP_SLOP) tap.current = null;
    }
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === event.pointerId) {
      drag.current = null;
      engaged.current.dragging = false;
    }
    const t = tap.current;
    if (t && t.id === event.pointerId) {
      tap.current = null;
      if (event.type === "pointerup") {
        gripRef.current?.focus({ preventScroll: true });
        emit(clampPrefix(posAt(t.x, t.y)));
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = prefixForKey(event.key, latest.current);
    if (next === null) return;
    event.preventDefault();
    emit(next);
  };

  /* --------------------------------------------------------------- output */

  const split = splitOf(ip, anchor, prefix);
  const numbers = readout(ip, prefix);
  const levels = Math.min(
    MAX_LEVELS,
    Math.max(0, Math.floor(Math.log2((layout.barX1 - layout.barX0) / MIN_PITCH))),
  );
  const digitSize = layout.rows === 1 ? "text-[0.9375rem]" : "text-[0.8125rem]";
  const label = "fill-[hsl(var(--brand-ash))] font-mono-tight text-[0.6875rem]";

  return (
    <figure className="m-0">
      <div
        ref={wrapRef}
        className="relative touch-pan-y select-none"
        style={{ height: layout.height }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        data-testid="subnet-bits"
      >
        <svg
          aria-hidden="true"
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="block max-w-full overflow-visible"
        >
          {Array.from({ length: 32 }, (_, i) => {
            const x = cellX(layout, i);
            const y = rowTop(layout, rowOf(layout, i));
            const cx = x + layout.cellW / 2;
            const cy = y + layout.cellH / 2;
            return (
              <g key={i}>
                <rect
                  x={x + 1}
                  y={y}
                  width={layout.cellW - 2}
                  height={layout.cellH}
                  rx={3}
                  className="fill-none stroke-[hsl(var(--brand-iron)/0.55)]"
                />
                <rect
                  ref={(node) => {
                    els.current.tint[i] = node;
                  }}
                  x={x + 1}
                  y={y}
                  width={layout.cellW - 2}
                  height={layout.cellH}
                  rx={3}
                  className="fill-[hsl(var(--brand-signal))]"
                />
                <text
                  ref={(node) => {
                    els.current.host[i] = node;
                  }}
                  x={cx}
                  y={cy}
                  dy="0.35em"
                  textAnchor="middle"
                  className={`fill-[hsl(var(--brand-ash))] font-mono-tight ${digitSize}`}
                >
                  {bits[i]}
                </text>
                <text
                  ref={(node) => {
                    els.current.net[i] = node;
                  }}
                  x={cx}
                  y={cy}
                  dy="0.35em"
                  textAnchor="middle"
                  className={`fill-[hsl(var(--brand-signal))] font-mono-tight font-semibold ${digitSize}`}
                >
                  {bits[i]}
                </text>
                <rect
                  ref={(node) => {
                    els.current.under[i] = node;
                  }}
                  x={x + 1}
                  y={y + layout.cellH + 4}
                  width={layout.cellW - 2}
                  height={3}
                  rx={1.5}
                  className="fill-[hsl(var(--brand-signal))]"
                />
              </g>
            );
          })}

          {[0, 1, 2, 3].map((octet) => {
            const first = octet * 8;
            const x0 = cellX(layout, first);
            const x1 = cellX(layout, first + 7) + layout.cellW;
            const y = rowTop(layout, rowOf(layout, first)) + layout.cellH + 22;
            return (
              <text
                key={octet}
                x={(x0 + x1) / 2}
                y={y}
                textAnchor="middle"
                className={label}
              >
                {parseInt(bits.slice(first, first + 8), 2)}
              </text>
            );
          })}

          <line
            ref={(node) => {
              els.current.line = node;
            }}
            strokeWidth={2}
            strokeLinecap="round"
            className="stroke-[hsl(var(--brand-signal))]"
          />

          <rect
            x={layout.barX0}
            y={layout.barTop}
            width={layout.barX1 - layout.barX0}
            height={layout.barH}
            rx={2}
            className="fill-[hsl(var(--brand-iron)/0.45)]"
          />
          <rect
            ref={(node) => {
              els.current.lit = node;
            }}
            y={layout.barTop}
            height={layout.barH}
            className="fill-[hsl(var(--brand-signal))]"
          />
          {Array.from({ length: levels }, (_, k) => (
            <path
              key={`${k}-${layout.width}`}
              ref={(node) => {
                els.current.levels[k] = node;
              }}
              d={levelPath(layout, k + 1)}
              strokeWidth={2}
              className="stroke-[hsl(var(--brand-graphite))]"
            />
          ))}

          <text x={layout.barX0} y={layout.labelY} className={label}>
            {split.first}
          </text>
          <text x={layout.barX1} y={layout.labelY} textAnchor="end" className={label}>
            {split.last}
          </text>
          <text
            x={layout.width / 2}
            y={layout.countY ?? layout.labelY}
            textAnchor="middle"
            className={label}
          >
            {`${split.count} × /${split.childPrefix}`}
          </text>
        </svg>

        <div
          ref={(node) => {
            gripRef.current = node;
            els.current.grip = node;
          }}
          data-grip=""
          data-testid="subnet-bits-slider"
          role="slider"
          tabIndex={0}
          aria-label="Prefix length"
          aria-valuemin={0}
          aria-valuemax={PREFIX_MAX}
          aria-valuenow={prefix}
          aria-valuetext={valueText(ip, prefix)}
          onKeyDown={onKeyDown}
          onFocus={() => {
            engaged.current.focused = true;
          }}
          onBlur={() => {
            engaged.current.focused = false;
          }}
          style={{ width: GRIP_W, height: GRIP_H }}
          className="absolute left-0 top-0 flex cursor-grab touch-none items-center justify-between rounded-full bg-[hsl(var(--brand-signal))] px-2 font-mono-tight text-[0.75rem] font-semibold leading-none text-[hsl(var(--brand-obsidian))] outline-none before:absolute before:-inset-x-2 before:-inset-y-3 before:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--brand-signal))] active:cursor-grabbing"
        >
          <Chevron flip />
          <span aria-hidden="true">/{prefix}</span>
          <Chevron />
        </div>
      </div>

      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 md:grid-cols-4">
        <Datum label="Network" value={numbers.network} testId="bits-network" />
        <Datum label="Mask" value={numbers.mask} testId="bits-mask" />
        <Datum label="Addresses" value={numbers.addresses} testId="bits-addresses" />
        <Datum
          label="Usable hosts"
          value={numbers.usable}
          note={numbers.usableNote}
          testId="bits-usable"
        />
      </dl>

      <figcaption className="mt-6 font-mono-tight text-xs leading-relaxed text-[hsl(var(--brand-ash))]">
        Drag the boundary, or focus it and use the arrow keys. Bits left of it are the network and
        bits right of it are the host. Moving it right cuts the block it started in into equal
        children, one for every value of the bits it crosses, and the bar shows them with your
        address&rsquo;s child lit. Moving it left merges blocks instead.
      </figcaption>
    </figure>
  );
}

function Chevron({ flip = false }: { flip?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="6"
      height="10"
      viewBox="0 0 6 10"
      className={flip ? "-scale-x-100" : undefined}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M1 1l4 4-4 4" />
    </svg>
  );
}

function Datum({
  label,
  value,
  note,
  testId,
}: {
  label: string;
  value: string;
  note?: string | null;
  testId: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="font-mono-tight text-[0.625rem] uppercase tracking-[0.28em] text-[hsl(var(--brand-ash))]">
        {label}
      </dt>
      <dd className="mt-1.5 break-words font-mono-tight text-sm tabular-nums text-[hsl(var(--brand-bone))]">
        <span data-testid={testId}>{value}</span>
        {note ? (
          <span className="ml-2 text-[0.6875rem] text-[hsl(var(--brand-ash))]">{note}</span>
        ) : null}
      </dd>
    </div>
  );
}
