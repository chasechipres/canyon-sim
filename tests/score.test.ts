import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { match, plainGuess, run } from "../src/sim/score.ts";
import { fuelModel } from "../src/sim/fuelModels.ts";
import { readReplay } from "../scripts/replay.ts";

const n = 40;
const box = (c0: number, r0: number, w: number, h: number) =>
  Uint8Array.from({ length: n * n }, (_, i) => (i % n >= c0 && i % n < c0 + w && i / n >= r0 && i / n < r0 + h ? 1 : 0));

test("a perfect copy scores 1, no overlap scores 0, half in common scores a half", () => {
  const a = box(5, 5, 10, 10);
  assert.deepEqual(match(a, a), { overlap: 1, size: 1, hit: 1, right: 1 });
  assert.equal(match(a, box(20, 20, 10, 10)).overlap, 0);
  assert.equal(match(a, box(10, 5, 10, 10)).overlap, 0.5);
  const big = match(box(5, 5, 20, 10), a);
  assert.deepEqual([big.size, big.hit, big.right], [2, 1, 0.5]);
});

test("reach and bearing point the way the fire went", () => {
  const east = run(box(10, 20, 20, 1), n, [{ col: 10, row: 20 }]);
  assert.ok(Math.abs(east.bearing - 90) < 1 && east.reach >= 17);
  assert.ok(run(box(20, 5, 1, 10), n, [{ col: 20, row: 14 }]).bearing < 1);
});

test("the plain guess is a patch around the start that skips what can't burn", () => {
  const ground = new Uint8Array(n * n).fill(1).fill(0, 0, 20 * n);
  const g = plainGuess(ground, n, [{ col: 20, row: 20 }], 50);
  assert.equal(g.reduce((a, v) => a + v, 0), 50);
  assert.equal(g.subarray(0, 20 * n).reduce((a, v) => a + v, 0), 0);
});

const root = new URL("../replays/", import.meta.url);
for (const id of readdirSync(root).filter((d) => existsSync(new URL(`${d}/fire.json`, root)))) {
  test(`${id}: the files fit together`, () => {
    const { fire, layer, hours } = readReplay(id);
    const m = fire.grid.px, start = Math.min(...fire.ignitions.map((s) => Date.parse(s.t)));
    for (const s of fire.ignitions) {
      let burnable = 0, near = 0;
      for (let r = s.row - 10; r <= s.row + 10; r++) for (let c = s.col - 10; c <= s.col + 10; c++) {
        if (Math.hypot(r - s.row, c - s.col) <= 3) burnable += fuelModel(layer.fuel[r * m + c]).burnable ? 1 : 0;
        near += layer.burned[r * m + c];
      }
      assert.ok(burnable, "nothing burns within 30 m of a start");
      assert.ok(near, "a start is more than 100 m from the burn");
    }
    const share = fire.growth.map((p) => p.share);
    assert.ok(share[0] === 0 && share.at(-1)! >= 0.99 && share.every((v, i) => !i || v >= share[i - 1]));
    assert.ok(hours[0].time.getTime() < start - 20 * 86400e3 && hours.at(-1)!.time.getTime() > start + 12 * 3600e3);
    for (const { w } of hours) assert.ok(w.windSpeed < 50 && w.tempC > -50 && w.tempC < 50 && w.rh >= 0 && w.rh <= 101, JSON.stringify(w));
  });
}
