// The fuller smoke and flames (src/webgpu/): what the fire gives off has to match what the simulation says.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { add, noFire } from "../src/sim/frame.ts";
import { NEVER, type Frame, type Step } from "../src/sim/messages.ts";
import { boxFor, room, suits } from "../src/webgpu/box.ts";
import { Source } from "../src/webgpu/source.ts";

/** A front 10 cells wide moving south at 0.5 m/s: each row of 10 m cells catches 20 s after the last. */
const frame = (rows = [0, 10]): Frame => {
  const f = noFire(1, 1200, 1200);
  add(f, step(...rows as [number, number]));
  return f;
};
/** Some of its rows. */
const step = (from: number, to: number): Step => {
  const w = 10, count = w * (to - from), cells = new Int32Array(count), lit = new Float32Array(count), look = new Uint8Array(4 * count);
  for (let i = 0; i < count; i++) {
    const r = from + Math.floor(i / w);
    cells[i] = (595 + r) * 1200 + 595 + (i % w);
    lit[i] = 20 * r;
    look.set([25.5 * Math.log2(1 + 5000 / 100), 60 / 8, 900 / 16, 0], 4 * i);
  }
  return { type: "step", run: 1, grown: 0, t: 20 * to, n: 1200, rows: 1200, cells, lit, look, structLit: new Float32Array([NEVER, 0]), cutOffAt: new Float32Array(2), tankAt: new Float32Array(0), stats: [], events: [], shifts: [] };
};
/** The fire window's middle is the middle of the world here. */
const where = { x: 0, z: 0, wide: 12000, tall: 12000, cell: 10 }, home = { x: 0, z: 0, roof: 6, wide: 7 };
const air = { x: -400, z: -400, cell: 25, nx: 32, nz: 32 };

test("all the heat and smoke of the fire goes into the air, wherever it burns", () => {
  const s = new Source(frame(), where, () => null), out = new Float32Array(4 * air.nx * air.nz);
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
  const s = new Source(frame(), where, () => null);
  let kj = 0;
  for (let t = 0; t < 1300; t++) kj += s.total(t + 0.5).kw;
  // 5000 kW/m at 0.5 m/s is 10,000 kJ/m2, over 100 cells of 100 m2.
  assert.ok(Math.abs(kj / (10000 * 100 * 100) - 1) < 0.05, `${kj}`);
});

test("nothing comes off before a cell catches, and a burning home adds its own", () => {
  const bare = new Source(frame(), where, () => null), lived = new Source(frame(), where, () => home);
  assert.equal(bare.total(-1).kw, 0);
  assert.ok(lived.total(300).kw > bare.total(300).kw + 5000);
});

test("flames on a burning home stand on its roof, taller than a person, until it has burned out", () => {
  const s = new Source(frame(), where, () => home), cells = { x: -100, z: -100, cell: 10, nx: 20, nz: 20 }, out = new Float32Array(4 * 400);
  const seen = (t: number) => {
    const count = s.roofs(cells, t, out);
    return { count, roof: Math.max(...out.filter((_, k) => k % 4 === 0)), tall: Math.max(...out.filter((_, k) => k % 4 === 1)) };
  };
  assert.deepEqual(seen(100), { count: 0, roof: 0, tall: 0 });
  assert.equal(seen(1500).count, 1);
  assert.equal(seen(1500).roof, 6);
  assert.ok(seen(1500).tall > 6);
  assert.equal(seen(4300).count, 0);
});

test("the box of air is told where flames are now, not everywhere that ever burned", () => {
  const s = new Source(frame(), where, () => null);
  assert.equal(s.extent(-1), null);
  const early = s.extent(10)!, late = s.extent(220)!;
  assert.ok(early.z1 < late.z0, "the front has moved south and the ground behind it is out");
  assert.equal(s.extent(5000), null);
  assert.ok(s.total(5000).smoke === 0 && s.total(400).smoke > 0, "embers smoke after the flames, then stop");
});

test("a moved fire window moves its fire with it", () => {
  const a = new Source(frame(), where, () => null).extent(150)!, b = new Source(frame(), { ...where, x: 3000, z: -6000 }, () => null).extent(150)!;
  assert.deepEqual([b.x0 - a.x0, b.z1 - a.z1], [3000, -6000]);
});

test("a fire that's heard of bit by bit is the same as one that's heard of at once", () => {
  const f = frame([0, 3]), bits = new Source(f, where, () => null), whole = new Source(frame(), where, () => null), cells = { ...air, cell: 10 };
  const drawn = new Map<number, number[]>(), all = new Map<number, number[]>();
  bits.flames(cells, false, (i, ...is) => drawn.set(i, is));
  for (const [from, to] of [[3, 4], [4, 9], [9, 10]]) {
    add(f, step(from, to));
    bits.extend(f, () => null);
    let told = 0;
    bits.flames(cells, false, (i, ...is) => { drawn.set(i, is); told++; });
    assert.ok(told <= 10 * (to - from + 1) + 30 * (to - from), "only what's new, and what it touches");
  }
  whole.flames(cells, true, (i, ...is) => all.set(i, is));
  assert.deepEqual([...drawn].sort((a, b) => a[0] - b[0]), [...all].sort((a, b) => a[0] - b[0]));
  for (const t of [30, 150, 400, 900]) assert.deepEqual([bits.total(t), bits.extent(t)], [whole.total(t), whole.extent(t)]);
});

test("a browser without WebGPU never downloads any of it: the app only fetches it when asked", () => {
  const files = [...["app", "map", "scene", "sim", "weather"].flatMap((dir) => readdirSync(`src/${dir}`, { recursive: true, encoding: "utf8" }).filter((f) => /\.\w+$/.test(f)).map((f) => `src/${dir}/${f}`)), "src/main.ts", "index.html"];
  for (const f of files) for (const line of readFileSync(f, "utf8").split("\n")) {
    if (line.includes("webgpu/")) assert.ok(/^import type |await import\(/.test(line.trim()) || line.includes("} = await import("), `${f}: ${line.trim()}`);
  }
});

test("the box of air moves when a fire needs it to, not every time one is looked at", () => {
  const wind: [number, number] = [8, -3], fire = (w: number, x = 0) => ({ x0: x - w / 2, x1: x + w / 2, z0: -w / 2, z1: w / 2 });
  for (const w of [50, 800, 1600, 3000, 5000, 9000]) {
    const e = fire(w), b = boxFor(e, wind, 2560);
    assert.ok(b.side >= 2560 && b.side <= 10000 && b.side % 10 === 0);
    if (w <= 5000) assert.ok(room(b, e) > 200, `${w} m wide has ${room(b, e)} m`);
    assert.ok(suits(b, e, wind, 2560), `a new box suits a fire ${w} m wide`);
    assert.ok(suits(b, fire(w + 40), wind, 2560), `and still does after a minute's growth at ${w} m`);
  }
  const b = boxFor(fire(1600), wind, 2560);
  assert.ok(!suits(b, fire(1600, 1500), wind, 2560), "one that has run off needs another");
  assert.ok(!suits(boxFor(fire(6000), wind, 2560), fire(200), wind, 2560), "and so does a small one in a huge box");
});
