/**
 * The topology and the three takes that make up the figure.
 *
 * The network is a ring of seven ASes with the prefix's owner at the left,
 * and a rogue eighth AS beside the far end. The ring is drawn as one long
 * arc, which is a slow high-latency link, against a chain of short hops
 * along the top. That is the whole point of the geometry: the arc carries
 * the shortest AS_PATH and the chain the longest, and they are not the same
 * thing as fast and slow.
 *
 * Each take is its own simulation from a cold start, played from the moment
 * the network has settled, so every take opens on the same good-looking
 * picture and there is no state to carry from one to the next. The takes
 * are joined end to end with a short dissolve.
 */

import {
  HOLD,
  PREFIX,
  bestAt,
  ribAt,
  simulate,
  type ScriptOp,
  type Timeline,
  type Topology,
} from "./engine";

/**
 * Positions are in the wide layout, 0 to 1 on both axes, with the outermost
 * nodes on the edges so the renderer can pad that box however it needs.
 * AS numbers are from the documentation range of RFC 5398 (64496 to 64511).
 */
export const TOPOLOGY: Topology = {
  ases: [
    { asn: 64496, x: 0.0, y: 0.4 },
    { asn: 64497, x: 0.16, y: 0.17 },
    { asn: 64498, x: 0.35, y: 0.0 },
    { asn: 64499, x: 0.56, y: 0.0 },
    { asn: 64500, x: 0.76, y: 0.16 },
    { asn: 64501, x: 0.86, y: 0.43 },
    { asn: 64502, x: 0.71, y: 0.72 },
    { asn: 64503, x: 1.0, y: 0.2 },
  ],
  links: [
    { a: 0, b: 1 },
    { a: 1, b: 2 },
    { a: 2, b: 3 },
    { a: 3, b: 4 },
    { a: 4, b: 5 },
    { a: 5, b: 6 },
    { a: 4, b: 7 },
    { a: 5, b: 7 },
    // The long haul. Its bow makes it long and its latency makes it slow.
    { a: 0, b: 6, bend: -0.5, latency: 2.4 },
  ],
  origin: 0,
  rogue: 7,
};

/** The AS whose table is shown under the picture: it changes its mind in every take. */
export const FOCUS = 5;
/** The link that fails. */
export const LONG_LINK = 8;

/** Seconds a take dissolves in and out. */
export const FADE = 0.45;

const ASNS = TOPOLOGY.ases.map((a) => a.asn);
const ORIGIN_ASN = ASNS[TOPOLOGY.origin];
const ROGUE_ASN = ASNS[TOPOLOGY.rogue];

export interface Take {
  timeline: Timeline;
  /** Timeline second the take starts playing from, and where it ends. */
  from: number;
  to: number;
  /** Where this take begins in the whole figure's time. */
  at: number;
  /** Captions, each in force from this timeline second. */
  captions: { from: number; text: string }[];
}

export interface Story {
  takes: Take[];
  duration: number;
  /**
   * Whole-figure times where the picture is settled: the quiet start, then
   * the end of each change. Step moves between these.
   */
  stops: Stop[];
  /** Per take: the whole-figure time to jump to so a step into it shows its cause. */
  leads: number[];
}

export interface Stop {
  g: number;
  take: number;
}

export interface Frame {
  take: number;
  timeline: Timeline;
  /** Timeline second to draw. */
  t: number;
  /** 0 to 1: how far the take has dissolved in. */
  alpha: number;
}

const name = (asn: number) => `AS${asn}`;

function buildTake(
  script: ScriptOp[],
  skip: number,
  captions: (timeline: Timeline) => { from: number; text: string }[],
  at: number,
): Take {
  const timeline = simulate(TOPOLOGY, script);
  // A take after the first starts on the settled picture of its own preroll.
  const from = skip > 0 ? timeline.stops[skip - 1].t : 0;
  const to = timeline.stops[timeline.stops.length - 1].t + HOLD;
  return { timeline, from, to, at, captions: captions(timeline) };
}

export function buildStory(): Story {
  const originate: ScriptOp = { op: "originate", as: TOPOLOGY.origin };
  const takes: Take[] = [];
  let at = 0;
  const push = (take: Take) => {
    takes.push(take);
    at += take.to - take.from;
  };

  push(
    buildTake(
      [originate],
      0,
      (tl) => {
        // The moment the long link's announcement lands and the far ASes change their minds.
        const flip = tl.best[FOCUS][1]?.t ?? tl.stops[0].t;
        return [
          {
            from: 0,
            text:
              `${name(ORIGIN_ASN)} originates ${PREFIX}. Each AS that hears it puts its own number at the front of the AS_PATH before passing it on, so the path grows by one AS per hop.`,
          },
          {
            from: flip - 0.6,
            text:
              "The long link is the slowest, so its announcement arrives last. Its AS_PATH is the shortest, so every AS on that side switches to it. AS_PATH counts ASes crossed, not distance.",
          },
        ];
      },
      at,
    ),
  );

  push(
    buildTake(
      [originate, { op: "linkDown", link: LONG_LINK }],
      1,
      (tl) => [
        {
          from: 0,
          text: "Each AS forwards along the shortest AS_PATH it holds. The longer ones stay in its table, unused.",
        },
        {
          from: tl.stops[1].opAt,
          text: "The long link fails. The ASes that used it withdraw the route, and each falls back to the next path it already holds or waits for a neighbor to offer one.",
        },
      ],
      at,
    ),
  );

  push(
    buildTake(
      [originate, { op: "originate", as: TOPOLOGY.rogue }, { op: "validate" }],
      1,
      (tl) => [
        {
          from: 0,
          text: "Each AS forwards along the shortest AS_PATH it holds.",
        },
        {
          from: tl.stops[1].opAt,
          text: `${name(ROGUE_ASN)} announces the same prefix as if it owned it. A path starts at its origin, so for the ASes beside it this one is shorter, and they take it.`,
        },
        {
          from: tl.stops[2].opAt,
          text: `Origin validation is switched on. A ROA names ${name(ORIGIN_ASN)} as the only valid origin, so a route that ends at ${name(ROGUE_ASN)} is Invalid and is dropped. The ASes return to the paths they already held. Validation checks the origin only.`,
        },
      ],
      at,
    ),
  );

  // The picture is settled at the end of each change. The first stop is the
  // quiet start, a beat in, so a step back lands on a full picture.
  const stops: Stop[] = [{ g: FADE, take: 0 }];
  const leads: number[] = [];
  takes.forEach((take, index) => {
    // After the first take, stop 0 of the timeline is the preroll, not a change.
    const first = index === 0 ? 0 : 1;
    for (const stop of take.timeline.stops.slice(first)) {
      stops.push({ g: take.at + stop.t - take.from, take: index });
    }
    // A step into a take starts a beat before its first change, not at its top.
    const opAt = take.timeline.stops[first].opAt;
    leads.push(index === 0 ? FADE : take.at + Math.max(FADE, opAt - take.from - 0.8));
  });

  return { takes, duration: at, stops, leads };
}

/** Which take a whole-figure time falls in, and where in it. */
export function frameAt(story: Story, g: number): Frame {
  const clamped = Math.min(Math.max(g, 0), story.duration - 1e-6);
  let index = story.takes.length - 1;
  for (let i = 0; i < story.takes.length; i++) {
    if (clamped < story.takes[i].at + (story.takes[i].to - story.takes[i].from)) {
      index = i;
      break;
    }
  }
  const take = story.takes[index];
  const local = clamped - take.at;
  const length = take.to - take.from;
  const alpha = Math.min(1, local / FADE, (length - local) / FADE);
  return { take: index, timeline: take.timeline, t: take.from + local, alpha: Math.max(0, alpha) };
}

export interface Readout {
  /** The AS under the picture. */
  as: number;
  rows: { path: readonly number[]; best: boolean; rogue: boolean }[];
}

/** What the focus AS holds at this moment: every path it has heard, best first. */
export function readoutAt(frame: Frame): Readout {
  const best = bestAt(frame.timeline, FOCUS, frame.t).route;
  const rows = ribAt(frame.timeline, ASNS, FOCUS, frame.t).map(({ from, path }) => ({
    path,
    best: best !== null && best.from === from,
    rogue: path[path.length - 1] === ROGUE_ASN,
  }));
  return { as: ASNS[FOCUS], rows };
}

export function captionAt(story: Story, frame: Frame): string {
  const captions = story.takes[frame.take].captions;
  let text = captions[0].text;
  for (const c of captions) if (c.from <= frame.t) text = c.text;
  return text;
}
