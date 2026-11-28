/**
 * Puts the recursive DNS lookup figure inside the DNS fundamentals post.
 *
 * The body is Markdown rendered to an HTML string, so there is nowhere in it
 * to write a React element. This does what CodeCopyButtons already does:
 * after the body is in the DOM, find the paragraph the figure belongs under,
 * insert a host element after it and portal the component in. The Markdown is
 * untouched, and the cleanup removes the host, so moving to another post
 * leaves nothing behind.
 *
 * The figure is found by a phrase from its paragraph. If the post is edited
 * and the phrase goes, the figure simply does not render: it fails closed
 * rather than landing somewhere it does not belong.
 */

import { lazy, Suspense, useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * THE SWITCH for the recursive DNS lookup figure.
 *
 * Set this to null to remove the figure from the site. To move it, change
 * the slug and the phrase: it appears directly under the first paragraph of
 * that post containing the phrase.
 */
export const DNS_RECURSION_FIGURE: { slug: string; afterParagraphContaining: string } | null = {
  slug: "dns-fundamentals-infrastructure",
  afterParagraphContaining: "from a cold cache is three questions",
};

// Its own chunk: only the one post that shows the figure ever fetches it.
const DnsRecursion = lazy(() => import("@/components/diagrams/dns-recursion/DnsRecursion"));

interface Props {
  slug: string;
  /** The element holding the rendered post HTML. */
  contentRef: RefObject<HTMLElement | null>;
  /** Changes when the article does. Normally the rendered HTML itself. */
  contentKey: string;
}

export function DnsRecursionFigure({ slug, contentRef, contentKey }: Props) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    const figure = DNS_RECURSION_FIGURE;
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
      <DnsRecursion />
    </Suspense>,
    host,
  );
}
