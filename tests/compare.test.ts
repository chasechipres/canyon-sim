import { test } from "node:test";
import assert from "node:assert/strict";
import { readMap } from "../src/map/readFiles.ts";
import { MOWED, THINNED } from "../src/map/scenario.ts";
import { answer, compare, homesHelped, range, type PlanResult } from "../src/sim/compare.ts";
import { Rig } from "../src/sim/rig.ts";
import { STRATEGIES, combine, planSize } from "../src/sim/strategies.ts";
import { PRESETS } from "../src/weather/presets.ts";

const rig = new Rig(readMap());
const plan = (id: string) => ({ id, plan: STRATEGIES.find((s) => s.id === id)!.build(rig.base) });

test("range gives the middle and eight runs in ten", () => {
  const r = range([10, 0, 5, 1, 9, 2, 8, 3, 7, 4, 6]);
  assert.deepEqual([r.low, r.middle, r.high, r.mean], [1, 5, 9, 5]);
  assert.equal(range([]).middle, 0);
});

test("plans report their size, and combining keeps the stronger work", () => {
  const none = planSize(rig.base, plan("nothing").plan), roads = plan("roads").plan, space = plan("space").plan;
  assert.deepEqual(none, { homesHardened: 0, homesCleared: 0, acres: 0 });
  assert.ok(planSize(rig.base, roads).acres > 100 && planSize(rig.base, space).homesCleared > 400);
  const both = combine(roads, space);
  both.land.forEach((v, i) => {
    if (roads.land[i] === MOWED || space.land[i] === MOWED) assert.equal(v, MOWED);
    else if (roads.land[i] === THINNED) assert.equal(v, THINNED);
  });
});

test("the same fires under two plans: everything together loses fewer homes, and says which", () => {
  const p = PRESETS.find((x) => x.id === "redflag")!;
  const plans = [plan("nothing"), { ...plan("nothing"), id: "again" }, plan("all")];
  let results: PlanResult[] = [], steps = 0;
  for (const s of compare(rig, { starts: [[210, rig.base.info.n - 60]], start: Date.parse(p.date), weather: () => p.weather, hours: 1, runs: 3, plans, tags: [] })) {
    results = s.results;
    assert.equal(s.done, ++steps);
  }
  const [none, again, all] = results;
  assert.equal(steps, 9);
  assert.deepEqual(none.lost, again.lost);
  assert.ok(range(all.lost).mean < range(none.lost).mean, `${all.lost} vs ${none.lost}`);
  const helped = homesHelped(rig.base.structures, none, all);
  assert.ok(helped.length > 0 && helped[0].before > helped[0].after);
  assert.ok(helped.every((h, k) => !k || h.before - h.after <= helped[k - 1].before - helped[k - 1].after));
});

test("the answer names the best single step, not everything at once, and owns up when nothing helped", () => {
  const r = (id: string, ...lost: number[]): PlanResult => ({ id, lost, acres: [], cutOff: [], edge: 0, timesLost: new Uint16Array(0) });
  const none = r("nothing", 7, 12, 8), all = r("all", 0, 2, 2);
  assert.deepEqual(answer([none, r("harden", 5, 4, 7), r("space", 2, 3, 3), all, r("mine", 0, 0, 0)]), { best: "space", before: 8, after: 3, all: 2 });
  assert.equal(answer([none, r("harden", 5, 9, 5), r("space", 5, 6, 5), all]).best, "space"); // a tie goes to the better average
  assert.deepEqual(answer([none, r("harden", 7, 12, 8), all]), { best: null, before: 8, after: 8, all: 2 });
  assert.equal(answer([r("nothing", 0, 0, 0), r("harden", 0, 0, 0)]).best, null);
});
