// The replay in the app: the same fire the scoring script runs, laid on the app's own map.
import { test } from "node:test";
import assert from "node:assert/strict";
import { burnedOn, edges, plantsBefore, shareAt, windsOn } from "../src/map/pastFire.ts";
import { readMap } from "../src/map/readFiles.ts";
import { cellAt } from "../src/map/scenario.ts";
import { inWindow, windowAt } from "../src/map/window.ts";
import { PAST_FIRES, replaysOn } from "../src/app/replay.ts";
import { fuelModel } from "../src/sim/fuelModels.ts";
import { forceOnRecord } from "../src/sim/response.ts";
import { Rig } from "../src/sim/rig.ts";
import { match } from "../src/sim/score.ts";
import { settle } from "../src/sim/settings.ts";
import { windsOver } from "../src/sim/windField.ts";
import { weatherAt } from "../src/weather/feeds.ts";
import { readPast } from "../scripts/replay.ts";

const { meta } = readMap(), pick = PAST_FIRES[0], past = readPast(pick.id), window = windowAt(meta, past.starts[0].x, past.starts[0].y), map = readMap(window);
const rig = new Rig(map, { fire: past, window }), { info, roads } = rig.base, real = burnedOn(past, window, info);
const starts = past.starts.map((s) => cellAt(info, s.x - window.x, s.y - window.y));

test("the fire lies inside one window of the map, whole, and starts at its edge", () => {
  assert.deepEqual(replaysOn(meta), [pick]);
  assert.deepEqual(replaysOn({ ...meta, whole: [0, 0, 12000, 12000] }), []);
  assert.deepEqual(pick.where.map(Math.round), [past.starts[0].x, past.starts[0].y].map(Math.round));
  const count = (a: ArrayLike<number>) => Array.from(a).reduce((s, v) => s + (v ? 1 : 0), 0);
  assert.equal(count(real), count(past.layer.burned));
  for (const [c, r] of starts) {
    let near = 0;
    for (let y = r - 10; y <= r + 10; y++) for (let x = c - 10; x <= c + 10; x++) near += real[y * info.n + x];
    assert.ok(near > 0, "a start is more than 100 m from the burn");
  }
});

test("the drawn edge closes around the real burn", () => {
  const rings = edges(past);
  // Shoelace: the burn is walked one way and holes the other, so they add up to the burned ground.
  const area = Math.abs(rings.reduce((a, ring) => a + ring.reduce((s, [x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]; return s + (x * v - u * y) / 2; }, 0), 0)) / 4046.86;
  assert.ok(area > 520 && area < 560, `${area.toFixed(0)} acres`);
  for (const [x, y] of rings.flat()) assert.ok(inWindow(meta, window, x, y));
});

test("the plants are from before the fire, and nothing that can't burn now is made to", () => {
  const before = plantsBefore(past, window, info, map.grids, roads);
  let changed = 0;
  for (let i = 0; i < before.fuel.length; i++) {
    assert.equal(fuelModel(before.fuel[i]).burnable, fuelModel(map.grids.fuel[i]).burnable);
    if (real[i] && before.fuel[i] !== map.grids.fuel[i]) changed++;
  }
  assert.ok(changed > 1000);
});

test("the heat seen from space only grows", () => {
  let last = 0;
  for (let t = 0; t < 13 * 3600; t += 600) {
    const s = shareAt(past, t);
    assert.ok(s >= last && s <= 1);
    last = s;
  }
  assert.equal(last, 1);
});

test("replayed as the app does it, the fire is about as big and in about the place the scores say", () => {
  const start = past.start - pick.early * 60e3, winds = windsOn(past, window, info), all = settle(), force = forceOnRecord(past.reports, past.crewMinutes ?? all.firstCrews, all.allCrews)!;
  const fire = rig.fire({ seed: 1, start, weather: (t) => weatherAt(past.hours, new Date(start + t * 1000)), before: past.hours.filter((h) => h.time.getTime() < start), winds: windsOver(winds.times, winds.fields, start), force: (t) => force(t - pick.early * 60) });
  for (const [c, r] of starts) assert.ok(fire.ignite(c, r) >= 0, "nothing burns at a start");
  fire.advance(pick.early * 60);
  assert.ok(fire.stats().burnedHa * 2.47 >= 0.1, "smaller than it was when it was reported");
  fire.advance(6.8 * 3600);
  const acres = fire.stats().burnedHa * 2.47105, m = match(fire.state, real);
  assert.ok(acres > 300 && acres < 1500, `${acres.toFixed(0)} acres`);
  assert.ok(m.overlap > 0.35, `overlap ${m.overlap.toFixed(2)}`);
  console.log(`# ${acres.toFixed(0)} acres 6.8 h in, overlap ${m.overlap.toFixed(2)}`);
});
