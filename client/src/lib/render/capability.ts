import { useState } from "react";

/*
  Render capability: which rendering tools this browser can actually use.

  The site's animations come in rungs, best to worst: WebGL 2, WebGL 1,
  Canvas 2D, SVG or CSS, a static image. This module answers one question for
  every animation on the site: which rung should this visitor get?

  Tiers (the `tier` field, which is what most code should read):

    full     Hardware accelerated WebGL (1 or 2). Mount the real 3D scene.
    reduced  Canvas 2D works but WebGL does not, or WebGL only runs on a
             software rasterizer (SwiftShader, llvmpipe, Microsoft Basic
             Render Driver), where a heavy scene manages a frame every few
             seconds. Run 2D, SVG or CSS animation; show 3D's poster.
    static   Not even Canvas 2D. Show a still image and the page copy.

  How to use it:

    - In React: `const { tier } = useRenderCapability()`. Render the 3D
      `lazy()` component only when `tier === "full"`, so its chunk (three.js,
      react-three-fiber, models) is never downloaded otherwise. Wrap it in
      `<WebGLBoundary fallback={...}>` from ./WebGLBoundary so a context that
      fails to start or is lost later still ends on the fallback, not on a
      blank canvas. `<RenderGate>` from ./RenderGate does both in one element.
    - Outside React: `detectRenderCapability()`. It is cached, so calling it
      from several components costs one probe per page load.
    - In a shader: `webgl === "webgl1"` means no GLSL 3 (`#version 300 es`,
      texelFetch, integer attributes, 3D textures, MSAA render targets).

  Never import this from an eagerly loaded module just to check a tier: put
  the check inside the lazy chunk that owns the scene (see the home page's
  GatedRackScene), so the entry bundle does not grow.

  Testing override, because a box with no GPU only has software WebGL and
  would otherwise never see the full tier:

    ?render=webgl   force full (the real scene, even on SwiftShader)
    ?render=2d      force reduced
    ?render=static  force static
    ?render=auto    clear a forced tier

  A forced tier is kept in sessionStorage for the rest of the tab's session
  so it survives client-side navigation, and never written anywhere longer
  lived: a visitor who once followed a test link must not stay downgraded.

  SSR and prerender safe: nothing touches window or document at import time,
  and on the server detection returns a static, side-effect-free answer.
*/

export type WebGLLevel = "webgl2" | "webgl1" | "none";
export type RenderTier = "full" | "reduced" | "static";

export type RenderCapability = {
  webgl: WebGLLevel;
  /** WebGL exists but only on a software rasterizer, or behind a major performance caveat. */
  software: boolean;
  canvas2d: boolean;
  tier: RenderTier;
};

const OVERRIDE_KEY = "render-override";
const OVERRIDES: Record<string, RenderTier> = {
  webgl: "full",
  "2d": "reduced",
  static: "static",
};

const SERVER: RenderCapability = {
  webgl: "none",
  software: false,
  canvas2d: false,
  tier: "static",
};

let cached: RenderCapability | null = null;

const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render driver/i;

function releaseContext(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  try {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    // Releasing is a courtesy: browsers cap live contexts at around 16 and
    // drop the oldest, which would otherwise be a real scene's context.
  }
}

function isSoftware(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    if (!info) return false;
    const name = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    return typeof name === "string" && SOFTWARE_RENDERER.test(name);
  } catch {
    return false;
  }
}

/**
 * Try to create a context of each version, first with
 * failIfMajorPerformanceCaveat so a browser that would fall back to software
 * says so, then without it to learn whether a software context exists at all.
 */
function probeWebGL(): { webgl: WebGLLevel; software: boolean } {
  for (const caveat of [true, false]) {
    for (const id of ["webgl2", "webgl"] as const) {
      try {
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext(id, {
          failIfMajorPerformanceCaveat: caveat,
        }) as WebGLRenderingContext | WebGL2RenderingContext | null;
        if (!gl) continue;
        const software = !caveat || isSoftware(gl);
        releaseContext(gl);
        return { webgl: id === "webgl2" ? "webgl2" : "webgl1", software };
      } catch {
        // A throwing getContext is the same answer as a null one.
      }
    }
  }
  return { webgl: "none", software: false };
}

function probeCanvas2d(): boolean {
  try {
    return !!document.createElement("canvas").getContext("2d");
  } catch {
    return false;
  }
}

/** Read `?render=` (and remember it for the tab), or the remembered value. */
function readOverride(): RenderTier | null {
  try {
    const value = new URLSearchParams(window.location.search).get("render");
    if (value === "auto") {
      sessionStorage.removeItem(OVERRIDE_KEY);
      return null;
    }
    if (value && OVERRIDES[value]) {
      sessionStorage.setItem(OVERRIDE_KEY, value);
      return OVERRIDES[value];
    }
    const stored = sessionStorage.getItem(OVERRIDE_KEY);
    return stored && OVERRIDES[stored] ? OVERRIDES[stored] : null;
  } catch {
    // Storage blocked: the query string alone still works for this page.
    const value = new URLSearchParams(window.location.search).get("render");
    return value && OVERRIDES[value] ? OVERRIDES[value] : null;
  }
}

/** Probe once per page load and cache the answer. Never throws. */
export function detectRenderCapability(): RenderCapability {
  if (cached) return cached;
  if (typeof window === "undefined" || typeof document === "undefined") {
    return SERVER;
  }
  try {
    const { webgl, software } = probeWebGL();
    const canvas2d = probeCanvas2d();
    let tier: RenderTier =
      webgl !== "none" && !software ? "full" : canvas2d ? "reduced" : "static";
    const forced = readOverride();
    if (forced) tier = forced;
    cached = { webgl, software, canvas2d, tier };
  } catch {
    cached = { webgl: "none", software: false, canvas2d: false, tier: "static" };
  }
  return cached;
}

/**
 * The capability as React state. Detection is synchronous and cached, and
 * the app mounts with createRoot rather than hydrating, so the first client
 * render already has the real answer and there is nothing to flip later.
 */
export function useRenderCapability(): RenderCapability {
  const [capability] = useState(detectRenderCapability);
  return capability;
}
