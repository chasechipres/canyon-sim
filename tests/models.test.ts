import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { joinWalls, layOut, topAt, type Shell, type Wall } from "../src/scene/houseLayout.ts";
import { BufferGeometry, Float32BufferAttribute } from "three";
import { carShapes } from "../src/explore/carShape.ts";
import { FLYERS, WALKERS } from "../src/explore/kinds.ts";
import { mirrored } from "../src/explore/shapes.ts";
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
  const phone = readdirSync(file("phone")), all = readdirSync(file(""), { recursive: true, encoding: "utf8" }).filter((f) => !f.startsWith("phone")).reduce((s, f) => s + statSync(file(f)).size / 1024, 0);
  assert.ok(all < 10500, `${all} KB`);
  // Phones get the plants' pictures at half the size (models/lighter.py).
  assert.deepEqual(phone.sort(), ["aspen", "brush", "conifer", "maple", "oak"].flatMap((k) => [`${k}-facing.webp`, `${k}.webp`]));
  for (const f of phone) assert.ok(statSync(file(`phone/${f}`)).size < 0.7 * statSync(file(f)).size, f);
  const names = shapes("house.glb");
  for (const p of new Set(layOut(house(), 3, slope, [7, -30]).parts.map((q) => q.part))) assert.ok(names.has(p), p);
});

test("the ground's shader still has the line the close-up surfaces hook onto", () => {
  const line = readFileSync(new URL("../src/scene/groundDetail.ts", import.meta.url), "utf8").match(/const HOOK = "(.+)";/)![1];
  assert.ok(readFileSync(new URL("../src/scene/terrain.ts", import.meta.url), "utf8").includes(line));
});

test("every animal the app draws has its own small files, and none is heavier than a phone can take", () => {
  for (const kind of [...WALKERS, ...FLYERS]) {
    const s = shapes(`animals/${kind}.glb`), fly = (FLYERS as readonly string[]).includes(kind);
    // One side: the app mirrors it.
    assert.ok(2 * (s.get(kind) ?? Infinity) <= 6500, kind);
    assert.ok(2 * (s.get(`${kind}-far`) ?? Infinity) <= 750, `${kind}-far`);
    if (!fly) assert.equal(s.has(`${kind}-antlers`), ["deer", "elk", "moose"].includes(kind), `${kind}'s antlers`);
    const kb = [".glb", ".webp", "-facing.webp"].reduce((n, f) => n + statSync(file(`animals/${kind}${f}`)).size / 1024, 0);
    assert.ok(kb < 220, `${kind}: ${kb} KB`);
  }
});

test("both sides of an animal come from one, with its right legs numbered after its left", () => {
  const half = new BufferGeometry();
  half.setAttribute("position", new Float32BufferAttribute([0, 0, 1, 1, 0, 1, 0, 1, 1], 3));
  half.setAttribute("normal", new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  half.setAttribute("uv", new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  half.setAttribute("_rig", new Float32BufferAttribute([3, 255, 0, 0, 3, 128, 0, 0, 0, 0, 0, 0], 4));
  half.setIndex([0, 1, 2]);
  const g = mirrored(half), at = g.getAttribute("position"), rig = g.getAttribute("aRig");
  assert.equal(at.count, 6);
  assert.deepEqual([at.getZ(0), at.getZ(3)], [1, -1]);
  assert.deepEqual([0, 2, 3, 5].map((i) => rig.getX(i)), [3, 0, 4, 0]);
  assert.deepEqual([...g.index!.array], [0, 1, 2, 3, 5, 4]);
  assert.ok(g.getAttribute("normal").getZ(3) < -0.99);
});

test("the car has two sides, stands on the ground on its wheels, and stays small enough", async () => {
  const file = readFileSync("public/models/car.glb"), { body, glass, wheel } = await carShapes(new Uint8Array(file).buffer), size = (g: BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!; };
  const b = size(body), w = size(wheel), p = body.getAttribute("position");
  assert.ok(Math.abs(b.min.z + b.max.z) < 0.01 && b.max.z > 0.9 && b.max.z < 1.2 && b.max.x - b.min.x > 4 && b.max.x - b.min.x < 4.7 && b.min.y > 0.15, JSON.stringify(b));
  assert.ok(Math.abs(w.max.y - 0.42) < 0.01 && Math.abs(w.min.y + 0.42) < 0.01, "carLook.ts turns a wheel of 0.42 m");
  for (const g of [body, glass, wheel]) for (const v of g.getAttribute("color").array) assert.ok(v > 0 && v < 1);
  // Both halves face outward: what's far to a side looks that way more often than not.
  let out = 0;
  for (let k = 0; k < p.count; k++) if (Math.abs(p.getZ(k)) > 0.9) out += Math.sign(p.getZ(k) * body.getAttribute("normal").getZ(k));
  assert.ok(out > 0);
  assert.ok(file.length < 400e3 && (body.index!.count + glass.index!.count + 5 * wheel.index!.count) / 3 < 50e3);
});
