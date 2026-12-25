import { test } from "node:test";
import assert from "node:assert/strict";
import { readMap } from "../src/map/readFiles.ts";
import { cellAt, compose, type Tag } from "../src/map/scenario.ts";
import { Rig } from "../src/sim/rig.ts";
import { PRESETS } from "../src/weather/presets.ts";

const rig = new Rig(readMap());
const { base } = rig, { info: m } = base;
const tag = (kind: Tag["kind"], x: number, y: number): Tag => ({ id: kind, kind, x, y, note: "", created: "" });

test("the map becomes homes, roads and fuel", () => {
  const s = compose(base, []);
  const homes = s.structures.filter((b) => b.kind === "home").length;
  assert.ok(homes > 1500 && homes < s.structures.length, `${homes} homes`);
  assert.ok(s.structures.length > 2100 && s.structures.length === base.structures.length);
  base.roads.forEach((r, i) => r && assert.equal(s.fuel[i], 91));
});

test("tags change the scene and nothing else changes the map underneath", () => {
  const before = base.grids.fuel.slice();
  const s = compose(base, [tag("propane", 2500, 2500), tag("water", 2000, 2000), tag("woodpile", 1500, 1500), tag("shed", 1005, 1005), tag("note", 9, 9)]);
  const at = (x: number, y: number) => { const [c, r] = cellAt(m, x, y); return s.fuel[r * m.n + c]; };
  assert.deepEqual(s.hazards.map((h) => h.kind), ["propane"]);
  assert.equal(at(2000, 2000), 98);
  assert.equal(at(1500, 1500), 203);
  assert.equal(s.structures.length, base.structures.length + 1);
  assert.deepEqual(base.grids.fuel, before);
});

test("a red flag fire takes homes on the real map", () => {
  const p = PRESETS.find((x) => x.id === "redflag")!, f = rig.fire({ seed: 3, start: Date.parse(p.date), weather: () => p.weather });
  f.ignite(210, m.n - 60);
  f.advance(120 * 60);
  assert.ok(f.stats().homesLost >= 10, `${f.stats().homesLost} lost`);
});
