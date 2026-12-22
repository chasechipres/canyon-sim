import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { joinWalls, layOut, topAt, type Shell, type Wall } from "../src/models/layout.ts";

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

test("the model files are there, and small", () => {
  const kb = (f: string) => statSync(new URL(`../public/models/${f}`, import.meta.url)).size / 1024;
  const all = ["aspen.glb", "aspen.webp", "aspen-facing.webp", "conifer.glb", "conifer.webp", "conifer-facing.webp", "house.glb", "surfaces.webp"].reduce((s, f) => s + kb(f), 0);
  assert.ok(all < 4500, `${all} KB`);
  const b = readFileSync(new URL("../public/models/house.glb", import.meta.url)), names = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()).nodes.map((n: { name: string }) => n.name);
  for (const p of new Set(layOut(house(), 3, slope, [7, -30]).parts.map((q) => q.part))) assert.ok(names.includes(p), p);
});
