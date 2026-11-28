import { Component, useEffect, useRef, useState, type ReactNode } from "react";

/*
  Keeps a WebGL scene from ending as a blank or frozen canvas.

  Three ways a scene dies after capability detection said yes:

    1. The renderer throws while starting (react-three-fiber throws "Error
       creating WebGL context" from render). The error boundary catches it.
    2. getContext fails without a throw and the canvas fires
       `webglcontextcreationfailed`.
    3. The context is lost later (GPU reset, driver crash, the browser
       reclaiming contexts) and the canvas fires `webglcontextlost`.

  The WebGL events do not bubble, so they are caught in the capture phase on
  a wrapper element, which sees every canvas the scene mounts beneath it.
  The wrapper is `display: contents`, so it adds no box and moves nothing.

  On a loss the fallback is shown at once and the scene stays mounted out of
  sight, because the browser only fires `webglcontextrestored` at a canvas
  that still exists. A restore within RESTORE_WAIT_MS remounts the scene
  fresh, once. A second loss, or no restore, leaves the fallback for good.
*/

const RESTORE_WAIT_MS = 4000;

type Phase = "running" | "lost" | "failed";

class SceneErrorBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { crashed: boolean }
> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.crashed ? null : this.props.children;
  }
}

export function WebGLBoundary({
  fallback,
  children,
}: {
  fallback: ReactNode;
  children: ReactNode;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("running");
  const [generation, setGeneration] = useState(0);
  const retried = useRef(false);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const fail = () => {
      clearTimeout(timer);
      setPhase("failed");
    };
    const onLost = (event: Event) => {
      if (retried.current) return fail();
      // Without preventDefault the browser never offers a restore.
      event.preventDefault();
      setPhase("lost");
      clearTimeout(timer);
      timer = setTimeout(fail, RESTORE_WAIT_MS);
    };
    const onRestored = () => {
      clearTimeout(timer);
      retried.current = true;
      setGeneration((g) => g + 1);
      setPhase("running");
    };

    el.addEventListener("webglcontextcreationfailed", fail, true);
    el.addEventListener("webglcontextlost", onLost, true);
    el.addEventListener("webglcontextrestored", onRestored, true);
    return () => {
      clearTimeout(timer);
      el.removeEventListener("webglcontextcreationfailed", fail, true);
      el.removeEventListener("webglcontextlost", onLost, true);
      el.removeEventListener("webglcontextrestored", onRestored, true);
    };
  }, []);

  if (phase === "failed") return <>{fallback}</>;

  return (
    <div ref={wrapperRef} style={{ display: "contents" }}>
      {phase === "lost" ? fallback : null}
      <div style={{ display: phase === "lost" ? "none" : "contents" }}>
        <SceneErrorBoundary key={generation} onError={() => setPhase("failed")}>
          {children}
        </SceneErrorBoundary>
      </div>
    </div>
  );
}
