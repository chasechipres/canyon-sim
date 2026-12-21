// Checks the Rothermel model against BehavePlus's own code. tests/behave-reference.json was printed by
// tests/behave-reference.cpp built against firelab/behave (see the comment at the top of that file).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fuelModel, FUEL_MODELS } from "../src/fire/fuelModels.ts";
import { prepareFuelbed, surfaceSpread, flameLengthFt, rosAtAngle } from "../src/fire/rothermel.ts";

interface Ref {
  fuel: number;
  m: number[];
  wind_mph: number;
  slope_pct: number;
  wind_dir: number;
  ros_ftmin: number;
  dir: number;
  lw: number;
  fl_ft: number;
  ib_btuftfs: number;
}
const refs: Ref[] = JSON.parse(readFileSync(new URL("./behave-reference.json", import.meta.url), "utf8"));

const close = (a: number, b: number, rel = 1e-3, abs = 1e-6) => Math.abs(a - b) <= Math.max(abs, rel * Math.abs(b));

test("has all 40 Scott & Burgan models and the non-burnable codes", () => {
  const codes = Object.keys(FUEL_MODELS).map(Number);
  assert.equal(codes.filter((c) => c > 100).length, 40);
  for (const c of [91, 92, 93, 98, 99]) assert.equal(FUEL_MODELS[c].burnable, false);
  assert.equal(fuelModel(12345).code, 99);
});

test(`matches BehavePlus on ${refs.length} cases`, () => {
  for (const r of refs) {
    const [d1, d10, d100, herb, woody] = r.m.map((v) => v / 100);
    const bed = prepareFuelbed(fuelModel(r.fuel), { d1, d10, d100, herb, woody });
    const s = surfaceSpread(bed, r.wind_mph * 88, (r.wind_dir * Math.PI) / 180, r.slope_pct / 100);
    const where = `fuel ${r.fuel} moisture ${r.m} wind ${r.wind_mph} mph at ${r.wind_dir} deg, slope ${r.slope_pct}%`;
    assert.ok(close(s.ros, r.ros_ftmin), `${where}: ROS ${s.ros} vs ${r.ros_ftmin}`);
    let dir = (s.dir * 180) / Math.PI;
    if (dir < 0) dir += 360;
    assert.ok(Math.abs(dir - r.dir) < 0.05 || r.ros_ftmin === 0, `${where}: direction ${dir} vs ${r.dir}`);
    assert.ok(close(s.lw, r.lw), `${where}: L/W ${s.lw} vs ${r.lw}`);
    assert.ok(close(s.intensity, r.ib_btuftfs), `${where}: intensity ${s.intensity} vs ${r.ib_btuftfs}`);
    assert.ok(close(flameLengthFt(s.intensity), r.fl_ft), `${where}: flame length`);
  }
});

test("spread is fastest at the head and slowest at the back", () => {
  const bed = prepareFuelbed(fuelModel(102), { d1: 0.04, d10: 0.05, d100: 0.06, herb: 0.3, woody: 0.6 });
  const s = surfaceSpread(bed, 10 * 88, 0, 0);
  assert.ok(close(rosAtAngle(s, 0), s.ros));
  assert.ok(rosAtAngle(s, Math.PI / 2) < s.ros);
  assert.ok(rosAtAngle(s, Math.PI) < rosAtAngle(s, Math.PI / 2));
});

test("wet fuel doesn't burn", () => {
  const bed = prepareFuelbed(fuelModel(102), { d1: 0.3, d10: 0.3, d100: 0.3, herb: 1.5, woody: 1.5 });
  assert.equal(surfaceSpread(bed, 880, 0, 0).ros, 0);
});
