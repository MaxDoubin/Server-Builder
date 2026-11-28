/**
 * Known-answer checks for the BGP propagation figure's model.
 *
 * The figure is a drawing of engine.ts, so what it shows is only as true as
 * that simulation. These check it against answers worked out independently of
 * it: a breadth-first search over the same graph gives the shortest AS_PATH
 * every AS must end up with, and RFC 4271 and RFC 6811 say what a route must
 * look like and when it must be refused.
 *
 *   - After the announcement settles, every AS's best AS_PATH is as short as
 *     the graph allows, is a real walk over live links, repeats no AS, begins
 *     with the neighbor it was learned from and ends at the origin.
 *   - The long link's route reaches the far ASes after a longer one has
 *     already been adopted, and replaces it (the shorter AS_PATH wins).
 *   - After the long link fails, every AS has a route again, none uses the
 *     dead link, and each is as short as the graph minus that link allows.
 *   - A rogue origin captures exactly the ASes it is nearer to, and with
 *     origin validation on, none of them keeps its route and every AS returns
 *     to the path it held before.
 *   - A packet always carries its sender's number at the front.
 *   - AS_PATH length alone decided every settled choice: no AS holds two best
 *     candidates of equal length.
 *   - A route that arrives after validation is on is refused, not stored.
 */
import assert from "node:assert/strict";
import { PREFIX, bestAt, ribAt, simulate, type Timeline } from "../../client/src/components/diagrams/bgp-propagation/engine.ts";
import { FOCUS, LONG_LINK, TOPOLOGY, buildStory } from "../../client/src/components/diagrams/bgp-propagation/story.ts";

let n = 0;
function t(name: string, fn: () => void) {
  try {
    fn();
  } catch (e) {
    console.error(`FAILED: ${name}`);
    throw e;
  }
  n++;
}

const ases = TOPOLOGY.ases;
const asns = ases.map((a) => a.asn);
const origin = TOPOLOGY.origin;
const rogue = TOPOLOGY.rogue;

/** Hop distance from `from` to every AS, over the links not listed in `skip`. */
function distances(from: number, skip: number[] = []): number[] {
  const dist = new Array<number>(ases.length).fill(Infinity);
  dist[from] = 0;
  for (let queue = [from]; queue.length; ) {
    const next: number[] = [];
    for (const i of queue) {
      TOPOLOGY.links.forEach(({ a, b }, link) => {
        if (skip.includes(link)) return;
        const j = a === i ? b : b === i ? a : -1;
        if (j >= 0 && dist[j] === Infinity) {
          dist[j] = dist[i] + 1;
          next.push(j);
        }
      });
    }
    queue = next;
  }
  return dist;
}

function adjacent(x: number, y: number, skip: number[] = []): boolean {
  return TOPOLOGY.links.some(({ a, b }, link) => !skip.includes(link) && ((a === x && b === y) || (a === y && b === x)));
}

const originate = { op: "originate", as: origin } as const;
const spread = simulate(TOPOLOGY, [originate]);
const failed = simulate(TOPOLOGY, [originate, { op: "linkDown", link: LONG_LINK }]);
const hijack = simulate(TOPOLOGY, [originate, { op: "originate", as: rogue }, { op: "validate" }]);

/** The routes every AS holds once a timeline's stop `k` has settled. */
function settled(tl: Timeline, k: number) {
  const at = tl.stops[k].t;
  return ases.map((_, i) => bestAt(tl, i, at).route);
}

function checkWalk(i: number, route: NonNullable<ReturnType<typeof settled>[number]>, skip: number[] = []) {
  const path = route.path;
  assert.equal(new Set(path).size, path.length, `AS${asns[i]}: AS_PATH repeats an AS`);
  assert.ok(!path.includes(asns[i]), `AS${asns[i]}: its own number is in its AS_PATH`);
  assert.equal(path[0], asns[route.from], `AS${asns[i]}: path does not begin at the neighbor it came from`);
  assert.ok(adjacent(i, route.from, skip), `AS${asns[i]}: learned over a link that is not there`);
  // Each AS in the path must be next to the following one, ending at the origin.
  let prev = route.from;
  for (let k = 1; k < path.length; k++) {
    const next = asns.indexOf(path[k]);
    assert.ok(next >= 0 && adjacent(prev, next, skip), `AS${asns[i]}: path is not a walk over live links`);
    prev = next;
  }
  assert.equal(path[path.length - 1], route.origin);
}

t("documentation numbers and prefix", () => {
  for (const asn of asns) assert.ok(asn >= 64496 && asn <= 64511, `${asn} is outside RFC 5398`);
  assert.equal(new Set(asns).size, asns.length);
  assert.equal(PREFIX, "192.0.2.0/24"); // RFC 5737 TEST-NET-1
  assert.ok(asns.length >= 6 && asns.length <= 8);
});

t("announcement: every AS settles on the shortest AS_PATH the graph allows", () => {
  const dist = distances(origin);
  const routes = settled(spread, 0);
  routes.forEach((route, i) => {
    if (i === origin) {
      assert.deepEqual(route && { from: route.from, len: route.path.length }, { from: -1, len: 0 });
      return;
    }
    assert.ok(route, `AS${asns[i]} has no route`);
    assert.equal(route.path.length, dist[i], `AS${asns[i]}: AS_PATH length`);
    assert.equal(route.origin, asns[origin]);
    checkWalk(i, route);
  });
});

t("announcement: the long link's shorter route replaces the longer one already adopted", () => {
  const far = TOPOLOGY.links[LONG_LINK].b;
  const history = spread.best[far];
  assert.ok(history.length >= 2, "the far AS should change its mind");
  const first = history[0].route;
  const final = history[history.length - 1].route;
  assert.ok(first && final);
  assert.ok(first.path.length > final.path.length, "it should move to a shorter AS_PATH");
  assert.equal(final.path.length, 1, "the long link reaches the origin directly");
  assert.ok(history[1].t - history[0].t > 0.8, "long enough apart to see");
  // A shorter path must never be replaced by a longer one in the announcement.
  for (const h of spread.best) {
    for (let k = 1; k < h.length; k++) {
      const a = h[k - 1].route;
      const b = h[k].route;
      if (a && b) assert.ok(b.path.length < a.path.length, "a switch must be to a shorter AS_PATH");
    }
  }
});

t("every packet carries its sender's number first, and withdrawals carry nothing", () => {
  for (const tl of [spread, failed, hijack]) {
    for (const p of tl.packets) {
      if (p.path) {
        assert.equal(p.path[0], asns[p.from]);
        assert.ok(!p.path.includes(asns[p.to]), "never advertised to an AS already in the path");
        assert.equal(p.origin, p.path[p.path.length - 1]);
      } else {
        assert.equal(p.outcome === "withdraw" || p.outcome === "lost", true);
      }
      assert.ok(p.arrive > p.sent);
    }
  }
});

t("no AS holds two best candidates of equal length at any settled stop", () => {
  for (const tl of [spread, failed, hijack]) {
    for (const stop of tl.stops) {
      ases.forEach((_, i) => {
        const rib = ribAt(tl, asns, i, stop.t);
        if (rib.length > 1) assert.notEqual(rib[0].path.length, rib[1].path.length, `AS${asns[i]} would need a tie-break`);
      });
    }
  }
});

t("link failure: everyone recovers, nobody uses the dead link, paths are shortest without it", () => {
  const dist = distances(origin, [LONG_LINK]);
  const routes = settled(failed, 1);
  const { a, b } = TOPOLOGY.links[LONG_LINK];
  routes.forEach((route, i) => {
    if (i === origin) return;
    assert.ok(route, `AS${asns[i]} never recovered`);
    assert.equal(route.path.length, dist[i], `AS${asns[i]}: AS_PATH length after failure`);
    assert.ok(!(i === a && route.from === b) && !(i === b && route.from === a), "uses the failed link");
    checkWalk(i, route, [LONG_LINK]);
  });
  // The AS at the far end really did lose its route for a while: that is the withdrawal.
  const far = b;
  assert.ok(failed.best[far].some((c) => c.route === null), "the far AS should be without a route for a moment");
  // Nothing is drawn crossing the link after it broke.
  for (const p of failed.packets) {
    if (p.link === LONG_LINK && p.sent > failed.stops[1].opAt) assert.fail("a packet was sent over the failed link");
  }
});

t("rogue origin captures exactly the ASes it is nearer to", () => {
  const dLegit = distances(origin);
  const dRogue = distances(rogue);
  const routes = settled(hijack, 1);
  routes.forEach((route, i) => {
    assert.ok(route, `AS${asns[i]} has no route`);
    const captured = route.origin === asns[rogue];
    const expected = i === rogue || dRogue[i] < dLegit[i];
    assert.equal(captured, expected, `AS${asns[i]}: captured=${captured}`);
  });
  assert.ok(routes.filter((r) => r!.origin === asns[rogue]).length >= 3, "enough of the network is captured to see it");
});

t("origin validation: no AS keeps the rogue route, and all return to what they held", () => {
  const before = settled(hijack, 0);
  const after = settled(hijack, 2);
  after.forEach((route, i) => {
    assert.ok(route);
    if (i === rogue) {
      assert.equal(route.from, -1, "the rogue still originates its own route");
      return;
    }
    assert.equal(route.origin, asns[origin], `AS${asns[i]} still routes to the rogue`);
    assert.deepEqual(route.path, before[i]!.path, `AS${asns[i]} did not return to its earlier path`);
  });
  // No validating AS holds the Invalid route in its table either.
  ases.forEach((_, i) => {
    if (i === rogue) return;
    for (const row of ribAt(hijack, asns, i, hijack.stops[2].t)) {
      assert.notEqual(row.path[row.path.length - 1], asns[rogue], `AS${asns[i]} still holds an Invalid route`);
    }
  });
  assert.ok(hijack.validateAt > hijack.stops[1].t, "validation is switched on after the damage is visible");
});

t("origin validation refuses a route that arrives after it is on", () => {
  const early = simulate(TOPOLOGY, [originate, { op: "validate" }, { op: "originate", as: rogue }]);
  const routes = settled(early, 2);
  routes.forEach((route, i) => {
    if (i !== rogue) assert.equal(route?.origin, asns[origin], `AS${asns[i]} accepted the rogue route`);
  });
  assert.ok(early.packets.some((p) => p.outcome === "invalid"), "the rogue's announcement should be refused somewhere");
});

t("the focus AS changes its mind in every take", () => {
  assert.ok(spread.best[FOCUS].length >= 2);
  assert.ok(failed.best[FOCUS].some((c, k) => k > 0 && c.t > failed.stops[0].t));
  assert.ok(hijack.best[FOCUS].some((c) => c.route?.origin === asns[rogue]));
});

t("the story is well formed", () => {
  const story = buildStory();
  assert.equal(story.takes.length, 3);
  story.stops.forEach((s, k) => {
    if (k > 0) assert.ok(s.g > story.stops[k - 1].g, "stops increase");
    assert.ok(s.g <= story.duration);
  });
  story.takes.forEach((take) => {
    assert.ok(take.to > take.from);
    assert.equal(take.captions[0].from, 0);
  });
});

console.log(`${n} test groups passed`);
