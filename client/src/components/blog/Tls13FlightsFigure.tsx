/**
 * The TLS 1.3 handshake figure, placed inside the post about post-quantum
 * key shares.
 *
 * The post body is Markdown rendered to an HTML string, so there is nowhere
 * in it to write a React element. This does what CodeCopyButtons does
 * instead: once the body is in the DOM, find the paragraph the figure belongs
 * under, insert a host element after it and portal the component in. The
 * Markdown is untouched and the cleanup removes the host.
 *
 * The paragraph is found by a phrase from its text. If the post is edited and
 * the phrase goes, the figure does not render: it fails closed rather than
 * landing somewhere it does not belong.
 */

import { lazy, Suspense, useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * THE SWITCH for the TLS 1.3 flights figure.
 *
 * Set this to null to remove the figure from the site. To move it, change the
 * slug and the phrase: it appears directly under the first paragraph of that
 * post containing the phrase.
 *
 * keyShareBytes are the sizes the post itself states for X25519MLKEM768 (the
 * client share is 1184 + 32 bytes, the server share 1088 + 32, RFC 10024).
 * They are passed in rather than built into the figure so that it shows no
 * size on any post that does not state one.
 */
export const TLS13_FLIGHTS_FIGURE: {
  slug: string;
  afterParagraphContaining: string;
  keyShareBytes?: { client: number; server: number };
} | null = {
  slug: "post-quantum-tls-handshake-bytes",
  afterParagraphContaining: "The 1184 and 1088 are FIPS 203",
  keyShareBytes: { client: 1216, server: 1120 },
};

// Its own chunk: only the one post that shows the figure ever fetches it.
const Tls13Flights = lazy(() => import("@/components/diagrams/tls13-flights/Tls13Flights"));

interface Props {
  slug: string;
  /** The element holding the rendered post HTML. */
  contentRef: RefObject<HTMLElement | null>;
  /** Changes when the article does. Normally the rendered HTML itself. */
  contentKey: string;
}

export function Tls13FlightsFigure({ slug, contentRef, contentKey }: Props) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    const figure = TLS13_FLIGHTS_FIGURE;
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
      <Tls13Flights keyShareBytes={TLS13_FLIGHTS_FIGURE?.keyShareBytes} />
    </Suspense>,
    host,
  );
}
