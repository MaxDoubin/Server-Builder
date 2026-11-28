/**
 * Puts the TCP connection diagram inside one post's body.
 *
 * The body is Markdown rendered to an HTML string, so a React element cannot
 * be written into it. After the body is in the DOM this finds the paragraph
 * the figure belongs under, inserts a host element after it and portals the
 * component in, the same way CodeCopyButtons works. The Markdown is
 * untouched and the cleanup removes the host.
 *
 * The paragraph is found by a phrase. If the post is edited and the phrase
 * goes, the figure does not render: it fails closed instead of landing
 * somewhere it does not belong.
 */

import { lazy, Suspense, useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * THE SWITCH for the TCP connection diagram.
 *
 * Set this to null to remove the figure from the site. To move it, change the
 * slug and the phrase: it appears directly under the first paragraph of that
 * post containing the phrase.
 *
 * It sits under the paragraph that says the client walks FIN_WAIT1, FIN_WAIT2
 * and TIME_WAIT while the server stays in CLOSE_WAIT, which is the walk it draws.
 */
export const TCP_HANDSHAKE_FIGURE: { slug: string; afterParagraphContaining: string } | null = {
  slug: "the-time-wait-knob-everybody-turns-governs-a-different-state",
  afterParagraphContaining: "never enters TIME_WAIT at all",
};

// Its own chunk: only the one post that shows the figure ever fetches it.
const TcpConnection = lazy(() => import("@/components/diagrams/tcp-handshake/TcpConnection"));

interface Props {
  slug: string;
  /** The element holding the rendered post HTML. */
  contentRef: RefObject<HTMLElement | null>;
  /** Changes when the article does. Normally the rendered HTML itself. */
  contentKey: string;
}

export function TcpHandshakeFigure({ slug, contentRef, contentKey }: Props) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    const figure = TCP_HANDSHAKE_FIGURE;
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
      <TcpConnection />
    </Suspense>,
    host,
  );
}
