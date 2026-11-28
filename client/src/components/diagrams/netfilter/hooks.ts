/**
 * What the netfilter figure draws, as data.
 *
 * Every row is one registration on one IPv4 hook, listed in the order the
 * kernel runs them: lowest priority first. The numbers are the NF_IP_PRI_*
 * values from include/uapi/linux/netfilter_ipv4.h, and the table-to-hook
 * pairs are the valid_hooks of net/ipv4/netfilter/iptable_{raw,mangle,nat,
 * filter,security}.c plus the ipv4_conntrack_ops array in
 * net/netfilter/nf_conntrack_proto.c. Nothing here is a style choice, so
 * nothing here should be edited to make the picture tidier.
 *
 * Two names are nftables vocabulary rather than iptables tables. The nat
 * table registers twice on each side of the filter table, and the post
 * calls those two slots dstnat (-100) and srcnat (100). The figure uses the
 * post's names because the ordering around filter is the whole point.
 */

export type HookId = "prerouting" | "input" | "forward" | "output" | "postrouting";

export type JourneyId = "inbound" | "forwarded" | "generated";

export interface Stage {
  name: string;
  /** Conntrack is kernel machinery, not a table, and is drawn apart. */
  kind: "table" | "conntrack";
  priority: number;
}

/**
 * Conntrack's confirm step registers at INT_MAX: last in input and
 * postrouting, whatever else is hooked there.
 */
const INT_MAX = 2147483647;

const RAW: Stage = { name: "raw", kind: "table", priority: -300 };
const CONNTRACK: Stage = { name: "conntrack", kind: "conntrack", priority: -200 };
const MANGLE: Stage = { name: "mangle", kind: "table", priority: -150 };
const DSTNAT: Stage = { name: "dstnat", kind: "table", priority: -100 };
const FILTER: Stage = { name: "filter", kind: "table", priority: 0 };
const SECURITY: Stage = { name: "security", kind: "table", priority: 50 };
const SRCNAT: Stage = { name: "srcnat", kind: "table", priority: 100 };
const CONFIRM: Stage = { name: "confirm", kind: "conntrack", priority: INT_MAX };

export const HOOK_STACKS: Readonly<Record<HookId, readonly Stage[]>> = {
  prerouting: [RAW, CONNTRACK, MANGLE, DSTNAT],
  input: [MANGLE, FILTER, SECURITY, SRCNAT, CONFIRM],
  forward: [MANGLE, FILTER, SECURITY],
  output: [RAW, CONNTRACK, MANGLE, DSTNAT, FILTER, SECURITY],
  postrouting: [MANGLE, SRCNAT, CONFIRM],
};

/** One step of a journey: a hook, or one of the two routing decisions. */
export type Step = HookId | "routeIn" | "routeOut";

export interface Journey {
  id: JourneyId;
  label: string;
  /** Where the packet starts: out on the wire, or inside a local process. */
  from: "network" | "process";
  to: "network" | "process";
  steps: readonly Step[];
  /** One plain sentence for the caption. */
  summary: string;
}

/*
  The routing decision after prerouting is what splits the path: a local
  address goes to input, anything else to forward. A locally generated packet
  has its route chosen before it reaches output, so that decision comes first:
  __ip_queue_xmit finds the route (or reuses the socket's cached one) and only
  then calls ip_local_out, which runs the output hook with the route attached.
*/
export const JOURNEYS: Readonly<Record<JourneyId, Journey>> = {
  inbound: {
    id: "inbound",
    label: "Inbound",
    from: "network",
    to: "process",
    steps: ["prerouting", "routeIn", "input"],
    summary:
      "Addressed to this host. The routing decision finds a local address, so the packet takes input and ends at a local process. It never reaches forward or postrouting.",
  },
  forwarded: {
    id: "forwarded",
    label: "Forwarded",
    from: "network",
    to: "network",
    steps: ["prerouting", "routeIn", "forward", "postrouting"],
    summary:
      "Addressed to another host. The routing decision sends the packet to forward, then out through postrouting. It never touches input or output, so no rule there can see it.",
  },
  generated: {
    id: "generated",
    label: "Generated",
    from: "process",
    to: "network",
    steps: ["routeOut", "output", "postrouting"],
    summary:
      "Made by a local process. Its route is chosen first, then it passes output and postrouting. It never touches prerouting, input or forward, so no rule there can see it.",
  },
};

export const JOURNEY_ORDER: readonly JourneyId[] = ["inbound", "forwarded", "generated"];

/** Text alternative for the canvas: the ordered path, hook by hook. */
export function describeJourney(journey: Journey): string {
  const parts: string[] = [];
  parts.push(journey.from === "process" ? "A packet made by a local process" : "A packet arriving from the network");
  for (const step of journey.steps) {
    if (step === "routeIn" || step === "routeOut") {
      parts.push("the routing decision");
    } else {
      const stages = HOOK_STACKS[step].map((s) => s.name).join(", ");
      parts.push(`the ${step} hook (${stages})`);
    }
  }
  parts.push(journey.to === "process" ? "a local process" : "out to the network");
  return `${parts.join(", then ")}.`;
}
