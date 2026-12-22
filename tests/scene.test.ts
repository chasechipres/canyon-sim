import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeNormals } from "../src/map/load.worker.ts";
import { longAxis } from "../src/scene/buildings.ts";

test("baked slopes point away from the climb", () => {
  // Ground rising 1 m per metre toward the east.
  const h = Float32Array.from({ length: 64 }, (_, i) => i % 8), n = bakeNormals(h, 8, 1), k = 2 * (3 * 8 + 3);
  assert.ok(Math.abs(n[k] / 127.5 - 1 + Math.SQRT1_2) < 0.01, `${n[k]}`);
  assert.ok(Math.abs(n[k + 1] / 127.5 - 1) < 0.01);
});

test("a roof ridge runs along the long side of a house, whatever way it faces", () => {
  const turn = 0.6, c = Math.cos(turn), s = Math.sin(turn);
  const ring = ([[-8, -4], [8, -4], [8, 4], [-8, 4]] as [number, number][]).map(([x, y]): [number, number] => [100 + x * c - y * s, 50 + x * s + y * c]);
  const a = longAxis(ring);
  assert.ok(Math.abs(a.half - 8) < 1e-6 && Math.abs(a.wide - 4) < 1e-6);
  assert.ok(Math.hypot(a.cx - 100, a.cy - 50) < 1e-6);
  assert.ok(Math.abs(Math.abs(a.ux * c + a.uy * s) - 1) < 1e-6);
});
