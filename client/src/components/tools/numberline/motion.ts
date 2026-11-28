/**
 * The motion of the address line: every number that is drawn is a critically
 * damped spring chasing a target.
 *
 * Springs and not a fixed-duration tween because the list is edited while
 * typing. A new target can arrive halfway through a slide, and a spring takes
 * it up from where the bar is, moving at the speed it had, so the bar bends
 * toward its new place instead of jerking back to the start of a new curve.
 * Critical damping because the point is arrival: no overshoot, no ringing,
 * and a start with zero velocity so a bar eases out of rest.
 *
 * React owns what exists and where it is going. This file owns where each
 * thing is right now. Nothing here touches the DOM, so with reduced motion
 * the same reconcile() runs with `snap` and every value lands on its target
 * in one step.
 */

export type Kind = "bar" | "tick" | "span" | "frame";

/** Indices into the value array of each kind, so call sites read as names. */
export const BAR = { x: 0, w: 1, y: 2, h: 3, alpha: 4, label: 5, shift: 6 } as const;
export const TICK = { x: 0, alpha: 1, label: 2 } as const;
export const SPAN = { x: 0, w: 1, alpha: 2 } as const;
export const FRAME = { height: 0, axis: 1 } as const;

/** What a drawn thing needs that is not a number and does not animate. */
export interface Props {
  kind: Kind;
  /** Bars: how many blocks hold this one, which also orders them so holders paint first. */
  depth: number;
  /** Bars: the block as written. Ticks: the address. */
  text: string;
  /** Ticks: where the label sits against its mark, so it stays inside the frame. */
  anchor: "start" | "middle" | "end";
  /** Bars: a holder keeps its label in a strip along the top, anything else centers it. */
  labelInStrip: boolean;
}

export interface Item {
  key: string;
  /** Bars: the entry's place in the pasted list, to carry a bar across an edit of its own line. */
  slot: string | null;
  /** Where the thing is going. */
  target: number[];
  props: Props;
}

export interface Entity {
  key: string;
  slot: string | null;
  vals: number[];
  vel: number[];
  target: number[];
  props: Props;
  leaving: boolean;
}

/** Radians per second. About half a second to settle to the pixel, which is slow enough to follow and fast enough to wait for. */
const OMEGA = 15;

/** Below this distance and speed a value is on its target. Pixels, or alpha units for the fades. */
const REST = 0.02;

/** Where a thing that has just appeared starts: its own place, flat and clear, so it unfolds rather than flies in. */
function enterFrom(kind: Kind, target: number[]): number[] {
  const from = [...target];
  if (kind === "bar") {
    from[BAR.y] = target[BAR.y] + target[BAR.h] / 2;
    from[BAR.h] = 0;
    from[BAR.alpha] = 0;
    from[BAR.label] = 0;
  } else if (kind === "tick") {
    from[TICK.alpha] = 0;
    from[TICK.label] = 0;
  } else if (kind === "span") {
    from[SPAN.alpha] = 0;
  }
  return from;
}

/** Where a thing that is going away ends up: the reverse of arriving. */
function leaveTo(kind: Kind, vals: number[]): number[] {
  const to = [...vals];
  if (kind === "bar") {
    to[BAR.y] = vals[BAR.y] + vals[BAR.h] / 2;
    to[BAR.h] = 0;
    to[BAR.alpha] = 0;
    to[BAR.label] = 0;
  } else if (kind === "tick") {
    to[TICK.alpha] = 0;
    to[TICK.label] = 0;
  } else if (kind === "span") {
    to[SPAN.alpha] = 0;
  }
  return to;
}

function alphaIndex(kind: Kind): number {
  return kind === "bar" ? BAR.alpha : kind === "tick" ? TICK.alpha : SPAN.alpha;
}

/**
 * Brings the entities in line with a new set of items.
 *
 *   - An item whose key exists keeps its position and speed and gets a new target.
 *   - A bar with a new key but the slot of a bar that is going away takes over
 *     that bar's position, so editing "10.0.0.0/8" into "10.0.0.0/16" resizes
 *     one bar and does not delete one and draw another.
 *   - Anything else is new and unfolds in place.
 *   - What is no longer asked for fades out where it stands.
 *
 * With `snap` every entity is replaced by its target and nothing leaves
 * slowly. The first draw and a change of width use it, and so does reduced
 * motion.
 */
export function reconcile(entities: Map<string, Entity>, items: Item[], snap: boolean): void {
  if (snap) {
    entities.clear();
    for (const item of items) {
      entities.set(item.key, {
        key: item.key,
        slot: item.slot,
        vals: [...item.target],
        vel: item.target.map(() => 0),
        target: [...item.target],
        props: item.props,
        leaving: false,
      });
    }
    return;
  }

  const wanted = new Set(items.map((item) => item.key));
  // Bars that were drawn and are not asked for again, by slot, as donors for an edited entry.
  const donors = new Map<string, Entity>();
  for (const entity of entities.values()) {
    if (entity.props.kind === "bar" && entity.slot !== null && !wanted.has(entity.key) && !entity.leaving) {
      donors.set(entity.slot, entity);
    }
  }

  for (const item of items) {
    const existing = entities.get(item.key);
    if (existing) {
      existing.target = [...item.target];
      existing.props = item.props;
      existing.slot = item.slot;
      existing.leaving = false;
      continue;
    }
    const donor = item.slot !== null ? donors.get(item.slot) : undefined;
    if (donor) {
      donors.delete(item.slot as string);
      entities.delete(donor.key);
      entities.set(item.key, { ...donor, key: item.key, slot: item.slot, target: [...item.target], props: item.props, leaving: false });
      continue;
    }
    const from = enterFrom(item.props.kind, item.target);
    entities.set(item.key, {
      key: item.key,
      slot: item.slot,
      vals: from,
      vel: from.map(() => 0),
      target: [...item.target],
      props: item.props,
      leaving: false,
    });
  }

  for (const entity of entities.values()) {
    if (wanted.has(entity.key) || entity.props.kind === "frame") continue;
    entity.leaving = true;
    entity.target = leaveTo(entity.props.kind, entity.vals);
  }
}

/**
 * Advances every entity by `dt` seconds, drops the ones that have finished
 * leaving, and says whether anything is still moving. The closed form of a
 * critically damped spring, so the result does not depend on the step size.
 */
export function step(entities: Map<string, Entity>, dt: number): boolean {
  let moving = false;
  const decay = Math.exp(-OMEGA * dt);
  for (const entity of entities.values()) {
    let settled = true;
    for (let i = 0; i < entity.vals.length; i += 1) {
      const offset = entity.vals[i] - entity.target[i];
      const push = entity.vel[i] + OMEGA * offset;
      entity.vals[i] = entity.target[i] + (offset + push * dt) * decay;
      entity.vel[i] = (entity.vel[i] - OMEGA * push * dt) * decay;
      if (Math.abs(entity.vals[i] - entity.target[i]) < REST && Math.abs(entity.vel[i]) < REST) {
        entity.vals[i] = entity.target[i];
        entity.vel[i] = 0;
      } else {
        settled = false;
      }
    }
    if (settled && entity.leaving && entity.vals[alphaIndex(entity.props.kind)] <= REST) {
      entities.delete(entity.key);
    } else if (!settled) {
      moving = true;
    }
  }
  return moving;
}
