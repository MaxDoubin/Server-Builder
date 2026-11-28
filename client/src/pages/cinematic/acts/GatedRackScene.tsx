import { lazy, Suspense, type ReactNode } from "react";
import { RenderGate } from "@/lib/render/RenderGate";
import type { ContinuousProgressRef } from "@/components/cinematic/rack3d/ContinuousRackScene";

/*
  The home page's rack scene behind the render capability gate.

  SystemsAct is in the entry bundle, so it cannot afford to import the
  capability probe itself. It lazily imports this module instead, which is a
  few hundred bytes, and only this module decides whether to fetch the
  three.js chunk. A browser without hardware WebGL keeps the poster that was
  already standing in the scene's slot, so the scroll story above it runs
  unchanged and nothing moves.
*/

const ContinuousRackScene = lazy(() =>
  import("@/components/cinematic/rack3d/ContinuousRackScene").then((m) => ({
    default: m.ContinuousRackScene,
  })),
);

export default function GatedRackScene({
  progressRef,
  poster,
}: {
  progressRef: ContinuousProgressRef;
  poster: ReactNode;
}) {
  return (
    <RenderGate fallback={poster}>
      <Suspense fallback={poster}>
        <ContinuousRackScene progressRef={progressRef} />
      </Suspense>
    </RenderGate>
  );
}
