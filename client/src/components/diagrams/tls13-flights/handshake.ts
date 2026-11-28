/**
 * The TLS 1.3 handshake as data: who sends what, in which order, under which
 * key, and the moment each side holds each secret.
 *
 * Everything here follows RFC 8446. Figure 1 in section 2 gives the message
 * flow, section 5.2 gives the record protection, and section 7.1 gives the
 * key schedule that decides when each traffic secret exists.
 *
 * The picture is a ladder with time running down, so every number below is a
 * vertical distance in design pixels. The sweep clock that drives the
 * animation is also a vertical distance: a record is drawn as a ribbon from
 * its sender to its receiver, and the clock is how far down the ladder the
 * sweep has got. That is why a back-to-back flight reads as a convoy: its
 * records leave one after another and all of them are in the air at once.
 *
 * What is simplified, on purpose:
 *
 *   - Each direction has its own handshake and application traffic secret in
 *     the RFC. One key per phase is drawn, because the point is that both
 *     sides arrive at the same value.
 *   - The optional messages are left out (CertificateRequest, client
 *     authentication, the dummy ChangeCipherSpec records of RFC 8446 D.4),
 *     and so is data the server may send before the client's Finished.
 *   - Spacing is schematic. Nothing here is a measured latency.
 */

export type Side = "client" | "server";

/** How a record is protected on the wire. */
export type Protection = "plain" | "handshake" | "application";

export interface Extension {
  name: string;
  /** Shown beside the name when the host post gives a size for it. */
  bytes?: number;
}

export interface FlightMessage {
  name: string;
  from: Side;
  protection: Protection;
  /** Vertical position of the record leaving its sender. */
  sent: number;
  /** Vertical position where it lands: one flight time later. */
  arrives: number;
  /** Extension names listed under the message name (the hellos only). */
  extensions: Extension[];
  /** One sentence for the caption once this record has arrived. */
  caption: string;
}

export interface KeyMoment {
  side: Side;
  phase: "handshake" | "application";
  /** Where this side first holds the secret. */
  at: number;
  /** Where it is done with the secret (the end of the ladder if never). */
  until: number;
}

/** The sizes a host post states for the key_share extension. */
export interface KeyShareBytes {
  client: number;
  server: number;
}

/** A record falls this far while it crosses the wire. */
export const FLIGHT = 72;
/** Gap between records sent back to back. Room for one line of label. */
export const STAGGER = 26;
/**
 * From the ClientHello landing to the ServerHello leaving. The server has to
 * finish the key exchange first (with ML-KEM, encapsulate), and the gap
 * leaves room for the hello's three lines of label.
 */
export const SERVER_THINK = 64;
/** The client checks the server's Finished before it sends its own. */
export const CLIENT_VERIFY = 20;

const SERVER_HELLO = FLIGHT + SERVER_THINK;
const SERVER_FINISHED = SERVER_HELLO + 4 * STAGGER;
const CLIENT_FINISHED = SERVER_FINISHED + FLIGHT + CLIENT_VERIFY;
/** Where the sweep clock ends: the last record has landed. */
export const LADDER_END = CLIENT_FINISHED + STAGGER + FLIGHT;

function message(
  name: string,
  from: Side,
  protection: Protection,
  sent: number,
  caption: string,
  extensions: Extension[] = [],
): FlightMessage {
  return { name, from, protection, sent, arrives: sent + FLIGHT, extensions, caption };
}

export function buildMessages(keyShare?: KeyShareBytes): FlightMessage[] {
  const hello = (bytes: number | undefined): Extension[] => [
    { name: "supported_versions" },
    { name: "key_share", bytes },
  ];
  return [
    message(
      "ClientHello",
      "client",
      "plain",
      0,
      "The client offers TLS 1.3 and its key share. The record is plaintext, so anyone on the path can read it.",
      hello(keyShare?.client),
    ),
    message(
      "ServerHello",
      "server",
      "plain",
      SERVER_HELLO,
      "The server answers with its key share. From the two shares each side computes the same handshake secret, and every record after this one is sealed.",
      hello(keyShare?.server),
    ),
    message(
      "EncryptedExtensions",
      "server",
      "handshake",
      SERVER_HELLO + STAGGER,
      "Sealed under the handshake secret. The record header on the wire says application data, whatever is inside.",
    ),
    message(
      "Certificate",
      "server",
      "handshake",
      SERVER_HELLO + 2 * STAGGER,
      "The server's certificate chain, also sealed. Four records leave back to back and all of them are in flight at once.",
    ),
    message(
      "CertificateVerify",
      "server",
      "handshake",
      SERVER_HELLO + 3 * STAGGER,
      "A signature over the handshake so far, made with the key the certificate names.",
    ),
    message(
      "Finished",
      "server",
      "handshake",
      SERVER_FINISHED,
      "A MAC over the whole handshake. The application secrets derive from the transcript up to this record, so the server holds them as it sends it and the client as it verifies it.",
    ),
    message(
      "Finished",
      "client",
      "handshake",
      CLIENT_FINISHED,
      "The client's Finished closes the handshake, still sealed under the handshake secret.",
    ),
    message(
      "Application Data",
      "client",
      "application",
      CLIENT_FINISHED + STAGGER,
      "Application data, one round trip after the ClientHello, sealed under the application secret.",
    ),
  ];
}

/**
 * When each side comes to hold each secret (RFC 8446 section 7.1). The server
 * derives the handshake secret before it sends the ServerHello, because its
 * key_share depends on the exchange. The client can only do it once the
 * ServerHello lands. The application secrets come from the transcript through
 * the server's Finished, so they follow the same pattern one step later.
 */
export function buildKeyMoments(): KeyMoment[] {
  return [
    { side: "server", phase: "handshake", at: SERVER_HELLO, until: CLIENT_FINISHED + FLIGHT },
    { side: "client", phase: "handshake", at: SERVER_HELLO + FLIGHT, until: CLIENT_FINISHED },
    { side: "server", phase: "application", at: SERVER_FINISHED, until: LADDER_END },
    { side: "client", phase: "application", at: SERVER_FINISHED + FLIGHT, until: LADDER_END },
  ];
}

/** The clock positions the Step buttons stop at: each record landing. */
export function beats(messages: FlightMessage[]): number[] {
  return messages.map((m) => m.arrives).sort((a, b) => a - b);
}

/** How many records have landed by clock position y. */
export function landed(messages: FlightMessage[], y: number): number {
  let n = 0;
  for (const m of messages) if (m.arrives <= y + 0.5) n += 1;
  return n;
}

/**
 * Sweep speed in design pixels per second. It slows where a side comes to
 * hold a secret, so the moment is not missed, and runs at the base speed
 * everywhere else.
 */
const BASE_SPEED = 74;
const SLOW_FLOOR = 0.42;
const SLOW_WIDTH = 30;

export function sweepSpeed(y: number, moments: KeyMoment[]): number {
  let dip = 0;
  for (const k of moments) {
    const d = (y - k.at) / SLOW_WIDTH;
    dip = Math.max(dip, Math.exp(-d * d));
  }
  return BASE_SPEED * (1 - (1 - SLOW_FLOOR) * dip);
}
