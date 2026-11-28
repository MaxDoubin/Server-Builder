/**
 * Interactive figures placed inside a post's body.
 *
 * The body is Markdown rendered to an HTML string, so there is nowhere in it
 * to write a React element, and teaching the Markdown pipeline a component
 * syntax would mean changing the post source, its mirror in
 * blogPosts.source.ts and the prerenderer together. This does what
 * CodeCopyButtons already does instead: after the body is in the DOM, find
 * the paragraph a figure belongs under, insert a host element after it and
 * portal the component in. The Markdown is untouched, and the cleanup removes
 * the hosts, so moving to another post leaves nothing behind.
 *
 * A figure is found by a phrase from its paragraph. If the post is edited and
 * the phrase goes, the figure simply does not render: it fails closed rather
 * than landing somewhere it does not belong.
 *
 * Each figure is one entry in FIGURES below and one constant above it, which
 * is its switch. Adding a figure is one lazy import and one line in the list.
 */

import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type LazyExoticComponent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

interface PostFigure {
  slug: string;
  /** The figure appears directly under the first paragraph containing this phrase. */
  afterParagraphContaining: string;
  Component: LazyExoticComponent<ComponentType>;
}

/**
 * THE SWITCH for the BGP propagation figure.
 *
 * Set this to null to remove the figure from the site. To move it, change the
 * slug and the phrase.
 */
export const BGP_PROPAGATION_FIGURE: Omit<PostFigure, "Component"> | null = {
  slug: "bgp-for-network-engineers",
  afterParagraphContaining: "make one path look worse and hope",
};

// Its own chunk: only the one post that shows the figure ever fetches it.
const BgpPropagation = lazy(() => import("@/components/diagrams/bgp-propagation/BgpPropagation"));

const FIGURES: PostFigure[] = [
  ...(BGP_PROPAGATION_FIGURE ? [{ ...BGP_PROPAGATION_FIGURE, Component: BgpPropagation }] : []),
];

interface Props {
  slug: string;
  /** The element holding the rendered post HTML. */
  contentRef: RefObject<HTMLElement | null>;
  /** Changes when the article does. Normally the rendered HTML itself. */
  contentKey: string;
}

interface Placed {
  host: HTMLElement;
  Component: LazyExoticComponent<ComponentType>;
}

export function PostFigures({ slug, contentRef, contentKey }: Props) {
  const [placed, setPlaced] = useState<Placed[]>([]);

  useEffect(() => {
    const root = contentRef.current;
    if (!root || !contentKey) return;
    const mine = FIGURES.filter((figure) => figure.slug === slug);
    if (mine.length === 0) return;

    const paragraphs = Array.from(root.querySelectorAll("p"));
    const hosts: Placed[] = [];
    for (const figure of mine) {
      const anchor = paragraphs.find((p) => p.textContent?.includes(figure.afterParagraphContaining));
      if (!anchor) continue;
      const host = document.createElement("div");
      // not-prose: the article's typography rules must not restyle the figure.
      host.className = "not-prose my-10";
      anchor.insertAdjacentElement("afterend", host);
      hosts.push({ host, Component: figure.Component });
    }
    setPlaced(hosts);

    return () => {
      for (const { host } of hosts) host.remove();
      setPlaced([]);
    };
  }, [slug, contentRef, contentKey]);

  return (
    <>
      {placed.map(({ host, Component }) =>
        createPortal(
          <Suspense fallback={null}>
            <Component />
          </Suspense>,
          host,
        ),
      )}
    </>
  );
}
