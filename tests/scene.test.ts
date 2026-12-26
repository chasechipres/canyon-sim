import { test } from "node:test";
import assert from "node:assert/strict";
import { FROM, RELIEF, reaches, tileNormals, tileRelief } from "../src/map/tiles.ts";
import { faces, longAxis } from "../src/scene/buildings.ts";
import { Pace } from "../src/scene/pace.ts";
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

test("a picture that got softer sharpens again once drawing keeps up, and a slow computer is asked less and less", () => {
  const run = (cost: (sharp: number, t: number) => number, seconds: number) => {
    const pace = new Pace(), turns: [number, number][] = [];
    let sharp = 0;
    for (let t = 0; t < seconds; ) {
      const dt = cost(sharp, t), way = pace.turn(dt);
      t += dt;
      if (way < 0 || (way > 0 && sharp < 0)) turns.push([way, t]);
      sharp = Math.min(0, sharp + way);
    }
    return { sharp, turns };
  };
  const once = run((_, t) => (t < 3 ? 0.06 : 0.0167), 60);
  assert.ok(once.turns[0][0] < 0 && once.sharp === 0, JSON.stringify(once));
  assert.equal(run(() => 0.0333, 60).turns.length, 0, "30 a second is fine");
  // Too slow at full sharpness, fine a step below it.
  const { turns } = run((sharp) => (sharp < 0 ? 0.02 : 0.05), 600);
  assert.ok(turns.filter(([way]) => way > 0).length <= 6, JSON.stringify(turns));
});
