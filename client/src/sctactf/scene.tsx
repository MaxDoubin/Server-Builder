/**
 * The 3D rack behind the CTF page, as one script: window.SctaRack.
 *
 * The CTF page (client/public/sctactf) is plain HTML and classic scripts, not
 * part of the React app, so it cannot import the home page's rack. This file
 * is the entry of a separate bundle (script/buildCtfScene.ts) that carries
 * the same rack parts and exposes them through a small imperative API the
 * page's own scripts call. Nothing outside this folder imports it.
 *
 * What this file owns is the lifecycle: the canvas, the WebGL context, the
 * fiber root, and above all the frame loop. The scene runs on a classroom
 * projector PC and on student Chromebooks, next to a text box somebody is
 * typing into, so the loop is driven by hand:
 *
 *   - at most 30 frames a second, and fewer when a frame is expensive: the
 *     next one waits at least two and a half times as long as the last took
 *     to submit, which leaves the main thread mostly free whatever the
 *     machine
 *   - not at all while the tab is hidden, the host is out of the document,
 *     has no size or is hidden by CSS, or the WebGL context is lost
 *   - only when something changed, if motion is reduced or the machine has
 *     shown it cannot animate this
 *
 * The page shows a line drawing of a rack for as long as the host element
 * has no children. So the canvas is the only thing ever put in the host, it
 * goes in only once a finished frame is on it, and it comes back out
 * whenever there is nothing to show. A machine with no WebGL gets null from
 * mount() and keeps the drawing. The API never throws.
 */
import {
  advance,
  createRoot,
  extend,
  unmountComponentAtNode,
  type RootState,
} from "@react-three/fiber";
import { PerspectiveCamera, REVISION, WebGLRenderer, type Material, type Mesh } from "three";
import { CATALOG } from "./catalog";
import {
  Director,
  type Anchors,
  type FlashKind,
  type Mode,
  type Team,
  type Viewport,
} from "./director";
import { Stage } from "./stage";

export interface MountOptions {
  mode?: Mode;
  /** Defaults to the visitor's prefers-reduced-motion setting, and follows it. */
  reducedMotion?: boolean;
}

export interface Handle {
  setMode(mode: Mode): void;
  setTeams(teams: Team[]): void;
  pulse(teamId: string): void;
  flash(kind: FlashKind): void;
  onAnchors(fn: ((anchors: Anchors) => void) | null): void;
  destroy(): void;
}

declare global {
  interface Window {
    SctaRack?: { mount: typeof mount };
    __THREE__?: string;
  }
}

extend(CATALOG);

const FRAME_MS = 1000 / 30;
const MAX_DPR = 1.5;
/** Frames ignored by the meters: shaders compiling, buffers uploading. */
const WARMUP_FRAMES = 8;
/** How often to look whether a host hidden by CSS is showing again. */
const HIDDEN_POLL_MS = 400;

function start(host: HTMLElement, opts: MountOptions): Handle | null {
  const canvas = document.createElement("canvas");
  const attributes: WebGLContextAttributes = {
    alpha: true,
    antialias: true,
    depth: true,
    stencil: false,
    premultipliedAlpha: true,
    powerPreference: "default",
  };
  // Asked for here rather than left to three.js, which logs an error when it
  // cannot get one. A machine without WebGL is an ordinary case for this
  // page, not a fault, and the answer to it is a quiet null with the host
  // untouched.
  const context = (canvas.getContext("webgl2", attributes) ||
    canvas.getContext("webgl", attributes)) as WebGLRenderingContext | null;
  if (!context) return null;

  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true, stencil: false });
  // Reading a shader's link status blocks until the driver has finished
  // compiling it. These are three.js's stock shaders; there is nothing to
  // report, so do not wait.
  renderer.debug.checkShaderErrors = false;

  const style = canvas.style;
  style.position = "absolute";
  style.inset = "0";
  style.width = "100%";
  style.height = "100%";
  style.display = "block";
  style.pointerEvents = "none";
  canvas.setAttribute("aria-hidden", "true");

  // The page lays its stand-in drawing out in vh, and on a phone one vh is
  // not a hundredth of the host: the unit ignores the browser's toolbar and
  // a fixed element does not. The only way to read a CSS unit is to lay
  // something out in it. This is zero wide, invisible, and not in the host.
  const ruler = document.createElement("div");
  ruler.setAttribute("aria-hidden", "true");
  ruler.style.cssText =
    "position:fixed;left:0;top:0;width:0;height:100vh;visibility:hidden;pointer-events:none";
  const desktopQuery = typeof matchMedia === "function" ? matchMedia("(min-width:1024px)") : null;
  const measure = (): Viewport => {
    const width = host.clientWidth;
    const height = host.clientHeight;
    return {
      width,
      height,
      vh: (ruler.getBoundingClientRect().height || height) / 100,
      desktop: desktopQuery ? desktopQuery.matches : width >= 1024,
    };
  };

  let alive = true;
  let view: Viewport = { width: 0, height: 0, vh: 0, desktop: false };
  let dprCap = MAX_DPR;
  const pickDpr = () => Math.min(window.devicePixelRatio || 1, dprCap);

  let raf = 0;
  let poll = 0;
  let dirty = true;
  let last = 0;
  // The scene clock, in seconds. It only advances while the scene animates,
  // so under reduced motion every LED holds the state it was first drawn in.
  let time = 3;
  let frames = 0;
  // Main-thread milliseconds one frame takes to submit, smoothed.
  let cost = 0;
  let strikes = 0;
  // Milliseconds between the browser's animation callbacks, smoothed.
  let lastTick = 0;
  let cadence = 1000 / 60;
  let lagging = 0;
  const timers = new Set<number>();

  // Whether the canvas is in the host, and what that cost the host.
  let attached = false;
  let madeRelative = false;
  let inlinePosition = "";
  let contextLost = false;

  /** Every reason not to draw that announces its own end with an event. */
  const blocked = () =>
    !alive ||
    contextLost ||
    document.hidden ||
    !host.isConnected ||
    view.width <= 0 ||
    view.height <= 0;
  /** And the one that does not: the page hides the host with visibility. */
  const hiddenByCss = () => getComputedStyle(host).visibility === "hidden";
  const wantsFrames = () => dirty || !director.still;

  function schedule() {
    if (raf || !alive) return;
    if (blocked()) return;
    if (!hiddenByCss()) {
      if (wantsFrames()) raf = requestAnimationFrame(tick);
    } else if (!poll && wantsFrames()) {
      // No frames while hidden, just a look twice a second for the moment
      // it ends, since nothing will say so.
      poll = window.setInterval(() => {
        if (blocked() || !hiddenByCss()) {
          clearInterval(poll);
          poll = 0;
          schedule();
        }
      }, HIDDEN_POLL_MS);
    }
  }
  const touch = () => {
    dirty = true;
    schedule();
  };
  const wake = (ms: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      touch();
    }, ms);
    timers.add(id);
  };

  const motionQuery =
    opts.reducedMotion === undefined && typeof matchMedia === "function"
      ? matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  let reduced = opts.reducedMotion ?? motionQuery?.matches ?? false;
  let lowPower = false;

  const director = new Director(opts.mode === "board" ? "board" : "gate", reduced, {
    now: () => performance.now(),
    touch,
    wake,
  });

  // Sized and aimed by the Director every frame, so fiber must leave it be.
  // The near plane is far out, which the framing allows (the camera always
  // stands several meters from the rack) and the parts need: they stack
  // surfaces fractions of a millimeter apart, and depth precision is spent
  // almost entirely near the camera.
  const camera = new PerspectiveCamera(32, 1, 0.5, 40) as PerspectiveCamera & { manual?: boolean };
  camera.manual = true;
  director.rig.camera = camera;

  let store: { getState: () => RootState } | null = null;

  /**
   * Put the canvas in the host. Called with a finished frame already on it,
   * so the page's stand-in is replaced by a rack and never by a blank.
   */
  function attach() {
    // inset:0 needs a positioned parent. Fix that here rather than have the
    // canvas quietly fill some ancestor instead, and put it back afterwards.
    madeRelative = getComputedStyle(host).position === "static";
    if (madeRelative) {
      inlinePosition = host.style.position;
      host.style.position = "relative";
    }
    host.insertBefore(canvas, host.firstChild);
    attached = true;
  }
  function detach() {
    if (!attached) return;
    canvas.remove();
    if (madeRelative) host.style.position = inlinePosition;
    attached = false;
  }

  let anchorFn: ((anchors: Anchors) => void) | null = null;
  let anchorKey = "";
  let anchorsDue = false;

  function emitAnchors() {
    if (!anchorFn) return;
    const anchors = director.anchors();
    let key = "";
    for (const id in anchors) key += `${id}\u0000${anchors[id].x},${anchors[id].y}\u0000`;
    if (key === anchorKey && !anchorsDue) return;
    anchorKey = key;
    anchorsDue = false;
    try {
      anchorFn(anchors);
    } catch (error) {
      // The page's listener failing is the page's problem, not a reason to
      // stop drawing the rack.
      console.error(error);
    }
  }

  /**
   * Two ways a machine can fail to keep up, and what each one costs.
   *
   * The main thread can be slow to submit a frame. That is measured here,
   * and tick() spaces frames out to match. If it is hopeless, the scene
   * stops animating altogether: a still rack is better than a page that
   * cannot keep up with its own text box.
   */
  function meter(spent: number) {
    frames += 1;
    if (frames <= WARMUP_FRAMES) return;
    cost = frames === WARMUP_FRAMES + 1 ? spent : cost + (spent - cost) * 0.15;
    if (cost > 100 && !lowPower) {
      if (++strikes > 10) {
        lowPower = true;
        director.setStill(true);
      }
    } else {
      strikes = 0;
    }
  }

  /**
   * Or the GPU can be slow to fill the pixels, which the main thread never
   * feels: the browser just calls back less often. When the callbacks
   * themselves fall well below the display's rate, give up the extra pixels
   * of a high-density screen.
   */
  function watchCadence(state: RootState, now: number) {
    const gap = now - lastTick;
    lastTick = now;
    if (frames <= WARMUP_FRAMES || gap <= 0 || gap > 250) return;
    cadence += (gap - cadence) * 0.1;
    if (cadence > 40 && pickDpr() > 1) {
      if (++lagging > 30) {
        dprCap = 1;
        state.setDpr(1);
        lagging = 0;
        cadence = 1000 / 60;
      }
    } else {
      lagging = 0;
    }
  }

  function draw(state: RootState, now: number) {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (!director.still) time += dt;
    dirty = false;
    const began = performance.now();
    director.update(now, time);
    advance(time, false, state);
    meter(performance.now() - began);
    // The first frames can come before React has built the scene. An empty
    // canvas is not worth trading the page's drawing for.
    if (!attached && director.ready) attach();
    emitAnchors();
  }

  function tick(now: number) {
    raf = 0;
    if (!store || blocked() || hiddenByCss()) {
      schedule();
      return;
    }
    const state = store.getState();
    watchCadence(state, now);
    if (now - last >= Math.max(FRAME_MS, cost * 2.5) - 2) {
      try {
        draw(state, now);
      } catch (error) {
        fail(error);
        return;
      }
    }
    schedule();
  }

  function resize() {
    if (!alive || !store) return;
    const state = store.getState();
    const next = measure();
    if (
      next.width !== view.width ||
      next.height !== view.height ||
      next.vh !== view.vh ||
      next.desktop !== view.desktop
    ) {
      const resized = next.width !== view.width || next.height !== view.height;
      view = next;
      director.resize(view);
      if (resized && view.width > 0 && view.height > 0) {
        state.setSize(view.width, view.height, false, 0, 0);
      }
    }
    if (state.viewport.dpr !== pickDpr()) state.setDpr(pickDpr());
    touch();
  }

  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  if (observer) observer.observe(host);
  else window.addEventListener("resize", resize);
  desktopQuery?.addEventListener?.("change", resize);

  const onVisibility = () => {
    // Coming back from a hidden tab must not read as one very long frame.
    last = performance.now() - FRAME_MS;
    touch();
  };
  document.addEventListener("visibilitychange", onVisibility);

  const onMotionPreference = () => {
    reduced = motionQuery?.matches ?? reduced;
    director.setStill(reduced || lowPower);
  };
  motionQuery?.addEventListener?.("change", onMotionPreference);

  // A lost context leaves a blank canvas, possibly for good. Take it out so
  // the page's drawing shows again. three.js rebuilds its own state if the
  // context comes back, and the next finished frame puts the canvas back in.
  const onLost = () => {
    contextLost = true;
    detach();
  };
  const onRestored = () => {
    contextLost = false;
    touch();
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  function destroy() {
    if (!alive) return;
    alive = false;
    cancelAnimationFrame(raf);
    raf = 0;
    clearInterval(poll);
    poll = 0;
    for (const id of timers) clearTimeout(id);
    timers.clear();
    observer?.disconnect();
    window.removeEventListener("resize", resize);
    desktopQuery?.removeEventListener?.("change", resize);
    document.removeEventListener("visibilitychange", onVisibility);
    motionQuery?.removeEventListener?.("change", onMotionPreference);
    canvas.removeEventListener("webglcontextlost", onLost);
    canvas.removeEventListener("webglcontextrestored", onRestored);
    anchorFn = null;

    // Fiber disposes what it created. The rack parts also share a handful of
    // module-level materials and this folder a few geometries, which fiber
    // does not own. Disposing them here releases their GPU side now and,
    // just as important, drops the listener each one holds on this renderer,
    // which would otherwise keep every destroyed renderer reachable for as
    // long as the page lives. They rebuild themselves on the next mount.
    try {
      store?.getState().scene.traverse((object) => {
        const mesh = object as Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as Material | Material[] | undefined;
        if (Array.isArray(material)) material.forEach((m) => m.dispose());
        else material?.dispose();
      });
    } catch {
      /* A scene that never finished mounting has nothing to release. */
    }
    // Fiber's own teardown loses the context but never reaches
    // renderer.dispose() (it looks for a dispose method on the property
    // names of its state, not on the values), so that is done here. It also
    // has to come first: disposing takes three.js's listeners off the
    // canvas, and one of them logs to the console when the context goes.
    renderer.dispose();
    if (store) {
      // Unmounts the React tree, and half a second later loses the context.
      unmountComponentAtNode(canvas);
    } else {
      // Fiber never took the renderer over, so nothing else will do this.
      renderer.forceContextLoss();
    }
    detach();
    ruler.remove();
  }

  function fail(error: unknown) {
    if (!alive) return;
    console.warn("SctaRack: the rack scene stopped.", error);
    destroy();
  }

  try {
    document.body?.appendChild(ruler);
    view = measure();
    director.resize(view);
    const root = createRoot(canvas);
    root.configure({
      gl: renderer,
      camera,
      // "never" rather than "demand": in demand mode fiber still draws on
      // its own whenever a prop or its store changes, which is a frame this
      // loop did not pace and cannot hold back while the host is hidden.
      frameloop: "never",
      dpr: pickDpr(),
      shadows: false,
      size: { width: view.width, height: view.height, top: 0, left: 0, updateStyle: false },
    });
    store = root.render(<Stage director={director} onError={fail} />);
  } catch (error) {
    destroy();
    throw error;
  }
  schedule();

  return {
    setMode(mode) {
      if (alive && (mode === "gate" || mode === "board")) director.setMode(mode);
    },
    setTeams(teams) {
      if (alive && Array.isArray(teams)) director.setTeams(teams);
    },
    pulse(teamId) {
      if (alive) director.pulse(String(teamId));
    },
    flash(kind) {
      if (alive && (kind === "ok" || kind === "deny")) director.flash(kind);
    },
    onAnchors(fn) {
      if (!alive) return;
      anchorFn = typeof fn === "function" ? fn : null;
      // A new listener is owed the current positions, changed or not.
      anchorsDue = true;
      touch();
    },
    destroy,
  };
}

function mount(host: HTMLElement, opts?: MountOptions): Handle | null {
  try {
    if (!(host instanceof HTMLElement)) return null;
    return start(host, opts ?? {});
  } catch (error) {
    console.warn("SctaRack: could not start the rack scene.", error);
    return null;
  }
}

// three.js announces itself on window. This script promises one global.
if (window.__THREE__ === REVISION) delete window.__THREE__;

// Assigned as the script runs, with nothing deferred: a page that adds this
// file with a script element can read the global in that element's onload.
window.SctaRack = Object.freeze({ mount });
