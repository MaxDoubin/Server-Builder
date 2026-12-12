/**
 * The scene graph of the CTF rack: the home page's rack parts, lit the way
 * the home page lights them, with the gear swapped for team servers on the
 * scoreboard.
 *
 * Nothing in this file animates. The rack parts blink their own LEDs from
 * fiber's frame clock, and everything the CTF adds (the camera, a server
 * changing slots, a light fading) is written by the Director once per frame
 * through the refs collected here.
 */
import {
  Component,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  PlaneGeometry,
  type DirectionalLight,
  type Group,
  type Mesh,
  type PointLight,
} from "three";
import { Cables } from "@/components/cinematic/rack3d/parts/Cables";
import { PDU } from "@/components/cinematic/rack3d/parts/PDU";
import { RackFrame } from "@/components/cinematic/rack3d/parts/RackFrame";
import { ServerChassis } from "@/components/cinematic/rack3d/parts/ServerChassis";
import {
  RACK_FEET_HEIGHT,
  RACK_LAYOUT,
  RACK_TOTAL_HEIGHT,
  U,
  type GearSlot,
} from "@/components/cinematic/rack3d/rackConfig";
import { bakeStatic } from "./bake";
import { BAR_WIDTH, BAR_X, FACE_Z, VIEW, type Director, type Mode } from "./director";

/* ------------------------------------------------------------------ */
/* Lights                                                              */
/* ------------------------------------------------------------------ */

/**
 * Where a light has to stand for the front panels to mirror it into the
 * camera of a given mode.
 *
 * The chassis are dark metal. Lit from anywhere else they return almost
 * nothing, which is why the rack is dark; lit from here, every front face
 * catches the light at once. The CTF's own two lights use that: a modest
 * light reads across the whole rack without being bright enough to wash
 * the LEDs out.
 */
function mirrorOfView(mode: Mode): [number, number, number] {
  const { azimuth, elevation } = VIEW[mode];
  const ce = Math.cos(elevation);
  return [-Math.sin(azimuth) * ce * 4, -Math.sin(elevation) * 4, Math.cos(azimuth) * ce * 4];
}
const MIRROR_GATE = mirrorOfView("gate");
const MIRROR_BOARD = mirrorOfView("board");

/**
 * The home page's rig, light for light (ContinuousRackScene, at the bottom),
 * and four more that belong to the CTF:
 *
 *   - a neutral fill on the board, so sixteen team servers read as servers
 *     from the back of a classroom and all of them are lit alike
 *   - the gate's flash, lime for an accepted code and red for a refused one
 *   - two small lights for the servers of teams that just scored
 *
 * All four are always in the scene, at zero intensity when idle, rather
 * than added when needed. three.js compiles its shaders for a given number
 * of lights, so a light that first appeared with a flash would stall that
 * very frame while every material recompiled.
 */
function Lights({ director, mode }: { director: Director; mode: Mode }) {
  const flash = useCallback(
    (light: DirectionalLight | null) => {
      director.rig.flash = light;
    },
    [director],
  );
  const pulse0 = useCallback(
    (light: PointLight | null) => {
      director.rig.pulses[0] = light;
    },
    [director],
  );
  const pulse1 = useCallback(
    (light: PointLight | null) => {
      director.rig.pulses[1] = light;
    },
    [director],
  );

  // On the home page the colored point lights hang just in front of the
  // gear, which puts a lime bloom on whatever sits at 62% of the rack's
  // height. On the board that would be one team's server, singled out for
  // no reason, so there they move inside the cabinet: they light the empty
  // bays and the rear rails, and a server that fills the bay hides them.
  const front = mode === "gate" ? 1 : 0;

  return (
    <>
      <directionalLight position={[2.5, 3.0, 2.2]} intensity={2.0} color="#d7e4ff" />
      <directionalLight position={[-1.5, 0.6, 1.5]} intensity={0.34} color="#ffd1a1" />
      <directionalLight position={[-1.2, 2.4, -1.6]} intensity={0.42} color="#64e6ff" />
      <hemisphereLight args={["#2a3550", "#060812", 0.28]} />

      <pointLight
        position={[0, RACK_TOTAL_HEIGHT * 0.62, 0.6 * front]}
        intensity={0.55}
        distance={1.8}
        color="#c7f000"
      />
      <pointLight
        position={[0, RACK_TOTAL_HEIGHT * 0.32, 0.6 * front]}
        intensity={0.38}
        distance={1.4}
        color="#64e6ff"
      />
      <pointLight
        position={[0.4, RACK_TOTAL_HEIGHT * 0.92, -0.2]}
        intensity={0.22}
        distance={2.4}
        color="#64e6ff"
      />
      <pointLight
        position={[-0.35 * front, RACK_TOTAL_HEIGHT * 0.12, 0.45 * front]}
        intensity={0.18}
        distance={1.2}
        color="#ff9a1f"
      />

      <directionalLight
        position={MIRROR_BOARD}
        intensity={mode === "board" ? 0.7 : 0}
        color="#d7e4ff"
      />
      <directionalLight
        ref={flash}
        position={mode === "gate" ? MIRROR_GATE : MIRROR_BOARD}
        intensity={0}
        color="#c7f000"
      />
      <pointLight ref={pulse0} intensity={0} distance={0.45} />
      <pointLight ref={pulse1} intensity={0} distance={0.45} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Floor                                                               */
/* ------------------------------------------------------------------ */

/**
 * A disc of floor that fades to nothing at its rim.
 *
 * The home page draws the rack on an 8m square of floor over an opaque
 * canvas. This canvas is transparent and sits on the page's own ground, so
 * a square would show its edges. Same material, but the alpha rides on the
 * vertices and runs out before the edge does.
 */
function buildFloor() {
  const radii = [0, 0.5, 0.9, 1.3, 1.7, 2.1, 2.5];
  const spokes = 48;
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  for (const r of radii) {
    const t = Math.min(1, Math.max(0, (r - 0.5) / 2));
    const alpha = 1 - t * t * (3 - 2 * t);
    for (let s = 0; s < spokes; s++) {
      const a = (s / spokes) * Math.PI * 2;
      position.push(Math.cos(a) * r, Math.sin(a) * r, 0);
      normal.push(0, 0, 1);
      color.push(1, 1, 1, alpha);
    }
  }
  for (let ring = 0; ring < radii.length - 1; ring++) {
    for (let s = 0; s < spokes; s++) {
      const a = ring * spokes + s;
      const b = ring * spokes + ((s + 1) % spokes);
      const c = a + spokes;
      const d = b + spokes;
      index.push(a, b, d, a, d, c);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(color, 4));
  geometry.setIndex(index);
  return geometry;
}

function Floor() {
  const geometry = useMemo(buildFloor, []);
  return (
    <mesh
      geometry={geometry}
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, 0.0004, 0]}
      renderOrder={-1}
    >
      <meshStandardMaterial
        color="#07080a"
        metalness={0.12}
        roughness={0.92}
        vertexColors
        transparent
        depthWrite={false}
      />
    </mesh>
  );
}

/* ------------------------------------------------------------------ */
/* The rack                                                            */
/* ------------------------------------------------------------------ */

/**
 * A group whose static surfaces are merged once its children have mounted,
 * and again whenever `of` changes. See bake.ts for what that buys.
 */
function Baked({ of, children }: { of: string; children: ReactNode }) {
  const group = useRef<Group>(null);
  useLayoutEffect(() => {
    if (!group.current) return;
    try {
      return bakeStatic(group.current);
    } catch {
      // Unmerged is slower, not wrong. Draw the parts as they came.
      return;
    }
  }, [of]);
  return <group ref={group}>{children}</group>;
}

/** Frame, both PDUs and the cabling. Identical in both modes. */
const RackShell = memo(function RackShell() {
  const frame = useRef<Group>(null);

  // RackFrame brings its own square of floor. Hidden here, for the reason
  // given at buildFloor, without touching the part the home page uses.
  useLayoutEffect(() => {
    frame.current?.traverse((object) => {
      const mesh = object as Mesh;
      if (
        mesh.isMesh &&
        mesh.geometry instanceof PlaneGeometry &&
        mesh.geometry.parameters.width > 4
      ) {
        mesh.visible = false;
      }
    });
  }, []);

  return (
    <group>
      <group ref={frame}>
        <RackFrame />
      </group>
      <PDU side="right" />
      <PDU side="left" />
      <Cables />
    </group>
  );
});

/** One piece of the home rack's gear, in its own slot. */
const Gear = memo(function Gear({ slot, seed }: { slot: GearSlot; seed: number }) {
  return (
    <group position={[0, RACK_FEET_HEIGHT + (slot.u - 1 + slot.size / 2) * U, 0]}>
      <ServerChassis
        kind={slot.kind}
        sizeU={slot.size}
        accent={slot.accent}
        label={slot.label}
        seed={seed}
      />
    </group>
  );
});

/* ------------------------------------------------------------------ */
/* Team servers                                                        */
/* ------------------------------------------------------------------ */

/** A stable LED pattern per team, so a server looks the same in any slot. */
function seedOf(id: string) {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 9973;
  return 1 + (h % 211);
}

/**
 * The soft halo behind a pulsing identity bar: a plane that is white at its
 * center and black at its edge, drawn additively in the team's color. One
 * per server height, shared by every server of that height.
 */
const glowGeometries = new Map<number, PlaneGeometry>();
function glowGeometry(sizeU: number) {
  let geometry = glowGeometries.get(sizeU);
  if (!geometry) {
    const w = 0.13;
    const h = sizeU * U + 0.07;
    geometry = new PlaneGeometry(w, h, 8, 8);
    const position = geometry.getAttribute("position");
    const color: number[] = [];
    for (let i = 0; i < position.count; i++) {
      const r = Math.hypot(position.getX(i) / (w / 2), position.getY(i) / (h / 2));
      const v = Math.max(0, 1 - r);
      color.push(v * v, v * v, v * v);
    }
    geometry.setAttribute("color", new Float32BufferAttribute(color, 3));
    glowGeometries.set(sizeU, geometry);
  }
  return geometry;
}

const TeamServer = memo(function TeamServer({
  director,
  id,
  color,
  lead,
  sizeU,
}: {
  director: Director;
  id: string;
  color: string;
  lead: boolean;
  sizeU: 1 | 2;
}) {
  const { nodes, bars, glows } = director.rig;
  const node = useCallback(
    (group: Group | null) => void (group ? nodes.set(id, group) : nodes.delete(id)),
    [nodes, id],
  );
  const bar = useCallback(
    (mesh: Mesh | null) => void (mesh ? bars.set(id, mesh) : bars.delete(id)),
    [bars, id],
  );
  const glow = useCallback(
    (mesh: Mesh | null) => void (mesh ? glows.set(id, mesh) : glows.delete(id)),
    [glows, id],
  );
  const h = sizeU * U;

  return (
    <group ref={node}>
      <Baked of={String(sizeU)}>
        <ServerChassis
          kind={sizeU === 1 ? "server-1u" : "server-2u"}
          sizeU={sizeU}
          accent={lead ? "signal" : "cyan"}
          label={id}
          seed={seedOf(id)}
        />
      </Baked>
      {/*
        The identity bar. Unlit by the scene, untouched by tone mapping and
        fog, so the color on screen is the team's color exactly and can be
        matched by eye against the same color in the page's HTML row.
      */}
      <mesh ref={bar} position={[BAR_X, 0, FACE_Z + 0.0055]}>
        <boxGeometry args={[BAR_WIDTH, h - 0.012, 0.004]} />
        <meshBasicMaterial color={color} toneMapped={false} fog={false} />
      </mesh>
      <mesh
        ref={glow}
        geometry={glowGeometry(sizeU)}
        position={[BAR_X, 0, FACE_Z + 0.009]}
        visible={false}
      >
        <meshBasicMaterial
          color={color}
          vertexColors
          transparent
          opacity={0}
          blending={AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
          fog={false}
        />
      </mesh>
    </group>
  );
});

/* ------------------------------------------------------------------ */
/* Root                                                                */
/* ------------------------------------------------------------------ */

/**
 * A render error inside fiber's root has nowhere to go: there is no page
 * around it to show a fallback. Report it once and let the caller tear the
 * scene down, which leaves the page exactly as it is without a rack.
 */
class Guard extends Component<{ onError: (error: unknown) => void; children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Scene({ director }: { director: Director }) {
  const snap = useSyncExternalStore(director.subscribe, director.getSnapshot);

  // The frame loop is driven by hand and does not know when React commits.
  // Every commit of this tree changes what should be on screen.
  useLayoutEffect(() => {
    director.committed();
  });

  // The base gear keeps its React keys across a mode change, so the UPS and
  // the archive shelf are the same objects on the gate and on the board.
  const gear = snap.mode === "gate" ? RACK_LAYOUT : snap.base;

  return (
    <>
      <fog attach="fog" args={["#04050a", 4.0, 18.0]} />
      <Lights director={director} mode={snap.mode} />
      <Floor />
      <Baked of="shell">
        <RackShell />
      </Baked>
      <Baked of={`${snap.mode} ${gear.length}`}>
        {gear.map((slot) => (
          <Gear key={slot.u} slot={slot} seed={RACK_LAYOUT.indexOf(slot) + 1} />
        ))}
      </Baked>
      {snap.mode === "board" &&
        snap.units.map((unit) => (
          <TeamServer
            key={unit.id}
            director={director}
            id={unit.id}
            color={unit.color}
            lead={unit.lead}
            sizeU={snap.sizeU}
          />
        ))}
    </>
  );
}

export function Stage({
  director,
  onError,
}: {
  director: Director;
  onError: (error: unknown) => void;
}) {
  return (
    <Guard onError={onError}>
      <Scene director={director} />
    </Guard>
  );
}
