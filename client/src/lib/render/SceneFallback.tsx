import type { ReactNode } from "react";
import { useRenderCapability } from "./capability";

/*
  The stand-in for a 3D view this browser cannot run.

  It fills whatever box the scene would have filled (the caller's aspect
  ratio wrapper), so swapping the scene for it moves nothing. The surface is
  the same void the canvas sits on, with one quiet line of type that says
  why the drawing is not here. When WebGL exists but only in software, the
  visitor is offered the scene anyway: it will be slow, and it is theirs to
  choose. `children` lets a page put a real 2D stand-in (a photo, a drawing)
  above that line.
*/

function forceWebglHref(): string {
  if (typeof window === "undefined") return "?render=webgl";
  const url = new URL(window.location.href);
  url.searchParams.set("render", "webgl");
  return url.pathname + url.search + url.hash;
}

export function SceneFallback({
  what = "This 3D view",
  children,
}: {
  what?: string;
  children?: ReactNode;
}) {
  const { webgl, software } = useRenderCapability();
  const reason =
    webgl === "none"
      ? "needs WebGL, which this browser has turned off."
      : software
        ? "is paused: this browser only draws WebGL in software, which is too slow for it."
        : "is not available in this browser.";

  return (
    <div
      data-testid="scene-fallback"
      className="flex h-full min-h-[10rem] w-full flex-col items-center justify-center gap-4 bg-[hsl(var(--brand-void))] p-6 text-center"
    >
      {children}
      <p className="max-w-[44ch] font-mono-tight text-xs leading-relaxed text-[hsl(var(--brand-ash))]">
        {what} {reason}
        {webgl !== "none" && software ? (
          <>
            {" "}
            <a
              href={forceWebglHref()}
              className="text-[hsl(var(--brand-bone))] underline underline-offset-4 hover:text-[hsl(var(--brand-signal))]"
            >
              Load it anyway
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}
