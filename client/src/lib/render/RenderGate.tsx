import type { ReactNode } from "react";
import { useRenderCapability, type RenderTier } from "./capability";
import { WebGLBoundary } from "./WebGLBoundary";

const RANK: Record<RenderTier, number> = { static: 0, reduced: 1, full: 2 };

/**
 * Render `children` (normally a `lazy()` 3D scene inside its Suspense) only
 * when this browser reaches `minTier`, inside a WebGLBoundary; otherwise
 * render `fallback`. Because the lazy element is never rendered below the
 * tier, its chunk is never requested. Give `fallback` the same box as the
 * scene so swapping one for the other moves nothing on the page.
 */
export function RenderGate({
  fallback,
  children,
  minTier = "full",
}: {
  fallback: ReactNode;
  children: ReactNode;
  minTier?: RenderTier;
}) {
  const { tier } = useRenderCapability();
  if (RANK[tier] < RANK[minTier]) return <>{fallback}</>;
  return <WebGLBoundary fallback={fallback}>{children}</WebGLBoundary>;
}
