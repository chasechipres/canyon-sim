import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { joinWalls, layOut, topAt, type Shell, type Wall } from "../src/scene/houseLayout.ts";
import { FLYERS, WALKERS } from "../src/explore/kinds.ts";
import { SHAPES } from "../src/scene/treeModels.ts";

/** A plain 14 x 9 m house, 5.5 m to the eaves with a gable at each end, on ground that falls 2.4 m toward +z. */
const wall = (x: number, z: number, dx: number, dz: number, length: number, peak = 0): Wall => ({ x, z, dx, dz, length, tops: peak ? [[0, 5.5], [length / 2, 5.5 + peak], [length, 5.5]] : [[0, 5.5], [length, 5.5]] });
const house = (): Shell => ({
  base: 0, area: 126,
  walls: [wall(0, 9, 1, 0, 14), wall(14, 9, 0, -1, 9, 3), wall(14, 0, -1, 0, 14), wall(0, 0, 0, 1, 9, 3)],
  eaves: [{ x: -0.5, z: 9.5, dx: 1, dz: 0, length: 15, y: 5.7 }],
  roof: [-0.5, 5.7, 9.5, 14.5, 5.7, 9.5, 14.5, 8.7, 4.5, -0.5, 5.7, 9.5, 14.5, 8.7, 4.5, -0.5, 8.7, 4.5, -0.5, 8.7, 4.5, 14.5, 8.7, 4.5, 14.5, 5.7, -0.5, -0.5, 8.7, 4.5, 14.5, 5.7, -0.5, -0.5, 5.7, -0.5],
});
const slope = (_: number, z: number) => 2.4 - 2.4 * Math.min(1, Math.max(0, z / 9));

test("a house gets a front door, windows and a deck over the drop, the same every time", () => {
  for (let seed = 0; seed < 40; seed++) {
    const h = layOut(house(), seed, slope, [7, -30]), names = h.parts.map((p) => p.part);
    assert.equal(names.filter((n) => n === "door-front").length, 1);
    assert.ok(names.filter((n) => n.startsWith("window")).length >= 5, `seed ${seed}`);
    assert.equal(names.filter((n) => n === "corner").length, 4);
    const deck = h.parts.filter((p) => p.part === "deck");
    assert.ok(deck.length >= 2 && deck.every((p) => p.z > 8.9), "the deck is on the downhill side");
    assert.deepEqual(layOut(house(), seed, slope, [7, -30]), h);
  }
});

test("windows and doors stay on their wall, under the eave, above the ground, and off each other", () => {
  const size: Record<string, number[]> = { "window-small": [0.9, 1.35], "window-pair": [1.8, 1.35], "window-wide": [2.4, 1.75], "window-tall": [0.95, 2.05], "door-glass": [2.4, 2.1] };
  for (let seed = 0; seed < 60; seed++) {
    const s = house(), h = layOut(s, seed, slope, [7, -30]);
    for (const w of s.walls) {
      const on = h.parts.filter((p) => size[p.part] && Math.abs((p.x - w.x) * -w.dz + (p.z - w.z) * w.dx) < 1e-6 && Math.abs(p.turn - Math.atan2(-w.dz, w.dx)) < 1e-6);
      const boxes = on.map((p) => { const u = (p.x - w.x) * w.dx + (p.z - w.z) * w.dz, [a, b] = size[p.part]; return { l: u - a / 2, r: u + a / 2, b: p.y, t: p.y + b, p }; });
      for (const q of boxes) {
        assert.ok(q.l > 0 && q.r < w.length && q.t < Math.min(topAt(w, q.l), topAt(w, q.r)), `seed ${seed}: ${q.p.part}`);
        assert.ok(q.b > slope(q.p.x, q.p.z) - 0.05);
        for (const o of boxes) if (o !== q) assert.ok(q.r <= o.l || o.r <= q.l || q.t <= o.b || o.t <= q.b, `seed ${seed}: ${q.p.part} overlaps ${o.p.part}`);
      }
    }
  }
});

test("walls join only when they run straight on", () => {
  assert.equal(joinWalls([wall(0, 0, 1, 0, 4), wall(4, 0, 1, 0, 5)]).length, 1);
  assert.equal(joinWalls([wall(0, 0, 1, 0, 4), wall(4, 0, 1, 0, 5)])[0].length, 9);
  assert.equal(joinWalls([wall(0, 0, 1, 0, 4), wall(4, 0, Math.cos(0.05), Math.sin(0.05), 5)]).length, 2);
});

const file = (f: string) => new URL(`../public/models/${f}`, import.meta.url);
/** Names and triangle counts of the shapes in a .glb. */
const shapes = (f: string) => {
  const b = readFileSync(file(f)), g = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as { nodes: { name: string; mesh: number }[]; meshes: { primitives: { indices: number }[] }[]; accessors: { count: number }[] };
  return new Map(g.nodes.map((n) => [n.name, g.accessors[g.meshes[n.mesh].primitives[0].indices].count / 3]));
};

test("every tree shape has a full and a lighter model, and nothing is heavier than the limits count on", () => {
  SHAPES.forEach((k, i) => {
    const s = shapes(`${k}.glb`), near = s.get(`${k}${i % 2}-near`)!, mid = s.get(`${k}${i % 2}-mid`)!;
    assert.ok(near > 1000 && near < 10000, `${k}: ${near}`);
    assert.ok(mid > 50 && mid < 900, `${k}: ${mid}`);
  });
  const b = shapes("brush.glb");
  for (const n of ["sage", "leafy", "grass"]) for (const k of [0, 1]) for (const l of ["near", "mid"]) assert.ok(b.get(`${n}${k}-${l}`)! < 400, `${n}${k}-${l}`);
});

test("the model files are small, and hold every part the houses use", () => {
  const all = readdirSync(file("")).reduce((s, f) => s + statSync(file(f)).size / 1024, 0);
  assert.ok(all < 9100, `${all} KB`);
  const names = shapes("house.glb");
  for (const p of new Set(layOut(house(), 3, slope, [7, -30]).parts.map((q) => q.part))) assert.ok(names.has(p), p);
});

test("the ground's shader still has the line the close-up surfaces hook onto", () => {
  const line = readFileSync(new URL("../src/scene/groundDetail.ts", import.meta.url), "utf8").match(/const HOOK = "(.+)";/)![1];
  assert.ok(readFileSync(new URL("../src/scene/terrain.ts", import.meta.url), "utf8").includes(line));
});

test("every animal the app draws is in a model file, and none is heavier than a phone can take", () => {
  const big = shapes("animals.glb"), small = shapes("wildlife.glb");
  for (const kind of WALKERS) for (const [name, most] of [[kind, 3400], [`${kind}-far`, 430]] as const) assert.ok((big.get(name) ?? small.get(name) ?? Infinity) <= most, name);
  for (const kind of FLYERS) assert.ok((small.get(kind) ?? Infinity) <= 800, kind);
  assert.ok(statSync(file("wildlife.glb")).size < 600e3);
});
