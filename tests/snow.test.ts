import { test } from "node:test";
import assert from "node:assert/strict";
import { runs } from "../src/scene/banks.ts";
import { CLEAR, Lanes, onRoad } from "../src/scene/snow.ts";

const road = (width: number, x = 0, paved = false) => ({ line: [[x, -100], [x, 100]] as [number, number][], width, paved });
/** What the picture says of a spot: metres to the middle of the nearest road, whether that's plowed to the asphalt, and half its width. Null out of reach. */
function read(lanes: Lanes, x: number, z: number) {
  const { x: mx, y: mz, z: half, w: range } = lanes.uniforms.uLanesAt.value, { data, width: px } = lanes.uniforms.uLanes.value!.image, at = (v: number) => Math.floor(((v / half + 1) / 2) * px), o = 4 * (at(z - mz) * px + at(x - mx));
  const d = data as Uint8Array;
  return d[o] ? { off: (1 - d[o] / 255) * range, clear: d[o + 3] > 0, half: (d[o + 2] / 255) * 16 } : null;
}

test("roads are plowed, paths and roads out of reach aren't", () => {
  const lanes = new Lanes(512), at = { x: 0, z: 0 };
  lanes.update(at, 3, [road(2), road(9, 4000)]);
  assert.equal(read(lanes, 0.5, 0.5), null);
  lanes.update(at, 3, [road(9)]); // not looked at again from the same spot
  assert.equal(read(lanes, 0.5, 0.5), null);
  lanes.again();
  lanes.update(at, 3, [road(9, 0, true)]);
  assert.equal(read(lanes, 0.5, 0.5)!.clear, false);
});

test("only the highways are plowed to the asphalt: narrower paved roads and wide dirt ones stay white", () => {
  const clear = (width: number, paved: boolean) => {
    const lanes = new Lanes(512);
    lanes.update({ x: 0, z: 0 }, 3, [road(width, 0, paved)]);
    return read(lanes, 0.5, 0.5)!.clear;
  };
  assert.deepEqual([clear(20, true), clear(20, false), clear(9, true)], [true, false, false]);
});

test("how far it is to a road's middle is right to a tenth of a tire's track, whichever way the road runs", () => {
  const lanes = new Lanes(512), slope = [0.6, 0.8], line = [-90, 30, 90].map((t) => [t * slope[0], t * slope[1]] as [number, number]);
  lanes.update({ x: 0, z: 0 }, 3, [{ line, width: 9, paved: false }]);
  for (const [i, j] of [[0, 0], [3, -2], [-4, 1], [10, 9], [-20, -31]]) {
    const x = i + 0.5, z = j + 0.5, true_ = Math.abs(x * slope[1] - z * slope[0]), got = read(lanes, x, z);
    if (true_ > 8.9) assert.equal(got, null);
    else assert.ok(Math.abs(got!.off - true_) < 0.025 && Math.abs(got!.half - 4.5) < 0.05, `${x} ${z}: ${got?.off} ${true_}`);
  }
});

test("where roads run close, each spot goes by the nearer one", () => {
  const lanes = new Lanes(512);
  lanes.update({ x: 0, z: 0 }, 3, [road(9, 0), road(5, 10)]);
  assert.deepEqual([read(lanes, 2.5, 0.5)!.half, read(lanes, 8.5, 0.5)!.half].map(Math.round), [5, 3]);
});

test("driving on, the roads are looked at again only now and then, and from high up they take in more", () => {
  const lanes = new Lanes(512), roads = [road(9)];
  let version = -1, drawn = 0;
  for (let z = 0; z <= 200; z += 1) {
    lanes.update({ x: 0, z }, 3, roads);
    const now = lanes.uniforms.uLanes.value!.version;
    if (now !== version) drawn++;
    version = now;
  }
  assert.ok(drawn >= 4 && drawn <= 5, `${drawn}`);
  const near = lanes.uniforms.uLanesAt.value.z;
  lanes.update({ x: 0, z: 0 }, 1500, roads);
  assert.ok(lanes.uniforms.uLanesAt.value.z > 4 * near);
});

test("a road's left stays its left where one piece of it ends and the next was drawn the other way", () => {
  const lanes = new Lanes(512), side = (x: number, z: number) => {
    const { image } = lanes.uniforms.uLanes.value!, at = (v: number) => Math.floor(v + 256), o = 4 * (at(z) * 512 + at(x));
    return Math.sign((image.data as Uint8Array)[o + 1] - 127.5);
  };
  lanes.update({ x: 0, z: 0 }, 3, [{ line: [[0, -80], [0, 0]], width: 9, paved: false }, { line: [[0, 80], [0, 0]], width: 9, paved: false }]);
  assert.equal(side(2.5, -40), side(2.5, 40));
  assert.equal(side(2.5, 40), -side(-2.5, 40));
});

test("a spot in a road is told from one beside it", () => {
  const lanes = new Lanes(512);
  lanes.update({ x: 0, z: 0 }, 3, [road(9)]);
  assert.deepEqual([lanes.on(4.1, 10.3, 0.3), lanes.on(4.4, 10.3, 0.3), lanes.on(-3, 7.7, 0.3), lanes.on(20, 0, 0.3)], [true, false, true, false]);
});

test("banks and poles stand at the same spots along a road wherever it's looked at from", () => {
  const line: [number, number][] = [[0, 0], [30, 5], [31, 90], [200, 100]], spots = (x: number, z: number) => [...runs(line, { x, z }, 40)].flat().map((p) => `${p.x.toFixed(3)} ${p.z.toFixed(3)}`);
  const one = spots(30, 40), two = new Set(spots(31, 52));
  assert.ok(one.length > 50 && one.filter((p) => two.has(p)).length > 40);
  // In and out of reach and back: two runs, so no bank is drawn straight across.
  assert.equal([...runs([[0, 0], [100, 0], [100, 10], [0, 10]], { x: 0, z: 5 }, 30)].length, 2);
});

test("wheels throw snow where it lies, and none on a highway plowed to the asphalt or on bare ground", () => {
  assert.deepEqual([onRoad(1, false, 4), onRoad(1, true, 9), onRoad(1, true, CLEAR), onRoad(0.2, false, 4)], [1, 1, 0, 0]);
});

test("headlight beams show in snow, rain and fog, in heavy snow most, and not in clear air", async () => {
  const { shows } = await import("../src/scene/beam.ts");
  assert.equal(shows(0, 0, 0), 0);
  assert.ok(shows(0, 2.4, 0) > shows(0, 0.3, 0) && shows(0, 2.4, 0) > shows(7, 0, 0) && shows(7, 0, 0) > 0.02 && shows(0, 0, 0.006) > 0.02 && shows(30, 9, 1) === 1);
});

test("many roads are worked out over several pictures, and the last whole picture stays until the next is", () => {
  const lanes = new Lanes(512), real = performance.now, slow = () => (clock += 5);
  let clock = 0;
  lanes.update({ x: 0, z: 0 }, 3, [road(9)]);
  performance.now = slow; // every look at the clock finds the time is up
  try {
    lanes.again();
    const many = Array.from({ length: 100 }, (_, k) => road(5, 10 + k / 10));
    lanes.update({ x: 0, z: 0 }, 3, many);
    assert.ok(lanes.behind && read(lanes, 0.5, 0.5), "still the old one");
    for (let k = 0; k < 10 && lanes.behind; k++) lanes.update({ x: 0, z: 0 }, 3, []);
  } finally {
    performance.now = real;
  }
  assert.ok(!lanes.behind && !read(lanes, 0.5, 0.5) && read(lanes, 10.5, 0.5));
});
