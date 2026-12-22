// The WebGPU smoke test page (src/webgpu/): what the fire gives off has to match what the simulation says.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { NEVER, type Frame } from "../src/sim/messages.ts";
import { Source } from "../src/webgpu/source.ts";

/** A front 10 cells wide moving south at 0.5 m/s: each row of 10 m cells catches 20 s after the last. */
const frame = (): Frame => {
  const w = 10, h = 10, lit = new Float32Array(w * h), look = new Uint8Array(4 * w * h);
  for (let i = 0; i < w * h; i++) {
    lit[i] = 20 * Math.floor(i / w);
    look.set([25.5 * Math.log2(1 + 5000 / 100), 60 / 8, 900 / 16, 0], 4 * i);
  }
  return { type: "frame", run: 1, t: 200, box: { c: 595, r: 595, w, h }, lit, look, structLit: new Float32Array([NEVER, 0]), cutOffAt: new Float32Array(2), tankAt: new Float32Array(0), stats: [], events: [] };
};
const air = { x: -400, z: -400, cell: 25, nx: 32, nz: 32 };

test("all the heat and smoke of the fire goes into the air, wherever it burns", () => {
  const s = new Source(frame(), 10, 12000, () => null), out = new Float32Array(4 * air.nx * air.nz);
  for (const t of [30, 150, 400]) {
    s.into(air, t, out);
    let heat = 0, smoke = 0;
    for (let k = 0; k < out.length; k += 4) {
      heat += out[k];
      smoke += out[k + 1];
    }
    const want = s.total(t);
    assert.ok(Math.abs((heat * 0.98 * air.cell ** 3) / (0.7 * want.kw) - 1) < 1e-3, `heat at ${t} s`);
    assert.ok(Math.abs((smoke * air.cell ** 3) / (1000 * want.smoke) - 1) < 1e-3, `smoke at ${t} s`);
  }
});

test("over its whole life a cell gives off its front's strength divided by its speed, once", () => {
  const s = new Source(frame(), 10, 12000, () => null);
  let kj = 0;
  for (let t = 0; t < 1300; t++) kj += s.total(t + 0.5).kw;
  // 5000 kW/m at 0.5 m/s is 10,000 kJ/m2, over 100 cells of 100 m2.
  assert.ok(Math.abs(kj / (10000 * 100 * 100) - 1) < 0.05, `${kj}`);
});

test("nothing comes off before a cell catches, and a burning home adds its own", () => {
  const bare = new Source(frame(), 10, 12000, () => null), home = new Source(frame(), 10, 12000, () => [0, 0]);
  assert.equal(bare.total(-1).kw, 0);
  assert.ok(home.total(300).kw > bare.total(300).kw + 5000);
});

test("the app itself doesn't load any of the test page", () => {
  for (const dir of ["app", "map", "scene", "sim", "weather"]) for (const f of readdirSync(`src/${dir}`)) assert.ok(!readFileSync(`src/${dir}/${f}`, "utf8").includes("webgpu"), `${dir}/${f}`);
  assert.ok(!readFileSync("src/main.ts", "utf8").includes("webgpu") && !readFileSync("index.html", "utf8").includes("webgpu"));
});
