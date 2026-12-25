import { test } from "node:test";
import assert from "node:assert/strict";
import { readMap } from "../src/map/readFiles.ts";
import { compose } from "../src/map/scenario.ts";
import { Rig } from "../src/sim/rig.ts";
import { PRESETS } from "../src/weather/presets.ts";

const rig = new Rig(readMap());
const { base } = rig, { info: m } = base;

test("the map becomes homes, roads and fuel", () => {
  const s = compose(base);
  const homes = s.structures.filter((b) => b.kind === "home").length;
  assert.ok(homes > 1500 && homes < s.structures.length, `${homes} homes`);
  assert.ok(s.structures.length > 2100 && s.structures.length === base.structures.length);
  base.roads.forEach((r, i) => r && assert.equal(s.fuel[i], 91));
});

test("a red flag fire takes homes on the real map", () => {
  const p = PRESETS.find((x) => x.id === "redflag")!, f = rig.fire({ seed: 3, start: Date.parse(p.date), weather: () => p.weather });
  f.ignite(210, m.n - 60);
  f.advance(120 * 60);
  assert.ok(f.stats().homesLost >= 10, `${f.stats().homesLost} lost`);
});
