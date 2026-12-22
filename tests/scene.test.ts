import { test } from "node:test";
import assert from "node:assert/strict";
import { tileNormals } from "../src/map/tiles.ts";
import { faces, longAxis } from "../src/scene/buildings.ts";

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
