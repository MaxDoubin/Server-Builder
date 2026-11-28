/**
 * Puts the netfilter hook figure inside one post.
 *
 * The post body is Markdown rendered to an HTML string, so there is nowhere in
 * it to write a React element. Once the body is in the DOM this finds the
 * paragraph the figure belongs under, inserts a host element after it and
 * portals the component in, the same way CodeCopyButtons finds code blocks.
 * The Markdown is untouched, and cleanup removes the host, so moving to
 * another post leaves nothing behind.
 *
 * The anchor is a phrase from its paragraph. If the post is edited and the
 * phrase goes, the figure does not render: it fails closed rather than
 * landing somewhere it does not belong.
 */

import { Component, lazy, Suspense, useEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * THE SWITCH for the netfilter hook figure.
 *
 * Set this to null to remove the figure from the site. To move it, change the
 * slug and the phrase: it appears directly under the first paragraph of that
 * post containing the phrase.
 */
export const NETFILTER_FIGURE: { slug: string; afterParagraphContaining: string } | null = {
  slug: "netfilter-hook-order",
  afterParagraphContaining: "Two facts follow immediately",
};

// Its own chunk: only the one post that shows the figure ever fetches it.
const NetfilterHooks = lazy(() => import("@/components/diagrams/netfilter/NetfilterHooks"));

/**
 * A figure is an extra. If its chunk cannot load, the article carries on
 * without it, instead of reaching the route-level boundary that reloads the
 * whole page.
 */
class FigureBoundary extends Component<{ children: ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFail();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

interface Props {
  slug: string;
  /** The element holding the rendered post HTML. */
  contentRef: RefObject<HTMLElement | null>;
  /** Changes when the article does. Normally the rendered HTML itself. */
  contentKey: string;
}

export function PostFigureNetfilter({ slug, contentRef, contentKey }: Props) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    const figure = NETFILTER_FIGURE;
    if (!root || !contentKey || !figure || figure.slug !== slug) return;

    const anchor = Array.from(root.querySelectorAll("p")).find((p) =>
      p.textContent?.includes(figure.afterParagraphContaining),
    );
    if (!anchor) return;

    const el = document.createElement("div");
    // not-prose: the article's typography rules must not restyle the figure.
    // min-h holds the figure's room (about 880px with its caption) while its
    // chunk loads, so the article under it does not jump when it arrives.
    el.className = "not-prose my-10 min-h-[55rem]";
    anchor.insertAdjacentElement("afterend", el);
    setHost(el);

    return () => {
      el.remove();
      setHost(null);
    };
  }, [slug, contentRef, contentKey]);

  if (!host) return null;
  return createPortal(
    <FigureBoundary onFail={() => host.remove()}>
      <Suspense fallback={null}>
        <NetfilterHooks />
      </Suspense>
    </FigureBoundary>,
    host,
  );
}
