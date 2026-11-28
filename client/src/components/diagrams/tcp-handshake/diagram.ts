/**
 * Draws a connection script as an SVG sequence diagram, and repaints it for
 * any moment in the script.
 *
 * SVG rather than canvas so the colors are CSS tokens: `hsl(var(--brand-*))`
 * is resolved by the browser, which means the light and dark themes, the
 * high contrast setting and a theme switch while the page is open all work
 * with no code here. It also works in every browser, with no WebGL.
 *
 * The picture is a pure function of the time: `paint(t)` sets every moving
 * attribute from scratch, so playing, stepping back and jumping to the end
 * are the same operation. Vertical position is proportional to time, which
 * is what makes a sequence diagram read the way it does: a segment in flight
 * is always level with the instant being shown, and the long wait in
 * TIME_WAIT is simply a long stretch of timeline.
 *
 * The only words drawn are segment names and state names.
 */

import { SETTLE, type Change, type Flight, type Host, type Script } from "./connection";

const NS = "http://www.w3.org/2000/svg";

// Tokens, not colors: see the note above. Nothing here is a literal.
const INK = {
  rule: "hsl(var(--brand-iron))",
  wire: "hsl(var(--brand-bone-dim))",
  text: "hsl(var(--brand-bone))",
  quiet: "hsl(var(--brand-ash))",
  live: "hsl(var(--brand-signal))",
  fault: "hsl(var(--brand-danger))",
  ground: "hsl(var(--brand-graphite))",
};

/** Radius of a state marker, and how far a wire stops short of its host. */
const NODE = 3.6;
const REACH = NODE + 3;
/** Seconds the arrowhead of a finished segment takes to go from live to settled. */
const HAND_OFF = 0.3;
const LABEL_ZONE_CHARS = 12; // SYN_RECEIVED, the longest state name.
const MONO_ADVANCE = 0.62; // em per glyph; JetBrains Mono is 0.6, the fallbacks are close.

export interface Diagram {
  /** Redraw the whole figure for a new width. Call paint afterwards. */
  resize(width: number): void;
  paint(t: number): void;
  destroy(): void;
}

interface Geometry {
  width: number;
  height: number;
  xOf: Record<Host, number>;
  top: number;
  /** Where a moment in the script sits on the page. */
  y(t: number): number;
  stateFont: number;
  segmentFont: number;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const easeOut = (k: number): number => 1 - (1 - k) ** 3;

/**
 * Tall rather than wide: a sequence diagram grows with time. The height is a
 * function of the width alone, so switching between scripts never moves the
 * controls below it.
 */
export function figureHeight(width: number): number {
  return Math.round(width * (width < 520 ? 1.62 : 0.78));
}

function geometryFor(script: Script, width: number, rem: number): Geometry {
  const height = figureHeight(width);
  const edge = 14;
  const gutter = 13;
  const minGap = 96;

  // The state names sit outside their timelines, so they set how close the
  // timelines may come to the edges. Past what fits, the type shrinks rather
  // than clipping, down to the site's own floor.
  const fit = (width / 2 - minGap / 2 - gutter - edge) / (LABEL_ZONE_CHARS * MONO_ADVANCE);
  const stateFont = Math.max(rem * 0.625, Math.min(rem * 0.75, fit));
  const zone = LABEL_ZONE_CHARS * MONO_ADVANCE * stateFont + gutter;
  const gap = Math.max(minGap, Math.min(300, width - 2 * (edge + zone)));

  const top = 40;
  const bottom = 26;
  const span = height - top - bottom;
  return {
    width,
    height,
    xOf: { client: width / 2 - gap / 2, server: width / 2 + gap / 2 },
    top,
    y: (t) => top + (clamp01(t / script.duration) * span),
    stateFont,
    segmentFont: rem * 0.6875,
  };
}

function make<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  parent: Element,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  parent.appendChild(el);
  return el;
}

const setStyle = (el: SVGElement, style: Record<string, string>): void => {
  for (const [name, value] of Object.entries(style)) el.style.setProperty(name, value);
};

const setOpacity = (el: SVGElement, value: number): void => {
  el.setAttribute("opacity", value.toFixed(3));
};

interface FlightView {
  flight: Flight;
  /** Wire endpoints, already pulled back from the timelines. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Travel direction in degrees, for the arrowhead. */
  heading: number;
  wire: SVGLineElement;
  settledHead: SVGPathElement;
  liveHead: SVGPathElement;
  label: SVGTextElement;
  lostMark: SVGPathElement | null;
}

interface StateView {
  change: Change;
  /** When the host leaves this state; undefined for the last one. */
  until: number | undefined;
  marker: SVGCircleElement;
  label: SVGTextElement;
  /** Which way the label slides in from. */
  slide: number;
}

function build(script: Script, width: number, rem: number): { svg: SVGSVGElement; paint: (t: number) => void } {
  const g = geometryFor(script, width, rem);
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(g.height));
  svg.setAttribute("viewBox", `0 0 ${width} ${g.height}`);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("class", "font-mono-tight");
  svg.style.display = "block";

  const layers = {
    rules: make("g", {}, svg),
    band: make("g", {}, svg),
    wires: make("g", {}, svg),
    markers: make("g", {}, svg),
    heads: make("g", {}, svg),
    text: make("g", {}, svg),
  };

  const yEnd = g.y(script.duration);
  const hosts: Host[] = ["client", "server"];

  // Timelines: a faint rule for the whole life, and a brighter one that
  // grows with the clock, so a stretch with nothing in flight still moves.
  const elapsed = {} as Record<Host, SVGLineElement>;
  for (const host of hosts) {
    const x = g.xOf[host];
    const rule = make("line", { x1: x, y1: g.top - 14, x2: x, y2: yEnd }, layers.rules);
    const cap = make("line", { x1: x - 9, y1: g.top - 14, x2: x + 9, y2: g.top - 14 }, layers.rules);
    for (const line of [rule, cap]) {
      setStyle(line, { stroke: INK.rule, "stroke-width": "1.25", "stroke-linecap": "round" });
    }
    elapsed[host] = make("line", { x1: x, y1: g.top, x2: x, y2: g.top }, layers.rules);
    setStyle(elapsed[host], { stroke: INK.wire, "stroke-width": "2.25", "stroke-linecap": "round" });
  }

  // The 2 MSL hold, as a timer that drains. It starts full when TIME_WAIT
  // begins and is empty when the timer fires, so the length of the band is
  // the wait and what is left of it is what remains.
  const bandX = g.xOf.client - 5;
  const bandTop = g.y(script.timeWait.from);
  const bandHeight = g.y(script.timeWait.to) - bandTop;
  const bandOutline = make("rect", { x: bandX, y: bandTop, width: 10, height: bandHeight, rx: 2 }, layers.band);
  setStyle(bandOutline, { fill: "none", stroke: INK.quiet, "stroke-width": "1" });
  const bandFill = make("rect", { x: bandX, y: bandTop, width: 10, height: bandHeight, rx: 2 }, layers.band);
  setStyle(bandFill, { fill: INK.live, "fill-opacity": "0.3" });

  // Segments.
  const flights: FlightView[] = script.flights.map((flight) => {
    const x0 = g.xOf[flight.from];
    const x1 = g.xOf[flight.from === "client" ? "server" : "client"];
    const y0 = g.y(flight.depart);
    const y1 = g.y(flight.arrive);
    const length = Math.hypot(x1 - x0, y1 - y0);
    const ux = (x1 - x0) / length;
    const uy = (y1 - y0) / length;
    const heading = (Math.atan2(uy, ux) * 180) / Math.PI;

    const wire = make("line", {}, layers.wires);
    setStyle(wire, {
      stroke: INK.wire,
      "stroke-width": flight.segment === "DATA" ? "2.25" : "1.25",
      "stroke-linecap": "round",
    });

    const headShape = "M0 0 L-8 -3.4 L-8 3.4 Z";
    const settledHead = make("path", { d: headShape }, layers.heads);
    setStyle(settledHead, { fill: INK.wire });
    const liveHead = make("path", { d: headShape }, layers.heads);
    setStyle(liveHead, { fill: INK.live });

    const label = make("text", { "text-anchor": "middle", y: -7 }, layers.text);
    label.textContent = flight.segment;
    setStyle(label, { fill: INK.wire, "font-size": `${g.segmentFont}px` });

    let lostMark: SVGPathElement | null = null;
    if (flight.lostAt !== undefined) {
      lostMark = make("path", { d: "M-4.5 -4.5 L4.5 4.5 M-4.5 4.5 L4.5 -4.5" }, layers.heads);
      setStyle(lostMark, { fill: "none", stroke: INK.fault, "stroke-width": "1.75", "stroke-linecap": "round" });
    }

    return {
      flight,
      x0: x0 + ux * REACH,
      y0: y0 + uy * REACH,
      x1: x1 - ux * REACH,
      y1: y1 - uy * REACH,
      heading,
      wire,
      settledHead,
      liveHead,
      label,
      lostMark,
    };
  });

  // Packet names sit on the wire's midpoint, turned to follow it. A lost
  // segment is named over the part that was drawn.
  for (const v of flights) {
    const along = (v.flight.lostAt ?? 1) / 2;
    const mx = v.x0 + (v.x1 - v.x0) * along;
    const my = v.y0 + (v.y1 - v.y0) * along;
    // Text must stay upright: a wire running right to left is read left to right.
    const leftToRight = v.x1 >= v.x0;
    const deg = leftToRight ? v.heading : v.heading + 180;
    v.label.setAttribute("transform", `translate(${mx.toFixed(2)} ${my.toFixed(2)}) rotate(${deg.toFixed(2)})`);
    v.settledHead.setAttribute("transform", `translate(${v.x1.toFixed(2)} ${v.y1.toFixed(2)}) rotate(${v.heading.toFixed(2)})`);
  }

  // States, one marker and one name each, at the moment the host entered it.
  const states: StateView[] = [];
  for (const host of hosts) {
    const own = script.changes.filter((c) => c.host === host);
    own.forEach((change, i) => {
      const x = g.xOf[host];
      const y = g.y(change.at);
      const marker = make("circle", { cx: x, cy: y, r: 0 }, layers.markers);
      setStyle(marker, { "stroke-width": "1.5" });
      const outward = host === "client" ? -1 : 1;
      const label = make("text", { x: x + outward * 13, y, dy: "0.32em", "text-anchor": host === "client" ? "end" : "start" }, layers.text);
      label.textContent = change.state;
      setStyle(label, { "font-size": `${g.stateFont}px` });
      states.push({ change, until: own[i + 1]?.at, marker, label, slide: outward });
    });
  }

  const paint = (t: number): void => {
    for (const host of hosts) {
      elapsed[host].setAttribute("y2", String(Math.max(g.top, g.y(t))));
    }

    const heldFor = t - script.timeWait.from;
    setOpacity(bandOutline, easeOut(clamp01(heldFor / SETTLE)));
    const fillTop = Math.max(bandTop, g.y(t));
    bandFill.setAttribute("y", String(fillTop));
    bandFill.setAttribute("height", String(Math.max(0, bandTop + bandHeight - fillTop)));
    setOpacity(bandFill, heldFor >= 0 ? 1 : 0);

    for (const s of states) {
      const age = t - s.change.at;
      const arrival = easeOut(clamp01(age / SETTLE));
      const current = age >= 0 && (s.until === undefined || t < s.until);
      s.marker.setAttribute("r", (NODE * arrival * (current ? 1.2 : 1)).toFixed(2));
      setStyle(s.marker, {
        fill: current ? INK.live : INK.ground,
        stroke: current ? INK.live : INK.quiet,
      });
      setOpacity(s.label, arrival);
      s.label.setAttribute("transform", `translate(${((1 - arrival) * s.slide * 6).toFixed(2)} 0)`);
      s.label.style.setProperty("fill", current ? INK.text : INK.quiet);
    }

    for (const v of flights) {
      const { flight } = v;
      const span = flight.arrive - flight.depart;
      const sent = clamp01((t - flight.depart) / span);
      const reach = flight.lostAt ?? 1;
      const along = Math.min(sent, reach);
      const hx = v.x0 + (v.x1 - v.x0) * along;
      const hy = v.y0 + (v.y1 - v.y0) * along;
      // Seconds since the head stopped: it reached the far host, or died.
      const stopped = t - (flight.depart + reach * span);

      v.wire.setAttribute("x1", v.x0.toFixed(2));
      v.wire.setAttribute("y1", v.y0.toFixed(2));
      v.wire.setAttribute("x2", hx.toFixed(2));
      v.wire.setAttribute("y2", hy.toFixed(2));
      setOpacity(v.wire, sent > 0 ? 1 : 0);

      // The head is lit while the segment is in flight, then hands over to
      // the settled one underneath. A lost segment's head just goes out.
      v.liveHead.setAttribute("transform", `translate(${hx.toFixed(2)} ${hy.toFixed(2)}) rotate(${v.heading.toFixed(2)})`);
      setOpacity(v.liveHead, sent <= 0 ? 0 : stopped < 0 ? 1 : Math.max(0, 1 - stopped / HAND_OFF));
      setOpacity(v.settledHead, flight.lostAt === undefined && sent >= 1 ? 1 : 0);
      setOpacity(v.label, clamp01(along * 6));

      if (v.lostMark) {
        v.lostMark.setAttribute("transform", `translate(${hx.toFixed(2)} ${hy.toFixed(2)})`);
        setOpacity(v.lostMark, stopped >= 0 ? easeOut(clamp01(stopped / HAND_OFF)) : 0);
      }
    }
  };

  return { svg, paint };
}

export function createDiagram(mount: HTMLElement, script: Script): Diagram {
  let current: { svg: SVGSVGElement; paint: (t: number) => void } | null = null;

  return {
    resize(width) {
      current?.svg.remove();
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      current = build(script, width, rem);
      mount.appendChild(current.svg);
    },
    paint(t) {
      current?.paint(t);
    },
    destroy() {
      current?.svg.remove();
      current = null;
    },
  };
}
