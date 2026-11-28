/**
 * Puts the memory-pressure figure inside one post's body.
 *
 * The body is Markdown rendered to an HTML string, so there is nowhere in it
 * to write a React element. Like CodeCopyButtons, this waits until the body is
 * in the DOM, finds the paragraph the figure belongs under, inserts a host
 * element after it and portals the component in. The Markdown is untouched
 * and the cleanup removes the host, so moving to another post leaves nothing
 * behind.
 *
 * The paragraph is found by a phrase from it. If the post is edited and the
 * phrase goes, the figure does not render: it fails closed rather than
 * landing somewhere it does not belong.
 */

import { lazy, Suspense, useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * THE SWITCH for the OOM memory-pressure figure.
 *
 * Set this to null to remove the figure from the site. To move it, change the
 * slug and the phrase: it appears directly under the first paragraph of that
 * post containing the phrase.
 *
 * It sits in the cgroup section of this post because that section is where
 * the post says the candidates are only the tasks inside the cgroup that hit
 * its limit, and the figure's second run shows exactly that.
 */
export const OOM_PRESSURE_FIGURE: { slug: string; afterParagraphContaining: string } | null = {
  slug: "minus-one-thousand-is-not-a-hint",
  afterParagraphContaining: "It is what a limit is for.",
};

// Its own chunk: only the one post that shows the figure ever fetches it.
const OomPressure = lazy(() => import("@/components/diagrams/oom-pressure/OomPressure"));

interface Props {
  slug: string;
  /** The element holding the rendered post HTML. */
  contentRef: RefObject<HTMLElement | null>;
  /** Changes when the article does. Normally the rendered HTML itself. */
  contentKey: string;
}

export function OomPressureFigure({ slug, contentRef, contentKey }: Props) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    const figure = OOM_PRESSURE_FIGURE;
    if (!root || !contentKey || !figure || figure.slug !== slug) return;

    const anchor = Array.from(root.querySelectorAll("p")).find((p) =>
      p.textContent?.includes(figure.afterParagraphContaining),
    );
    if (!anchor) return;

    const el = document.createElement("div");
    // not-prose: the article's typography rules must not restyle the figure.
    el.className = "not-prose my-10";
    anchor.insertAdjacentElement("afterend", el);
    setHost(el);

    return () => {
      el.remove();
      setHost(null);
    };
  }, [slug, contentRef, contentKey]);

  if (!host) return null;
  return createPortal(
    // Holds the figure's space while its chunk loads, so the article does not jump.
    <Suspense fallback={<div className="min-h-[26rem]" aria-hidden="true" />}>
      <OomPressure />
    </Suspense>,
    host,
  );
}
