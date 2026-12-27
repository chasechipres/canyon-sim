import { test } from "node:test";
import assert from "node:assert/strict";
import { FROM, RELIEF, reaches, tileNormals, tileRelief } from "../src/map/tiles.ts";
import * as THREE from "three";
import { Brush } from "../src/scene/brush.ts";
import { thickness, Turf } from "../src/scene/turf.ts";
import { faces, longAxis } from "../src/scene/buildings.ts";
import { makeSeason } from "../src/scene/groundGlsl.ts";
import type { Terrain } from "../src/scene/terrain.ts";
import { treeShapes } from "../src/scene/treeModels.ts";

test("baked slopes point away from the climb", () => {
  // Ground rising 1 m per metre toward the east: 5 steps, so 8 numbers a row with the extra rim.
  const n = tileNormals({ px: 5, height: Float32Array.from({ length: 64 }, (_, i) => i % 8) }, 5), k = 2 * (3 * 6 + 3);
  assert.equal(n.length, 2 * 6 * 6);
  assert.ok(Math.abs(n[k] / 127.5 - 1 + Math.SQRT1_2) < 0.01, `${n[k]}`);
  assert.ok(Math.abs(n[k + 1] / 127.5 - 1) < 0.01);
});

test("a guessed roof is highest along the middle, and covers the whole outline", () => {
  const list = faces({ id: 1, kind: "yes", ring: [[0, 0], [16, 0], [16, 8], [0, 8]], area: 128, height: 5, floor: 2000, rgb: [90, 90, 90] });
  assert.equal(list.length, 2);
  const at = (y: number) => list.flatMap((f) => f.ring.map((p, i) => [p, f.h[i]] as const)).filter(([p]) => Math.abs(p[1] - y) < 0.01).map(([, h]) => h);
  assert.ok(at(4).every((h) => Math.abs(h - 5) < 1e-9) && at(0).every((h) => h < 4) && at(8).every((h) => h < 4));
});

test("a roof ridge runs along the long side of a house, whatever way it faces", () => {
  const turn = 0.6, c = Math.cos(turn), s = Math.sin(turn);
  const ring = ([[-8, -4], [8, -4], [8, 4], [-8, 4]] as [number, number][]).map(([x, y]): [number, number] => [100 + x * c - y * s, 50 + x * s + y * c]);
  const a = longAxis(ring);
  assert.ok(Math.abs(a.half - 8) < 1e-6 && Math.abs(a.wide - 4) < 1e-6);
  assert.ok(Math.hypot(a.cx - 100, a.cy - 50) < 1e-6);
  assert.ok(Math.abs(Math.abs(a.ux * c + a.uy * s) - 1) < 1e-6);
});

test("tree crowns stay inside their size, and the trunk doesn't poke out of the top", () => {
  for (const rich of [true, false]) treeShapes(rich).forEach((g, k) => {
    const p = g.getAttribute("position").array, tone = g.getAttribute("aTone").array;
    let leaf = 0, wood = 0, wide = 0;
    for (let i = 0; i < p.length / 3; i++) {
      if (tone[2 * i + 1]) leaf = Math.max(leaf, p[3 * i + 1]);
      else wood = Math.max(wood, p[3 * i + 1]);
      wide = Math.max(wide, Math.hypot(p[3 * i], p[3 * i + 2]));
    }
    assert.ok(wood < leaf - 0.05, `shape ${k}: trunk to ${wood}, leaves to ${leaf}`);
    assert.ok(leaf > 0.9 && leaf < 1.1 && wide > 0.8 && wide < 1.4, `shape ${k}: ${leaf} tall, ${wide} wide`);
  });
});

test("shading from afar tells ridges from hollows, and leaves even slopes alone", () => {
  const px = 256, w = px + 3, mid = (px + 2) / 2, middle = 4 * ((RELIEF >> 1) * RELIEF + (RELIEF >> 1));
  const at = (height: (c: number, r: number) => number) => {
    const out = tileRelief(px, tileNormals({ px, height: Float32Array.from({ length: w * w }, (_, k) => height(k % w, (k / w) | 0)) }, px));
    return [...out.slice(middle, middle + 4)];
  };
  assert.deepEqual(at((c, r) => 0.4 * c - 0.2 * r), [128, 128, 128, 128]);
  assert.ok(at((c) => -0.5 * Math.abs(c - mid)).every((v) => v > 160));
  assert.ok(at((c, r) => 0.3 * Math.hypot(c - mid, r - mid)).every((v) => v < 100));
  // A bowl bends the same everywhere: by how much the slope turns in a corner's width, times twice how wide the look is.
  const bowl = at((c, r) => 0.0025 * ((c - mid) ** 2 + (r - mid) ** 2)), wide = 0.011 * FROM * px;
  assert.ok(Math.abs(bowl[0] - 128 + 127.5 * 2 * wide * 0.01) < 1.5, String(bowl));
  assert.ok(Math.abs(bowl[1] - 128 + 127.5 * 4 * wide * 0.01) < 2, String(bowl));
});

test("only what stands near a finer piece of ground is laid out again", () => {
  const q = { left: 100, top: -50, side: 200 };
  assert.ok(reaches(q, 200, 0, 1), "inside it");
  assert.ok(reaches(q, 70, 0, 40) && !reaches(q, 50, 0, 40), "west of it");
  assert.ok(!reaches(q, 330, 180, 40), "off its corner, where each way alone is near enough");
});

test("plants stay where they are as you move on, and only new ground is planted", () => {
  const pen = new Proxy({}, { get: () => () => {}, set: () => true });
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => pen }) } });
  let asked = 0, high = 0, photo = true;
  const land = {
    edge: { west: -1000, north: -1000, east: 1000, south: 1000 }, uniforms: { uSnow: { value: 0 } }, covers: () => true, heightAt: () => high,
    photoAt: (x: number, z: number, rgb: number[], soft: number[]) => {
      asked++;
      const v = 60 + 40 * Math.sin(x) * Math.sin(z);
      Object.assign(rgb, [v, v + 25, v - 10]);
      Object.assign(soft, [70, 90, 50]);
      return photo;
    },
  } as unknown as Terrain;
  const make = () => new Brush(land, makeSeason(), false), settle = (b: Brush, x: number, z: number) => { do b.update(new THREE.Vector3(x, high + 2, z)); while (b.behind); };
  const plants = (b: Brush) => b.group.children.flatMap((o) => { const m = o as THREE.InstancedMesh; return Array.from({ length: m.count }, (_, k) => [...m.instanceMatrix.array.subarray(16 * k, 16 * k + 16)].join()); }).sort();
  const walked = make(), fresh = make();
  settle(walked, 0, 0);
  const all = asked;
  asked = 0;
  settle(walked, 15, 0);
  assert.ok(plants(walked).length > 1000 && asked < all * 0.3, `${asked} spots looked at again, of ${all}`);
  settle(fresh, 15, 0);
  assert.deepEqual(plants(walked), plants(fresh), "the same plants as someone sees who starts here");
  high = 5; // finer ground
  walked.again({ left: 0, top: 0, side: 50 });
  settle(walked, 15, 0);
  const ys = new Set(plants(walked).map((m) => Number(m.split(",")[13]).toFixed(2)));
  assert.deepEqual([...ys].sort(), ["-0.05", "4.95"], "only the plants on the finer ground moved");
  photo = false;
  const early = make();
  settle(early, 0, 0);
  assert.equal(plants(early).length, 0);
  photo = true;
  early.again({ left: -500, top: -500, side: 1000 }, false);
  settle(early, 0, 0);
  assert.ok(plants(early).length > 1000, "planted once the photo is here");
});

test("grass stands where the photo shows it, and not on roads, homes, water or rock", () => {
  assert.ok(thickness([125, 113, 88], [125, 113, 88]) > 0.8, "dry grass, the photo's usual colour here");
  assert.ok(thickness([90, 100, 65], [100, 105, 72]) > 0.8, "green");
  assert.equal(thickness([150, 148, 145], [130, 120, 100]), 0, "asphalt");
  assert.ok(thickness([215, 190, 160], [205, 185, 155]) < 0.15, "pale dirt");
  assert.ok(thickness([170, 130, 100], [165, 128, 98]) < 0.4, "red soil");
  let photo = true;
  const land = {
    uniforms: { uSnow: { value: 0 }, uLaden: { value: 0 }, uWet: { value: 0 } }, covers: () => true, heightAt: (x: number) => 0.1 * x, drawnAt: (x: number) => 0.1 * x,
    photoAt: (_x: number, _z: number, rgb: number[], soft: number[]) => { Object.assign(rgb, [125, 113, 88]); Object.assign(soft, [125, 113, 88]); return photo; },
  } as unknown as Terrain;
  const home: [number, number][] = [[10, 10], [18, 10], [18, 18], [10, 18]], turf = new Turf(land, makeSeason(), () => [{ line: [[-100, 0], [100, 0]], width: 6, paved: true }], () => [home], () => 0, true);
  const { ground, look } = turf as unknown as Record<"ground" | "look", { image: { data: Float32Array | Uint8Array; width: number } }>;
  const spot = (x: number, z: number) => { const n = look.image.width, wrap = (v: number) => ((Math.floor(v / 0.5) % n) + n) % n, o = 4 * (wrap(z) * n + wrap(x)); return { thick: look.image.data[o + 3], high: ground.image.data[o] }; };
  const camera = new THREE.PerspectiveCamera(50, 1, 1, 100), stand = (x: number, z: number) => { camera.position.set(x, 0.1 * x + 2, z); do turf.update(camera, 2); while (turf.behind); };
  const blades = () => turf.group.children.reduce((n, o) => n + ((o as THREE.Mesh).geometry as THREE.InstancedBufferGeometry).instanceCount, 0);
  stand(5, 5);
  assert.ok(spot(5, 8).thick > 100 && Math.abs(spot(5, 8).high - 0.525) < 0.01, JSON.stringify(spot(5, 8)));
  for (const [x, z] of [[5, 0], [5, 2.8], [-20, -2.8], [14, 14], [10.6, 17.2]]) assert.equal(spot(x, z).thick, 0, `${x} ${z}`);
  assert.ok(blades() > 0);
  // The pictures wrap round: far along, every spot in reach is the new ground's.
  stand(1005, 5);
  for (let x = 976; x < 1034; x += 3.1) assert.ok(Math.abs(spot(x, 8).high - 0.1 * x) < 0.06, `at ${x}`);
  turf.update(camera, 200);
  assert.equal(blades(), 0, "none from high up");
  photo = false;
  stand(2005, 5);
  assert.equal(spot(2005, 8).thick, 0, "none until the photo is here");
  photo = true;
  turf.again({ left: 1900, top: -100, side: 300 });
  stand(2005, 5);
  assert.ok(spot(2005, 8).thick > 100);
});
