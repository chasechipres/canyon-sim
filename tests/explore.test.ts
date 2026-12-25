import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { Car, SHOULDER } from "../src/explore/car.ts";
import { antlers, groupsIn, readGround, type Ground } from "../src/explore/habitat.ts";
import { Herd } from "../src/explore/herd.ts";
import { Ways, type Spot } from "../src/explore/ways.ts";
import type { Meta, Road } from "../src/map/decode.ts";
import { decodeFire, unzip } from "../src/map/tiles.ts";
import type { SquareFile } from "../src/map/window.ts";

const flat = () => 0, same = (x: number, y: number): Spot => [x, -y];
const road = (kind: string, line: Spot[], width = 7, name = ""): Road => ({ id: 0, kind, name, width, line });
const drive = (car: Car, seconds: number, hands: { go?: number; back?: number; steer?: number }, each: () => void = () => {}) => {
  for (let t = 0; t < seconds; t += 1 / 30) {
    car.step(1 / 30, { go: 0, back: 0, steer: 0, ...hands });
    each();
  }
};

test("the car follows a bend by itself, stops, and backs up", () => {
  const ways = new Ways(), bend = Array.from({ length: 13 }, (_, k): Spot => [300 + 80 * Math.sin((k * Math.PI) / 12), 80 - 80 * Math.cos((k * Math.PI) / 12)]);
  ways.add("a", [road("residential", [[0, 0], [150, 0], ...bend, [0, 160]])], same);
  const car = new Car(ways, flat);
  car.place(ways.near(0, 0, 50)!, [1, 0]);
  drive(car, 38, { go: 1 }, () => assert.ok(car.on!.over < 0.5, `${car.on!.over} m past the edge`));
  assert.ok(car.heading[0] < -0.9 && car.speed > 10, "it never came round the bend");
  drive(car, 5, { back: 1 });
  assert.ok(car.speed < -1);
  drive(car, 5, {});
  assert.equal(car.speed, 0);
});

test("it turns off where it's steered, and starts a dead end facing out", () => {
  const ways = new Ways();
  ways.add("a", [road("residential", [[0, 0], [200, 0], [400, 0]]), road("track", [[200, 0], [200, 300]], 4), road("service", [[100, 0], [100, 80]], 5)], same);
  const car = new Car(ways, flat);
  car.place(ways.near(0, 0, 50)!, [-1, 0]);
  assert.ok(car.heading[0] > 0.99, "it faced the end of the road");
  while (car.x < 188) drive(car, 0.01, { go: car.speed < 8 ? 1 : 0 });
  while (car.heading[1] > -0.85) drive(car, 0.01, { go: 0.5, steer: 1 });
  drive(car, 6, { go: 1 });
  assert.equal(car.on!.way.kind, "track");
  assert.ok(car.heading[1] < -0.9);
});

test("where a road ends it turns round and drives back", () => {
  for (const width of [4, 7]) {
    const ways = new Ways();
    ways.add("a", [road("residential", [[0, 0], [200, 0]], width)], same);
    const car = new Car(ways, flat);
    car.place(ways.near(80, 0, 50)!, [1, 0]);
    drive(car, 30, { go: 1 });
    assert.ok(car.x < 180 && car.on!.over < 0.5 && car.speed > 4, `${width} m wide: at ${car.x.toFixed()}, ${car.on!.over.toFixed(1)} m past the edge, ${car.speed.toFixed(1)} m/s`);
  }
});

test("however it's steered, it stays out of yards, and driveways aren't roads", () => {
  const ways = new Ways();
  ways.add("a", [road("residential", [[0, 0], [2000, 0]]), road("service", [[300, 0], [300, 200]], 5)], same);
  assert.equal(ways.near(300, -150, 60), null);
  const car = new Car(ways, flat);
  for (const steer of [1, -1]) {
    car.place(ways.near(280, 0, 50)!, [1, 0]);
    drive(car, 12, { go: 1, steer }, () => assert.ok(Math.abs(car.z) <= 3.5 + SHOULDER + 1e-6));
  }
});

const DATA = "public/data/", have = existsSync(`${DATA}meta.json`);
const ground = async (meta: Meta, name: string) => {
  const [c, r] = name.split("-").map(Number), q = meta.square_m, left = meta.whole[0] + c * q, low = meta.whole[3] - (r + 1) * q;
  const f = decodeFire(await unzip(readFileSync(`${DATA}fire/${name}.bin`)), meta.elev.base_m, meta.elev.step_m), s = JSON.parse(readFileSync(`${DATA}squares/${name}.json`, "utf8")) as SquareFile;
  const local = (line: Spot[]) => line.map(([x, y]): Spot => [x - left, y - low]);
  const roads = s.roads.map((o) => ({ ...o, line: local(o.line) })), buildings = s.buildings.map((b) => ({ ring: local(b.ring) }));
  return { g: readGround(q, meta.grid.cell_m, f, f.elev, roads, buildings, [...s.streams.map((o) => local(o.line)), ...(s.water ?? []).map((o) => local(o.ring))]), roads, buildings };
};

test("on the real map: up Tollgate Canyon Road on one button", { skip: !have }, () => {
  const meta = JSON.parse(readFileSync(`${DATA}meta.json`, "utf8")) as Meta, half = meta.size_m / 2, ways = new Ways(), world = (e: number, n: number): Spot => [e - half, half - n];
  for (const f of readdirSync(`${DATA}squares`)) ways.add(f, (JSON.parse(readFileSync(`${DATA}squares/${f}`, "utf8")) as SquareFile).roads, world);
  const car = new Car(ways, flat);
  car.place(ways.near(...world(4690, 1621), 200)!, [-1, 0]);
  let off = 0;
  drive(car, 200, { go: 1 }, () => {
    assert.match(car.on!.way.name, /Toll ?gate Canyon Road/i);
    off = Math.max(off, car.on!.over);
  });
  assert.ok(car.gone > 3000 && off < 1.5, `${car.gone.toFixed()} m, ${off.toFixed(1)} m past the edge`);
});

test("on the real map: animals stand in likely places, clear of roads and homes, and as many as live here", { skip: !have }, async () => {
  const meta = JSON.parse(readFileSync(`${DATA}meta.json`, "utf8")) as Meta, count = { deer: 0, elk: 0, moose: 0 }, height = { july: 0, january: 0 }, elk = { july: 0, january: 0 };
  const names = readdirSync(`${DATA}squares`).map((f) => f.replace(".json", "")).filter((_, k) => k % 6 === 0);
  for (const name of names) {
    const { g, roads, buildings } = await ground(meta, name), july = groupsIn(g, name, 190), at = (o: { x: number; y: number }) => Math.floor(o.y / g.cell) * g.n + Math.floor(o.x / g.cell);
    assert.deepEqual(july, groupsIn(g, name, 190));
    for (const [season, list] of [["july", july], ["january", groupsIn(g, name, 15)]] as const) for (const o of list) {
      const i = at(o), north = g.n * g.cell - o.y;
      assert.equal(g.free[i], 1);
      assert.ok(![91, 98, 99].includes(g.grids.fuel[i]));
      for (const b of buildings) assert.ok(Math.hypot(b.ring[0][0] - o.x, b.ring[0][1] - north) > 50);
      for (const r of roads) for (const p of r.line) assert.ok(Math.hypot(p[0] - o.x, p[1] - north) > 15);
      if (o.kind === "elk") [height[season], elk[season]] = [height[season] + g.elev[i] * o.grown, elk[season] + o.grown];
      if (season === "july") count[o.kind] += o.grown;
    }
  }
  const each = (n: number) => n / names.length;
  assert.ok(each(count.deer) > 8 && each(count.deer) < 30 && each(count.elk) > 15 && each(count.elk) < 60 && each(count.moose) <= 2, JSON.stringify(count));
  assert.ok(height.january / elk.january < height.july / elk.july - 50, "elk don't come down in winter");
});

test("a herd grazes where it is, and moves off from a car without crossing its road", () => {
  const group = { kind: "elk" as const, x: 0, y: 0, grown: 10, males: 1, young: 3, seed: 5 }, free = (_: number, z: number) => z < -20; // the road is at z = 0
  const h = new Herd(group, 0, -45, free), wild = (t: Parameters<Herd["step"]>[1], s: number) => {
    for (let k = 0; k < s * 30; k++) {
      h.step(1 / 30, t);
      for (const a of h.animals) assert.ok(free(a.x, a.z) && Number.isFinite(a.yaw));
    }
  };
  wild(null, 120);
  assert.ok(h.animals.every((a) => Math.hypot(a.x, a.z + 45) < 60), "they wandered off");
  assert.ok(h.animals.some((a) => a.graze > 0.8), "nobody is eating");
  wild({ x: 0, z: 40, heard: 100, feared: 30 }, 3);
  assert.ok(h.animals.every((a) => a.graze < 0.3), "nobody looked up");
  wild({ x: 0, z: 0, heard: 100, feared: 60 }, 25);
  assert.ok(h.animals.every((a) => Math.hypot(a.x, a.z) > 60), "someone stayed by the car");
});

test("antlers come and go with the seasons", () => {
  const JAN20 = 19, MAY1 = 120, SEP1 = 243;
  assert.deepEqual((["deer", "elk", "moose"] as const).map((k) => antlers(k, SEP1)), [1, 1, 1]);
  assert.deepEqual((["deer", "elk", "moose"] as const).map((k) => antlers(k, JAN20)), [1, 1, 0]);
  assert.ok((["deer", "elk", "moose"] as const).every((k) => antlers(k, MAY1) < 0.3));
});
