/**
 * IPv4 subnet arithmetic behind the subnet calculator and its prefix
 * boundary figure.
 *
 * Every value is derived from two unsigned 32-bit integers: the address and
 * the mask. JavaScript's bitwise operators return a *signed* int32, so any
 * intermediate whose top bit can be set is passed through `>>> 0` before it
 * is compared, printed, or used in further arithmetic.
 *
 * This lives apart from the page so the calculator and the figure that
 * drags the prefix boundary call the same functions and cannot disagree.
 */

/* ---------------------------------------------------------------- parsing */

// Leading zeros are rejected on purpose: inet_aton reads "010" as octal 8,
// so an address written that way means different things to different tools.
const OCTET = /^(0|[1-9][0-9]{0,2})$/;

export function parseIpv4(text: string): number | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!OCTET.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value >>> 0;
}

export function ipToString(value: number): string {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".");
}

export function toBits(value: number): string {
  return (value >>> 0).toString(2).padStart(32, "0");
}

// `0xffffffff << 32` is `0xffffffff << 0` in JS, because the shift count is
// taken modulo 32. /0 therefore has to be special-cased.
export function prefixToMask(prefix: number): number {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

export function maskToPrefix(mask: number): number | null {
  const bits = toBits(mask);
  if (!/^1*0*$/.test(bits)) return null;
  const firstZero = bits.indexOf("0");
  return firstZero === -1 ? 32 : firstZero;
}

/* --------------------------------------------------- special-use registry */

interface RangeSpec {
  cidr: string;
  label: string;
  rfc: string;
}

const SPECIAL_USE: RangeSpec[] = [
  { cidr: "0.0.0.0/8", label: "This network", rfc: "RFC 1122" },
  { cidr: "10.0.0.0/8", label: "Private (RFC 1918)", rfc: "RFC 1918" },
  { cidr: "100.64.0.0/10", label: "Carrier-grade NAT", rfc: "RFC 6598" },
  { cidr: "127.0.0.0/8", label: "Loopback", rfc: "RFC 1122" },
  { cidr: "169.254.0.0/16", label: "Link-local (APIPA)", rfc: "RFC 3927" },
  { cidr: "172.16.0.0/12", label: "Private (RFC 1918)", rfc: "RFC 1918" },
  { cidr: "192.0.0.0/24", label: "IETF protocol assignments", rfc: "RFC 6890" },
  { cidr: "192.0.2.0/24", label: "Documentation (TEST-NET-1)", rfc: "RFC 5737" },
  { cidr: "192.88.99.0/24", label: "6to4 relay anycast (deprecated)", rfc: "RFC 7526" },
  { cidr: "192.168.0.0/16", label: "Private (RFC 1918)", rfc: "RFC 1918" },
  { cidr: "198.18.0.0/15", label: "Benchmarking", rfc: "RFC 2544" },
  { cidr: "198.51.100.0/24", label: "Documentation (TEST-NET-2)", rfc: "RFC 5737" },
  { cidr: "203.0.113.0/24", label: "Documentation (TEST-NET-3)", rfc: "RFC 5737" },
  { cidr: "224.0.0.0/4", label: "Multicast", rfc: "RFC 5771" },
  { cidr: "255.255.255.255/32", label: "Limited broadcast", rfc: "RFC 919" },
  { cidr: "240.0.0.0/4", label: "Reserved (former class E)", rfc: "RFC 1112" },
];

// Longest prefix first, so 192.0.2.0/24 wins over any shorter block it sits in.
const RANGES = SPECIAL_USE.map((spec) => {
  const [addr, len] = spec.cidr.split("/");
  const prefix = Number(len);
  const base = parseIpv4(addr) ?? 0;
  return { ...spec, prefix, base: (base & prefixToMask(prefix)) >>> 0 };
}).sort((a, b) => b.prefix - a.prefix);

export function classifyRange(ip: number): { label: string; rfc: string; cidr: string } | null {
  for (const range of RANGES) {
    if (((ip & prefixToMask(range.prefix)) >>> 0) === range.base) {
      return { label: range.label, rfc: range.rfc, cidr: range.cidr };
    }
  }
  return null;
}

export function classfulClass(ip: number): { letter: string; detail: string } {
  const first = (ip >>> 24) & 255;
  if (first <= 127) return { letter: "A", detail: "default mask /8" };
  if (first <= 191) return { letter: "B", detail: "default mask /16" };
  if (first <= 223) return { letter: "C", detail: "default mask /24" };
  if (first <= 239) return { letter: "D", detail: "multicast, no host mask" };
  return { letter: "E", detail: "reserved, not routable" };
}

/* ---------------------------------------------------------------- parsing */

export type ParseOutcome =
  | { kind: "empty" }
  | { kind: "hint"; message: string }
  | { kind: "error"; message: string }
  | { kind: "ok"; ip: number; prefix: number };

export function parseInput(raw: string): ParseOutcome {
  const text = raw.trim();
  if (!text) return { kind: "empty" };

  // Accepts "a.b.c.d/24", "a.b.c.d/255.255.255.0", and "a.b.c.d 255.255.255.0".
  const normalised = text.replace(/\s+/g, " ");
  let addrPart = normalised;
  let maskPart = "";

  const slash = normalised.indexOf("/");
  if (slash !== -1) {
    addrPart = normalised.slice(0, slash).trim();
    maskPart = normalised.slice(slash + 1).trim();
  } else {
    const spaced = normalised.split(" ");
    if (spaced.length === 2) {
      addrPart = spaced[0];
      maskPart = spaced[1];
    } else if (spaced.length > 2) {
      return { kind: "error", message: "Too many parts. Expected an address and one mask." };
    }
  }

  const ip = parseIpv4(addrPart);
  if (ip === null) {
    if (/^[0-9.]*$/.test(addrPart) && addrPart.split(".").length < 4) {
      return { kind: "hint", message: "Keep going: an IPv4 address needs four octets." };
    }
    return {
      kind: "error",
      message:
        "That is not a valid IPv4 address. Four octets, 0 to 255, no leading zeros (008 would be read as octal by some tools).",
    };
  }

  if (!maskPart) {
    return { kind: "hint", message: "Add a prefix, for example /26, or a dotted mask." };
  }

  if (maskPart.includes(".")) {
    const maskValue = parseIpv4(maskPart);
    if (maskValue === null) return { kind: "error", message: "The dotted mask is not a valid IPv4 value." };
    const prefix = maskToPrefix(maskValue);
    if (prefix === null) {
      return {
        kind: "error",
        message: `${ipToString(maskValue)} is not a contiguous mask. A netmask has to be a run of 1 bits followed by a run of 0 bits.`,
      };
    }
    return { kind: "ok", ip, prefix };
  }

  if (!/^\d{1,2}$/.test(maskPart)) {
    return { kind: "error", message: "The prefix length must be a whole number from 0 to 32." };
  }
  const prefix = Number(maskPart);
  if (prefix > 32) return { kind: "error", message: "The prefix length must be from 0 to 32." };
  return { kind: "ok", ip, prefix };
}

/* ------------------------------------------------------------ calculation */

export interface Subnet {
  ip: number;
  prefix: number;
  mask: number;
  wildcard: number;
  network: number;
  broadcast: number | null;
  first: number;
  last: number;
  total: number;
  usable: number;
  note: string;
}

export function calculate(ip: number, prefix: number): Subnet {
  const mask = prefixToMask(prefix);
  const wildcard = (~mask) >>> 0;
  const network = (ip & mask) >>> 0;
  const total = Math.pow(2, 32 - prefix);

  if (prefix === 32) {
    return {
      ip,
      prefix,
      mask,
      wildcard,
      network,
      broadcast: null,
      first: network,
      last: network,
      total: 1,
      usable: 1,
      note: "A /32 is a single address: a host route, a loopback, or one entry in an ACL. There is no network or broadcast address to give up.",
    };
  }

  if (prefix === 31) {
    // RFC 3021: on a point-to-point link both addresses are usable and there
    // is no broadcast address, because a link with two ends does not need one.
    return {
      ip,
      prefix,
      mask,
      wildcard,
      network,
      broadcast: null,
      first: network,
      last: (network + 1) >>> 0,
      total: 2,
      usable: 2,
      note: "RFC 3021: on a /31 point-to-point link both addresses are usable and there is no broadcast address. Older equipment may refuse to accept a /31 on an interface.",
    };
  }

  const broadcast = (network | wildcard) >>> 0;
  return {
    ip,
    prefix,
    mask,
    wildcard,
    network,
    broadcast,
    first: (network + 1) >>> 0,
    last: (broadcast - 1) >>> 0,
    total,
    usable: total - 2,
    note: "",
  };
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}
