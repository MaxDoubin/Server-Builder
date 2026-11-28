/**
 * The animated ring in the RSTP post.
 *
 * The post body is Markdown rendered to an HTML string, so a React element
 * cannot be written in it. This does what CodeCopyButtons does: once the body
 * is in the DOM it finds the paragraph the figure belongs under, inserts a
 * host element after it and portals the component in. The Markdown is not
 * touched, and the cleanup removes the host, so moving to another post leaves
 * nothing behind.
 *
 * The paragraph is found by a phrase from it. If the post is edited and the
 * phrase goes, the figure does not render: it fails closed rather than
 * landing somewhere it does not belong.
 */

import { lazy, Suspense, useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * THE SWITCH for the RSTP convergence figure.
 *
 * Set this to null to remove the figure from the site. To move it, change the
 * slug and the phrase: it appears directly under the first paragraph of that
 * post containing the phrase.
 */
export const RSTP_FIGURE: { slug: string; afterParagraphContaining: string } | null = {
  slug: "rstp-convergence-handshake-edge-ports-mst",
  afterParagraphContaining: "Failures that do not drop the link",
};

// Its own chunk: only the one post that shows the figure ever fetches it.
const RstpConvergence = lazy(() => import("@/components/diagrams/rstp-convergence/RstpConvergence"));

interface Props {
  slug: string;
  /** The element holding the rendered post HTML. */
  contentRef: RefObject<HTMLElement | null>;
  /** Changes when the article does. Normally the rendered HTML itself. */
  contentKey: string;
}

export function RstpFigure({ slug, contentRef, contentKey }: Props) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    const figure = RSTP_FIGURE;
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
    <Suspense fallback={null}>
      <RstpConvergence />
    </Suspense>,
    host,
  );
}
