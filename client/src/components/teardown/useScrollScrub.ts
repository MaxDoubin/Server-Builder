import { useEffect } from "react";

/**
 * How much page has to go by to take the teardown from closed to fully
 * open, as a share of the viewport height. Three quarters of a screen is
 * about the distance the viewer stays pinned for on a desktop, and about as
 * long as the canvas stays in view on a phone.
 */
const TRACK_VIEWPORTS = 0.75;

/**
 * Let the page's own scrolling scrub the teardown.
 *
 * It nudges the progress by how far the page moved rather than pinning the
 * progress to a scroll position. The slider and the play button own the
 * same value, and a mapping from position would snatch it back to wherever
 * the page happened to be the moment the reader touched the wheel. Adding a
 * delta means all three controls can be used in any order: scroll down and
 * the machine opens further from wherever it was, scroll back and it closes
 * again.
 *
 * Only while the whole model is on screen, so reading the notes further
 * down the page does not take apart a machine nobody is looking at, and so
 * that scrolling down to the model does not open it on the way: at half
 * visible, which is where this used to start, the machine was already
 * coming apart by the time the reader could see all of it, and nobody who
 * scrolled to it ever saw it closed. A viewer taller than the screen can
 * never be wholly visible, so filling the screen counts too.
 */
const ENGAGE_RATIO = 0.95;
export function useScrollScrub(
  targetRef: React.RefObject<HTMLElement>,
  enabled: boolean,
  nudge: (delta: number) => void,
): void {
  useEffect(() => {
    const el = targetRef.current;
    if (!enabled || !el || typeof IntersectionObserver === "undefined") return;

    let engaged = false;
    let lastY = window.scrollY;
    const io = new IntersectionObserver(
      ([entry]) => {
        const fills =
          entry.rootBounds !== null && entry.intersectionRect.height >= entry.rootBounds.height * ENGAGE_RATIO;
        engaged = entry.intersectionRatio >= ENGAGE_RATIO || fills;
        // Scrolling done while the model was out of sight does not count.
        lastY = window.scrollY;
      },
      // Several thresholds, because "fills the screen" is crossed at a
      // different ratio for every viewer height.
      { threshold: [0, 0.25, 0.5, 0.75, ENGAGE_RATIO, 1] },
    );
    io.observe(el);

    const onScroll = () => {
      const y = window.scrollY;
      const moved = y - lastY;
      lastY = y;
      if (engaged && moved !== 0) nudge(moved / (window.innerHeight * TRACK_VIEWPORTS));
    };
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, [targetRef, enabled, nudge]);
}
