import { test } from "node:test";
import assert from "node:assert/strict";
import { readMap } from "../src/map/readFiles.ts";
import { MOWED, THINNED, cellAt, compose, defend, emptyPlan, type Tag } from "../src/map/scenario.ts";
import { Rig } from "../src/sim/rig.ts";
import { PRESETS } from "../src/weather/presets.ts";

const rig = new Rig(readMap());
const { base } = rig, { info: m } = base;
const tag = (kind: Tag["kind"], x: number, y: number): Tag => ({ id: kind, kind, x, y, note: "", created: "" });

test("the map becomes homes, roads and fuel", () => {
  const s = compose(base, emptyPlan(m.n ** 2), []);
  const homes = s.structures.filter((b) => b.kind === "home").length;
  assert.ok(homes > 1500 && homes < s.structures.length, `${homes} homes`);
  assert.ok(s.structures.length > 2100 && s.structures.length === base.structures.length);
  base.roads.forEach((r, i) => r && assert.equal(s.fuel[i], 91));
});

test("tags change the scene and nothing else changes the map underneath", () => {
  const before = base.grids.fuel.slice();
  const s = compose(base, emptyPlan(m.n ** 2), [tag("propane", 2500, 2500), tag("water", 2000, 2000), tag("woodpile", 1500, 1500), tag("shed", 1005, 1005), tag("note", 9, 9)]);
  const at = (x: number, y: number) => { const [c, r] = cellAt(m, x, y); return s.fuel[r * m.n + c]; };
  assert.deepEqual(s.hazards.map((h) => h.kind), ["propane"]);
  assert.equal(at(2000, 2000), 98);
  assert.equal(at(1500, 1500), 203);
  assert.equal(s.structures.length, base.structures.length + 1);
  assert.deepEqual(base.grids.fuel, before);
});

test("defensible space mows close in and thins further out", () => {
  const plan = emptyPlan(m.n ** 2), s = base.structures.find((b) => b.kind === "home" && b.col > 50 && b.row > 50)!;
  defend(m, plan, s);
  const [c, r] = [s.cells[0] % m.n, Math.floor(s.cells[0] / m.n)];
  assert.equal(plan.land[r * m.n + c], MOWED);
  const count = (v: number) => plan.land.reduce((a, x) => a + (x === v ? 1 : 0), 0);
  assert.ok(count(THINNED) > count(MOWED) && count(MOWED) >= 5);
});

test("protecting every home saves homes in a red flag fire on the real map", () => {
  const p = PRESETS.find((x) => x.id === "redflag")!;
  const plan = emptyPlan(m.n ** 2);
  base.structures.forEach((s, k) => {
    if (s.kind !== "home") return;
    defend(m, plan, s);
    plan.hardened.add(k);
    plan.clearEdge.add(k);
  });
  const run = (pl?: typeof plan) => {
    const f = rig.fire({ seed: 3, start: Date.parse(p.date), weather: () => p.weather }, pl);
    f.ignite(210, m.n - 60);
    f.advance(120 * 60);
    return f.stats();
  };
  const none = run(), full = run(plan);
  assert.ok(none.homesLost >= 10, `${none.homesLost} lost with no protection`);
  assert.ok(full.homesLost < none.homesLost / 2, `${full.homesLost} vs ${none.homesLost}`);
});
