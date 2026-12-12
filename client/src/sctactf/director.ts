/**
 * State and motion for the CTF rack scene. No React in here.
 *
 * Two kinds of state live in this file and they are kept apart on purpose:
 *
 *   - The snapshot is what React needs to know: which mode, which team
 *     servers exist, what size they are. It is replaced only when one of
 *     those changes, so a scoreboard poll that reports the same teams in the
 *     same order re-renders nothing.
 *   - Everything that moves (the camera, a server on its way to a new slot,
 *     a light fading out) is plain mutable data, written to the three.js
 *     objects once per drawn frame by update(). React never sees it.
 *
 * Time is always the caller's: update() is given the frame's timestamp and
 * the API calls read the same clock, so nothing here starts a timer of its
 * own and a scene that is not being drawn costs nothing.
 */
import { Color, Vector3 } from "three";
import type {
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PointLight,
} from "three";
import {
  ACCENT_HEX,
  RACK_DEPTH,
  RACK_FEET_HEIGHT,
  RACK_INNER_WIDTH,
  RACK_LAYOUT,
  RACK_TOTAL_HEIGHT,
  RACK_TOTAL_WIDTH,
  RACK_UNITS,
  U,
  type GearSlot,
} from "@/components/cinematic/rack3d/rackConfig";

export type Mode = "gate" | "board";
export type FlashKind = "ok" | "deny";

export interface Team {
  id: string;
  name: string;
  color: string;
  rank: number;
  points: number;
}

export type Anchors = Record<string, { x: number; y: number }>;

/** One team server, as far as React is concerned. */
export interface Unit {
  id: string;
  /** Always "#rrggbb". */
  color: string;
  /** First place with points on the board: its status LEDs run lime. */
  lead: boolean;
}

export interface Snapshot {
  mode: Mode;
  sizeU: 1 | 2;
  units: Unit[];
  /** Real gear kept at the foot of the board rack. */
  base: GearSlot[];
}

/** Where the scene is being shown, as far as the camera needs to know. */
export interface Viewport {
  /** The host element, in CSS pixels. */
  width: number;
  height: number;
  /** One CSS vh in pixels. Not height / 100 on a phone with its toolbar up. */
  vh: number;
  /** The page is in its desktop layout: its (min-width: 1024px) rules apply. */
  desktop: boolean;
}

/** The three.js objects update() writes to. The stage fills these in. */
export interface Rig {
  camera: PerspectiveCamera | null;
  flash: DirectionalLight | null;
  pulses: Array<PointLight | null>;
  nodes: Map<string, Group>;
  bars: Map<string, Mesh>;
  glows: Map<string, Mesh>;
}

/* ------------------------------------------------------------------ */
/* Geometry shared with the stage                                      */
/* ------------------------------------------------------------------ */

/** Front face of a chassis, as ServerChassis places it. */
export const FACE_Z = RACK_DEPTH / 2 - 0.001;
/** The identity light bar sits on the left ear and laps onto the post. */
export const BAR_X = -(RACK_INNER_WIDTH / 2 + 0.009);
export const BAR_WIDTH = 0.012;
/** Outer edge of the right ear: where a leader line leaves the server. */
const ANCHOR_X = RACK_INNER_WIDTH / 2 + 0.008;

/** Teams up to this many get a 2U server each; more than this, 1U. */
const MAX_2U_TEAMS = 18;

/** The UPS and the archive shelf from the home rack, U1 to U6. */
const BASE_GEAR = RACK_LAYOUT.filter((slot) => slot.u + slot.size - 1 <= 6);

const FALLBACK_COLOR = "#8a8f98";

/* ------------------------------------------------------------------ */
/* Timing                                                              */
/* ------------------------------------------------------------------ */

const TRAVEL_MS = 700;
const PULSE_MS = 2000;
const CAMERA_MS = 900;
const FLASH_MS: Record<FlashKind, number> = { ok: 900, deny: 520 };
const FLASH_PEAK: Record<FlashKind, number> = { ok: 3.2, deny: 2.8 };
const FLASH_HEX: Record<FlashKind, string> = {
  ok: ACCENT_HEX.signal,
  deny: ACCENT_HEX.danger,
};

/** How far a moving server comes out of the rack, nearest and farthest. */
const PULL_NEAR = 0.1;
const PULL_FAR = 0.3;
/** A team that joins a running board slides in from here. */
const ENTER_PULL = 0.34;

const PULSE_LIGHT_PEAK = 0.42;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeInOut = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Quick rise, short hold, long fade: a solve landing.
 * `from` is the level it starts at, so a second solve while the first is
 * still fading climbs from where the light is rather than dropping to dark
 * first.
 */
function pulseLevel(t: number, from: number) {
  if (t < 0.06) return mix(from, 1, t / 0.06);
  return 1 - smooth(0.28, 1, t);
}

/**
 * One swell and a decay, with no second peak. Like the pulse it starts from
 * the level it finds, so a code refused twice in a second is one light that
 * stays up, not two flashes.
 */
function flashLevel(t: number, from: number) {
  if (t < 0.1) return mix(from, 1, t / 0.1);
  const d = (t - 0.1) / 0.9;
  return (1 - d) * (1 - d);
}

/**
 * A team's color as "#rrggbb", or a neutral gray when it is not a hex color.
 * Checked here rather than handed to THREE.Color, which accepts far more
 * than hex and logs a console warning for whatever it cannot read.
 */
function hexColor(raw: unknown): string {
  if (typeof raw !== "string") return FALLBACK_COLOR;
  const s = raw.trim().toLowerCase();
  const long = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(s);
  if (long) return `#${long[1]}`;
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?$/.exec(s);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  return FALLBACK_COLOR;
}

/* ------------------------------------------------------------------ */
/* Camera framing                                                      */
/* ------------------------------------------------------------------ */

/**
 * Where the rack should sit on screen, and from which side it is seen.
 * In CSS pixels of the host: the rack's projected outline is fitted inside
 * a w by h box centered on (cx, cy).
 */
interface Shot {
  azimuth: number;
  elevation: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/**
 * A solved camera.
 *
 * The camera always stands the same distance from the rack, so the rack is
 * the same object on every screen: same perspective, same fog, same angle
 * to the lights. Only two things answer to the host. The field of view sets
 * how large the rack is drawn, and shiftX and shiftY (CSS pixels, applied
 * as a view offset) slide the picture so the rack lands where it should
 * without the camera turning.
 */
interface Pose {
  x: number;
  y: number;
  z: number;
  fov: number;
  shiftX: number;
  shiftY: number;
}

const LOOK_AT: [number, number, number] = [0, RACK_TOTAL_HEIGHT / 2, 0];
/** Meters from the middle of the rack to the camera. */
const CAMERA_DISTANCE = 4.6;

/** The cabinet, feet to top panel. */
const BOX_MIN = [-RACK_TOTAL_WIDTH / 2, 0, -RACK_DEPTH / 2];
const BOX_MAX = [RACK_TOTAL_WIDTH / 2, RACK_TOTAL_HEIGHT, RACK_DEPTH / 2];

/**
 * The side each mode sees the rack from, in radians.
 *
 * The gate looks from the rack's right, so the front faces the text on the
 * left of the page. The board looks from its left, so the front faces the
 * rows on the right and the edge the leader lines leave from is the rack's
 * own outline, with nothing of the cabinet behind it.
 */
export const VIEW: Record<Mode, { azimuth: number; elevation: number }> = {
  gate: { azimuth: 0.27, elevation: 0.08 },
  board: { azimuth: -0.2, elevation: 0.07 },
};

function shotFor(mode: Mode, view: Viewport): Shot {
  const { width, height, vh } = view;
  if (mode === "gate") {
    // The code screen shows a line drawing of a rack until this scene has a
    // frame to put in its place (#rackHost:empty::before in the page's
    // enter.css). These are that rule's numbers, so the 3D rack appears
    // where the drawing stood and the swap does not jump. Change one side
    // and the other has to follow.
    if (view.desktop) {
      // left:66%; top:52%; height:min(76vh,780px); centered on that point.
      return {
        ...VIEW.gate,
        cx: 0.66 * width,
        cy: 0.52 * height,
        w: Infinity,
        h: Math.min(76 * vh, 780),
      };
    }
    // left:50%; top:max(500px,64vh); height:max(420px,62vh); hung from its
    // top edge, so on a phone the rack rises from under the text and runs
    // off the bottom of the screen.
    const h = Math.max(420, 62 * vh);
    return {
      ...VIEW.gate,
      cx: 0.5 * width,
      cy: Math.max(500, 64 * vh) + h / 2,
      w: 0.92 * width,
      h,
    };
  }
  // The board: the left 40% of a landscape host, the middle of a portrait
  // one, blended in between so a window dragged through square does not
  // snap.
  const wide = smooth(0.85, 1.3, width / height);
  return {
    ...VIEW.board,
    cx: mix(0.5, 0.2, wide) * width,
    cy: 0.52 * height,
    w: mix(0.82, 0.35, wide) * width,
    h: 0.88 * height,
  };
}

function solvePose(shot: Shot, width: number, height: number): Pose {
  const ce = Math.cos(shot.elevation);
  // Unit vector from the rack toward the camera, and the camera itself.
  const dx = Math.sin(shot.azimuth) * ce;
  const dy = Math.sin(shot.elevation);
  const dz = Math.cos(shot.azimuth) * ce;
  const x = LOOK_AT[0] + dx * CAMERA_DISTANCE;
  const y = LOOK_AT[1] + dy * CAMERA_DISTANCE;
  const z = LOOK_AT[2] + dz * CAMERA_DISTANCE;
  // Camera right and up, for a camera that looks back along that vector.
  const rl = Math.hypot(dz, dx);
  const rx = dz / rl;
  const rz = -dx / rl;
  const ux = rz * dy;
  const uy = rx * dz - rz * dx;
  const uz = -rx * dy;

  // The cabinet's outline on the image plane, in units of tan(angle from
  // the view axis): the eight corners, divided by their depth.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < 8; i++) {
    const vx = (i & 1 ? BOX_MAX[0] : BOX_MIN[0]) - x;
    const vy = (i & 2 ? BOX_MAX[1] : BOX_MIN[1]) - y;
    const vz = (i & 4 ? BOX_MAX[2] : BOX_MIN[2]) - z;
    const depth = -(vx * dx + vy * dy + vz * dz);
    const px = (vx * rx + vz * rz) / depth;
    const py = (vx * ux + vy * uy + vz * uz) / depth;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  // Pixels per unit of tan: the largest scale at which the outline fits.
  const k = Math.min(shot.w / (maxX - minX), shot.h / (maxY - minY));
  return {
    x,
    y,
    z,
    fov: (Math.atan(height / 2 / k) * 360) / Math.PI,
    shiftX: shot.cx - (width / 2 + ((minX + maxX) / 2) * k),
    shiftY: shot.cy - (height / 2 - ((minY + maxY) / 2) * k),
  };
}

function mixPose(a: Pose, b: Pose, t: number): Pose {
  return {
    x: mix(a.x, b.x, t),
    y: mix(a.y, b.y, t),
    z: mix(a.z, b.z, t),
    fov: mix(a.fov, b.fov, t),
    shiftX: mix(a.shiftX, b.shiftX, t),
    shiftY: mix(a.shiftY, b.shiftY, t),
  };
}

/* ------------------------------------------------------------------ */
/* Team servers                                                        */
/* ------------------------------------------------------------------ */

/** Where one team server is, and where it is going. */
interface Motion {
  y: number;
  z: number;
  fromY: number;
  fromZ: number;
  toY: number;
  /** Timestamp the current move began, or -1 at rest. */
  start: number;
  pull: number;
  entering: boolean;
  /** Timestamp of the last pulse, or -1. */
  pulseAt: number;
  /** Pulse level when that pulse began, and as last drawn. */
  pulseFrom: number;
  pulseNow: number;
  color: Color;
}

/**
 * Give each group of movers its own depth.
 *
 * Servers that shift by the same amount in the same direction keep their
 * spacing and cannot meet, so they share a depth. Two groups that shift by
 * different amounts can cross, so the one going farther comes out farther
 * and passes in front. On a tie the one moving up is in front: it is the one
 * that just scored.
 */
function assignPull(movers: Motion[]) {
  const groups = new Map<number, Motion[]>();
  for (const m of movers) {
    const key = Math.round(((m.toY - m.fromY) / U) * 4) / 4;
    const group = groups.get(key);
    if (group) group.push(m);
    else groups.set(key, [m]);
  }
  const keys = [...groups.keys()].sort((a, b) => Math.abs(b) - Math.abs(a) || b - a);
  keys.forEach((key, i) => {
    const pull =
      keys.length === 1
        ? (PULL_NEAR + PULL_FAR) / 2
        : mix(PULL_FAR, PULL_NEAR, i / (keys.length - 1));
    for (const m of groups.get(key)!) m.pull = pull;
  });
}

const WHITE = new Color("#ffffff");

export class Director {
  readonly rig: Rig = {
    camera: null,
    flash: null,
    pulses: [null, null],
    nodes: new Map(),
    bars: new Map(),
    glows: new Map(),
  };

  /**
   * No idle animation and no tweens: a move lands at once and a pulse or a
   * flash is held steady instead of faded. Set for reduced motion, and by
   * the frame loop when the machine cannot keep up.
   */
  still: boolean;

  private snapshot: Snapshot;
  private listeners = new Set<() => void>();
  private order: string[] = [];
  private motion = new Map<string, Motion>();

  /** True once React has built the scene: a drawn frame now shows a rack. */
  ready = false;

  private view: Viewport = { width: 0, height: 0, vh: 0, desktop: false };
  private poses: Partial<Record<Mode, Pose>> = {};
  private camFrom: Pose | null = null;
  private camStart = 0;
  private lastPose: Pose | null = null;

  private flashKind: FlashKind = "ok";
  private flashAt = -1;
  private flashFrom = 0;
  private flashNow = 0;
  private flashColor = new Color();

  private readonly v = new Vector3();

  constructor(
    mode: Mode,
    still: boolean,
    private readonly env: {
      /** The clock update() is called with. */
      now: () => number;
      /** Something changed: draw a frame. */
      touch: () => void;
      /** Draw a frame this many ms from now, for the end of a held state. */
      wake: (ms: number) => void;
    },
  ) {
    this.still = still;
    this.snapshot = { mode, sizeU: 2, units: [], base: BASE_GEAR };
  }

  /* -------------------------- React side -------------------------- */

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = () => this.snapshot;

  private publish(next: Snapshot) {
    this.snapshot = next;
    for (const fn of this.listeners) fn();
  }

  /** The stage calls this after every React commit. */
  committed() {
    this.ready = true;
    this.env.touch();
  }

  /* ---------------------------- The API --------------------------- */

  setMode(mode: Mode) {
    if (mode === this.snapshot.mode) return;
    if (!this.still && this.lastPose) {
      this.camFrom = this.lastPose;
      this.camStart = this.env.now();
    }
    // Whatever was mid-flight is not worth watching through a cut.
    for (const m of this.motion.values()) this.settle(m);
    this.publish({ ...this.snapshot, mode });
    this.env.touch();
  }

  setTeams(list: Team[]) {
    const now = this.env.now();
    const seen = new Set<string>();
    const ranked = list
      .filter((t) => {
        if (!t || typeof t.id !== "string" || t.id === "" || seen.has(t.id)) return false;
        seen.add(t.id);
        return true;
      })
      .map((team, index) => ({
        team,
        index,
        rank: Number.isFinite(Number(team.rank)) ? Number(team.rank) : Infinity,
      }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      // A 42U rack holds 42 servers. Anything past that is not drawn.
      .slice(0, RACK_UNITS)
      .map((entry) => entry.team);

    const sizeU = ranked.length > MAX_2U_TEAMS ? 1 : 2;
    const free = RACK_UNITS - ranked.length * sizeU;
    const base = BASE_GEAR.filter((slot) => slot.u + slot.size - 1 <= free);

    // The first roster, and any roster nobody is looking at, is placed
    // rather than flown in.
    const animate =
      this.snapshot.mode === "board" && !this.still && this.order.length > 0;

    const next = new Map<string, Motion>();
    const movers: Motion[] = [];
    const units: Unit[] = ranked.map((team, i) => {
      const toY = RACK_FEET_HEIGHT + (RACK_UNITS - i * sizeU - sizeU / 2) * U;
      const color = hexColor(team.color);
      let m = this.motion.get(team.id);
      if (!m) {
        m = {
          y: toY,
          z: 0,
          fromY: toY,
          fromZ: 0,
          toY,
          start: -1,
          pull: 0,
          entering: false,
          pulseAt: -1,
          pulseFrom: 0,
          pulseNow: 0,
          color: new Color(color),
        };
        if (animate) {
          m.entering = true;
          m.start = now;
          m.z = m.fromZ = ENTER_PULL;
        }
      } else if (Math.abs(toY - m.toY) > 1e-6) {
        m.toY = toY;
        if (animate) {
          m.fromY = m.y;
          m.fromZ = m.z;
          m.start = now;
          m.entering = false;
          movers.push(m);
        } else {
          this.settle(m);
        }
      }
      m.color.set(color);
      next.set(team.id, m);
      return {
        id: team.id,
        color,
        lead: Number(team.rank) === 1 && Number(team.points) > 0,
      };
    });
    assignPull(movers);
    this.motion = next;
    this.order = units.map((u) => u.id);

    const prev = this.snapshot;
    const same =
      prev.sizeU === sizeU &&
      prev.base.length === base.length &&
      prev.units.length === units.length &&
      prev.units.every(
        (u, i) => u.id === units[i].id && u.color === units[i].color && u.lead === units[i].lead,
      );
    if (!same) this.publish({ mode: prev.mode, sizeU, units, base });
    this.env.touch();
  }

  pulse(id: string) {
    const m = this.motion.get(id);
    if (!m) return;
    m.pulseFrom = m.pulseNow;
    m.pulseAt = this.env.now();
    this.env.wake(PULSE_MS + 30);
    this.env.touch();
  }

  flash(kind: FlashKind) {
    this.flashKind = kind;
    this.flashFrom = this.flashNow;
    this.flashAt = this.env.now();
    this.flashColor.set(FLASH_HEX[kind]);
    this.env.wake(FLASH_MS[kind] + 30);
    this.env.touch();
  }

  setStill(still: boolean) {
    if (still === this.still) return;
    this.still = still;
    this.env.touch();
  }

  resize(view: Viewport) {
    this.view = view;
    this.poses = {};
    this.camFrom = null;
  }

  /* --------------------------- Per frame -------------------------- */

  private settle(m: Motion) {
    m.y = m.toY;
    m.z = 0;
    m.start = -1;
    m.entering = false;
  }

  private poseFor(mode: Mode): Pose {
    let pose = this.poses[mode];
    if (!pose) {
      pose = solvePose(shotFor(mode, this.view), this.view.width, this.view.height);
      this.poses[mode] = pose;
    }
    return pose;
  }

  /**
   * Write this frame's state to the three.js objects.
   * `now` is in ms and drives every tween; `time` is the scene clock in
   * seconds, which stops when the scene is still, and drives the idle drift.
   */
  update(now: number, time: number) {
    const rig = this.rig;
    const { width, height } = this.view;
    const mode = this.snapshot.mode;
    const still = this.still;
    if (width <= 0 || height <= 0) return;

    // Camera.
    const target = this.poseFor(mode);
    let pose = target;
    let gate = mode === "gate" ? 1 : 0;
    if (this.camFrom) {
      const t = (now - this.camStart) / CAMERA_MS;
      if (t >= 1 || still) {
        this.camFrom = null;
      } else {
        const e = easeInOut(clamp01(t));
        pose = mixPose(this.camFrom, target, e);
        gate = mode === "gate" ? e : 1 - e;
      }
    }
    this.lastPose = pose;
    const camera = rig.camera;
    if (camera) {
      // The board camera is fixed, so the leader lines hold still. Only the
      // gate drifts, and only while motion is allowed.
      const drift = still ? 0 : gate;
      camera.position.set(
        pose.x + Math.sin(time * 0.21) * 0.14 * drift,
        pose.y + Math.sin(time * 0.16 + 1.3) * 0.04 * drift,
        pose.z,
      );
      camera.lookAt(LOOK_AT[0], LOOK_AT[1], LOOK_AT[2]);
      camera.fov = pose.fov;
      camera.aspect = width / height;
      camera.setViewOffset(width, height, -pose.shiftX, -pose.shiftY, width, height);
      camera.updateMatrixWorld();
    }

    // Team servers.
    let lit0: Motion | null = null;
    let lit1: Motion | null = null;
    let level0 = 0;
    let level1 = 0;
    for (const id of this.order) {
      const m = this.motion.get(id)!;
      if (m.start >= 0) {
        const t = (now - m.start) / TRAVEL_MS;
        if (t >= 1 || still) {
          this.settle(m);
        } else if (m.entering) {
          m.z = ENTER_PULL * (1 - easeOut(t));
        } else {
          // Out, across, in: the vertical move happens while the server is
          // clear of the ones it is passing.
          const out = smooth(0, 0.28, t);
          const back = smooth(0.72, 1, t);
          m.y = mix(m.fromY, m.toY, easeInOut(clamp01((t - 0.12) / 0.76)));
          m.z = m.fromZ * (1 - out) + m.pull * out * (1 - back);
        }
      }
      const node = rig.nodes.get(id);
      if (node) node.position.set(0, m.y, m.z);

      let level = 0;
      if (m.pulseAt >= 0) {
        const t = (now - m.pulseAt) / PULSE_MS;
        if (t >= 1) m.pulseAt = -1;
        else level = still ? 1 : pulseLevel(t, m.pulseFrom);
      }
      m.pulseNow = level;
      const bar = rig.bars.get(id);
      if (bar) {
        bar.scale.x = 1 + 1.3 * level;
        (bar.material as MeshBasicMaterial).color.copy(m.color).lerp(WHITE, 0.25 * level);
      }
      const glow = rig.glows.get(id);
      if (glow) {
        glow.visible = level > 0.003;
        (glow.material as MeshBasicMaterial).opacity = 0.75 * level;
      }
      // The two most recent pulses get a real light. A third at the same
      // moment still brightens its bar.
      if (level > 0) {
        if (!lit0 || m.pulseAt > lit0.pulseAt) {
          lit1 = lit0;
          level1 = level0;
          lit0 = m;
          level0 = level;
        } else if (!lit1 || m.pulseAt > lit1.pulseAt) {
          lit1 = m;
          level1 = level;
        }
      }
    }
    this.aim(rig.pulses[0], lit0, level0);
    this.aim(rig.pulses[1], lit1, level1);

    // Gate flash.
    let flash = 0;
    if (this.flashAt >= 0) {
      const t = (now - this.flashAt) / FLASH_MS[this.flashKind];
      if (t >= 1) this.flashAt = -1;
      else flash = still ? 0.35 : flashLevel(t, this.flashFrom);
    }
    this.flashNow = flash;
    if (rig.flash) {
      rig.flash.color.copy(this.flashColor);
      rig.flash.intensity = FLASH_PEAK[this.flashKind] * flash;
    }
  }

  private aim(light: PointLight | null, m: Motion | null, level: number) {
    if (!light) return;
    if (!m) {
      light.intensity = 0;
      return;
    }
    light.color.copy(m.color);
    // Close to the face, so the light falls on this server and not its
    // neighbors.
    light.position.set(BAR_X + 0.09, m.y, FACE_Z + m.z + 0.07);
    light.intensity = PULSE_LIGHT_PEAK * level;
  }

  /**
   * Screen position of each team server's front right edge at its vertical
   * center, in CSS pixels from the host's top left. Empty outside the board.
   * Reads the camera as update() left it.
   */
  anchors(): Anchors {
    const out: Anchors = {};
    const camera = this.rig.camera;
    const { width, height } = this.view;
    if (!camera || this.snapshot.mode !== "board" || width <= 0 || height <= 0) return out;
    for (const id of this.order) {
      const m = this.motion.get(id)!;
      this.v.set(ANCHOR_X, m.y, FACE_Z + m.z).project(camera);
      out[id] = {
        x: Math.round((this.v.x * 0.5 + 0.5) * width * 10) / 10,
        y: Math.round((0.5 - this.v.y * 0.5) * height * 10) / 10,
      };
    }
    return out;
  }
}
