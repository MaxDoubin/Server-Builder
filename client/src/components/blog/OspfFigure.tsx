/**
 * Puts the OSPF adjacency figure inside the post it belongs to.
 *
 * The post body is Markdown rendered to an HTML string, so there is nowhere
 * in it to write a React element. This does what CodeCopyButtons does: once
 * the body is in the DOM, find the spot, insert a host element and portal the
 * component into it. The Markdown, its mirror in blogPosts.source.ts and the
 * prerenderer are all untouched, and the cleanup removes the host, so moving
 * to another post leaves nothing behind.
 *
 * The spot is found by a phrase from the code block the figure animates. If
 * the post is edited and the phrase goes, the figure does not render: it
 * fails closed rather than landing somewhere it does not belong.
 */

import { lazy, Suspense, useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * THE SWITCH for the OSPF adjacency figure.
 *
 * Set this to null to remove the figure from the site. To move it, change the
 * slug and the phrase: it appears directly after the first code block of that
 * post containing the phrase.
 */
export const OSPF_FIGURE: { slug: string; afterCodeBlockContaining: string } | null = {
  slug: "ospf-neighbor-states-hello-to-full",
  afterCodeBlockContaining: "Hello (no DR, no neighbors seen)",
};

// Its own chunk: only the one post that shows the figure ever fetches it.
const OspfAdjacency = lazy(() => import("@/components/diagrams/ospf/OspfAdjacency"));

interface Props {
  slug: string;
  /** The element holding the rendered post HTML. */
  contentRef: RefObject<HTMLElement | null>;
  /** Changes when the article does. Normally the rendered HTML itself. */
  contentKey: string;
}

export function OspfFigure({ slug, contentRef, contentKey }: Props) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    const figure = OSPF_FIGURE;
    if (!root || !contentKey || !figure || figure.slug !== slug) return;

    const code = Array.from(root.querySelectorAll("pre")).find((pre) =>
      pre.textContent?.includes(figure.afterCodeBlockContaining),
    );
    if (!code) return;

    // CodeCopyButtons wraps each <pre> in a div, whether before or after this
    // runs, so insert after whichever ancestor is the root's direct child.
    let anchor: HTMLElement = code;
    while (anchor.parentElement && anchor.parentElement !== root) anchor = anchor.parentElement;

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
    <Suspense fallback={null}>
      <OspfAdjacency />
    </Suspense>,
    host,
  );
}
