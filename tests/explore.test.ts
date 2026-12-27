import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { Car, SHOULDER } from "../src/explore/car.ts";
import { antlers, flyersIn, groupsIn, readGround, type Ground, type Moment } from "../src/explore/habitat.ts";
import { absent, about, EVERYONE, FEW, flies, known, recorded, WALKERS, type Anyone, type Kind } from "../src/explore/kinds.ts";
import { past } from "../src/map/around.ts";
import { nextKind } from "../src/explore/next.ts";
import { Rough } from "../src/explore/rough.ts";
import { clearTo, inSight, Lookout, pastLeaves } from "../src/explore/sight.ts";
import { Soarer } from "../src/explore/soar.ts";
import { Herd } from "../src/explore/herd.ts";
import { Ways, type Spot } from "../src/explore/ways.ts";
import { PLACES } from "../src/app/pins.ts";
import type { Building, Meta, Road } from "../src/map/decode.ts";
import { decodePlants, unzip } from "../src/map/tiles.ts";
import type { SquareFile } from "../src/map/window.ts";

const flat = () => 0, same = (x: number, y: number): Spot => [x, -y];
const road = (kind: string, line: Spot[], width = 7, name = ""): Road => ({ id: 0, kind, name, width, line });
const drive = (car: Car, seconds: number, hands: { go?: number; back?: number; steer?: number }, each: () => void = () => {}) => {
  for (let t = 0; t < seconds; t += 1 / 30) {
    car.step(1 / 30, { go: 0, back: 0, steer: 0, ...hands });
    each();
  }
};

test("driving for someone, the car follows a bend by itself, stops, and backs up", () => {
  const ways = new Ways(), bend = Array.from({ length: 13 }, (_, k): Spot => [300 + 80 * Math.sin((k * Math.PI) / 12), 80 - 80 * Math.cos((k * Math.PI) / 12)]);
  ways.add("a", [road("residential", [[0, 0], [150, 0], ...bend, [0, 160]])], same);
  const car = new Car(ways, flat);
  car.follows = true;
  car.place(ways.near(0, 0, 50)!, [1, 0]);
  drive(car, 38, { go: 1 }, () => assert.ok(car.on!.over < 0.5, `${car.on!.over} m past the edge`));
  assert.ok(car.heading[0] < -0.9 && car.speed > 10, "it never came round the bend");
  drive(car, 5, { back: 1 });
  assert.ok(car.speed < -1);
  drive(car, 5, {});
  assert.equal(car.speed, 0);
});

test("with someone at the wheel it goes only where it's steered, and slows down off the road", () => {
  const ways = new Ways();
  ways.add("a", [road("residential", [[0, 0], [200, 0], [400, 150]])], same);
  const car = new Car(ways, flat);
  car.place(ways.near(0, 0, 50)!, [1, 0]);
  let least = Infinity;
  drive(car, 40, { go: 1 }, () => {
    assert.equal(car.yaw, 0);
    if (car.on && car.on.over > 0.6 && car.on.over < 1) least = Math.min(least, car.speed);
  });
  assert.ok(least > 8, `a wheel on the verge took it down to ${least} m/s`);
  assert.ok(car.x > 300 && !car.on && car.speed < 12.5, `at ${car.x}, ${car.speed} m/s`);
});

test("it turns off where it's steered, and starts a dead end facing out", () => {
  const ways = new Ways();
  ways.add("a", [road("residential", [[0, 0], [200, 0], [400, 0]]), road("track", [[200, 0], [200, 300]], 4), road("service", [[100, 0], [100, 80]], 5)], same);
  const car = new Car(ways, flat);
  car.place(ways.near(0, 0, 50)!, [-1, 0]);
  assert.ok(car.heading[0] > 0.99, "it faced the end of the road");
  while (car.x < 188) drive(car, 0.01, { go: car.speed < 8 ? 1 : 0 });
  while (car.heading[1] > -0.96) drive(car, 0.01, { go: 0.5, steer: 1 });
  drive(car, 6, { go: 1 });
  assert.equal(car.on!.way.kind, "track");
  assert.ok(car.heading[1] < -0.9);
});

test("on a trip it takes the turnings of the shortest way, and never a highway", () => {
  const ways = new Ways();
  // A grid of four blocks, with a highway straight to the goal.
  ways.add("a", [road("residential", [[0, 0], [200, 0], [400, 0], [600, 0]]), road("residential", [[200, 0], [200, 200], [200, 400]]), road("residential", [[200, 200], [400, 200], [600, 200]]), road("motorway", [[0, 0], [600, 200]])], same);
  const car = new Car(ways, () => 0), goal = ways.near(560, -200, 20)!;
  car.follows = true;
  car.place(ways.near(20, 0, 50, [1, 0], (w) => w.kind !== "motorway")!, [1, 0]);
  const found = ways.trip(car.on!, car.heading, [ways.near(200, -390, 20)!, goal]);
  assert.equal(found?.to, 0); // the nearer of the two by road
  car.trip = ways.trip(car.on!, car.heading, [goal])!.trip;
  for (let k = 0; k < 60 * 90 && car.on!.bit !== goal.bit; k++) car.step(1 / 60, { go: car.speed < 12 ? 0.6 : 0, back: 0, steer: 0 });
  assert.equal(car.on!.bit, goal.bit);
  assert.equal(ways.trip(car.on!, car.heading, []), null);
});

test("driving for someone, it turns round where a road ends and drives back", () => {
  for (const width of [4, 7]) {
    const ways = new Ways();
    ways.add("a", [road("residential", [[0, 0], [200, 0]], width)], same);
    const car = new Car(ways, flat);
    car.follows = true;
    car.place(ways.near(80, 0, 50)!, [1, 0]);
    drive(car, 24, { go: 1 });
    assert.ok(car.x < 180 && car.on!.over < 0.5 && car.speed > 4, `${width} m wide: at ${car.x.toFixed()}, ${car.on!.over.toFixed(1)} m past the edge, ${car.speed.toFixed(1)} m/s`);
  }
});

test("driving for someone it stays by the road, and driveways aren't roads", () => {
  const ways = new Ways();
  ways.add("a", [road("residential", [[0, 0], [2000, 0]]), road("service", [[300, 0], [300, 200]], 5)], same);
  assert.equal(ways.near(300, -150, 60), null);
  const car = new Car(ways, flat);
  car.follows = true;
  for (const steer of [1, -1]) {
    car.place(ways.near(280, 0, 50)!, [1, 0]);
    drive(car, 12, { go: 1, steer }, () => assert.ok(Math.abs(car.z) <= 3.5 + SHOULDER + 1e-6));
  }
});

test("off the road it keeps out of yards, ponds and trunks, wades slowly, and can always back out", () => {
  const ways = new Ways(), rough = new Rough(ways), square = (x: number, z: number, r: number): [number, number][] => [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];
  ways.add("a", [road("residential", [[0, 0], [100, 0]])], same);
  const building = (ring: [number, number][]) => ({ ring }) as Building;
  rough.add({ buildings: [building(square(60, 40, 5)), building(square(60, 10, 4))], water: [{ id: "", name: "", ring: square(0, 100, 10), level: 0 }], streams: [{ id: 1, kind: "stream", name: "", line: [[-100, 200], [100, 200]] }] }, (x, z) => [x, z]);
  rough.add({ buildings: [{ kind: "mast", ring: square(300, 0, 4) }], water: [], streams: [] }, (x, z) => [x, z]);
  assert.ok(rough.hit(300, 0, 1) && !rough.hit(306, 0, 1), "a radio tower is solid, and no one's yard");
  rough.trees = [{ x: 200, z: 0, r: 3, tall: 16, foot: 0, kind: 1 }];
  const car = new Car(ways, flat);
  car.hit = (x, z, wide) => rough.hit(x, z, wide);
  car.wet = (x, z) => rough.wet(x, z);
  const run = (x: number, z: number, yaw: number, seconds: number, each = () => {}) => {
    Object.assign(car, { x, z, yaw, speed: 0, wheel: 0 });
    drive(car, seconds, { go: 1 }, each);
    const at = [car.x, car.z];
    drive(car, 8, { back: 1 });
    assert.ok(Math.hypot(car.x - at[0], car.z - at[1]) > 6, `stuck at ${at}`);
    return at;
  };
  // Heading for a house: 8 m off its wall, less the car's own half width and length.
  assert.ok(Math.abs(run(60, 90, Math.PI / 2, 10)[1] - (45 + 8 + 0.95 + 0.55 * 2.63)) < 0.3);
  assert.ok(run(0, 140, Math.PI / 2, 10)[1] > 110);
  assert.ok(run(170, 0, 0, 10)[0] < 200);
  // Past a trunk it only brushes, it goes on.
  assert.ok(run(170, 0.9, 0, 12)[0] > 210);
  let least = Infinity;
  run(0, 240, Math.PI / 2, 9, () => rough.wet(car.x, car.z) && (least = Math.min(least, car.speed)));
  assert.ok(least < 9 && car.z < 200, `${least} m/s in the stream`);
  // By a road that passes a house closely it isn't pushed off the road.
  car.place(ways.near(20, 0, 50)!, [1, 0]);
  drive(car, 4, { go: 1 }, () => assert.ok(Math.abs(car.z - 1.75) < 0.01));
});

test("toward the end of the country it loses its go, and every other way it has it all", () => {
  const ways = new Ways(), car = new Car(ways, flat);
  car.end = (x) => ({ x: -1, z: 0, far: 500 - x });
  let hardest = 0;
  drive(car, 90, { go: 1 }, () => (hardest = Math.max(hardest, -car.push)));
  assert.ok(car.x > 480 && car.x < 501 && hardest < 3, `${car.x} at ${car.speed} m/s, ${hardest} m/s²`);
  drive(car, 8, { back: 1 });
  assert.ok(car.x < 480);
  car.yaw = Math.PI;
  drive(car, 6, { go: 1 });
  assert.ok(car.speed > 9);
  // Driving for someone, it turns round there.
  ways.add("a", [road("residential", [[0, 0], [900, 0]])], same);
  car.place(ways.near(300, 0, 50)!, [1, 0]);
  car.follows = true;
  let furthest = 0;
  drive(car, 28, { go: 1 }, () => (furthest = Math.max(furthest, car.x)));
  assert.ok(furthest < 500 && car.x < 380 && Math.cos(car.yaw) < -0.9, `out to ${furthest}, now at ${car.x}`);
});

test("every pin is inside what the car can reach", () => {
  for (const { name, at } of PLACES) assert.ok(past(...at).by < -120, name);
});

test("a hill too steep to climb stops it, and it backs off again", () => {
  const ways = new Ways(), car = new Car(ways, (x) => Math.max(0, x) * 1.2);
  Object.assign(car, { x: -30, z: 0, yaw: 0 });
  drive(car, 20, { go: 1 });
  assert.ok(car.x < 25 && Math.abs(car.speed) < 1, `${car.x} m up at ${car.speed} m/s`);
  drive(car, 6, { back: 1 });
  assert.ok(car.x < 0);
});

const DATA = "public/data/", have = existsSync(`${DATA}meta.json`);
const ground = async (meta: Meta, name: string) => {
  const [c, r] = name.split("-").map(Number), q = meta.square_m, left = meta.whole[0] + c * q, low = meta.whole[3] - (r + 1) * q;
  const f = decodePlants(await unzip(readFileSync(`${DATA}plants/${name}.bin`)), meta.elev.base_m, meta.elev.step_m), s = JSON.parse(readFileSync(`${DATA}squares/${name}.json`, "utf8")) as SquareFile;
  const local = (line: Spot[]) => line.map(([x, y]): Spot => [x - left, y - low]);
  const roads = s.roads.map((o) => ({ ...o, line: local(o.line) })), buildings = s.buildings.map((b) => ({ ring: local(b.ring) }));
  return { g: readGround(q, meta.grid.cell_m, f, f.elev, roads, buildings, [...s.streams.map((o) => local(o.line)), ...(s.water ?? []).map((o) => local(o.ring))]), roads, buildings };
};

test("on the real map: up Tollgate Canyon Road on one button", { skip: !have }, () => {
  const meta = JSON.parse(readFileSync(`${DATA}meta.json`, "utf8")) as Meta, half = meta.size_m / 2, ways = new Ways(), world = (e: number, n: number): Spot => [e - half, half - n];
  for (const f of readdirSync(`${DATA}squares`)) ways.add(f, (JSON.parse(readFileSync(`${DATA}squares/${f}`, "utf8")) as SquareFile).roads, world);
  const car = new Car(ways, flat);
  car.follows = true;
  car.place(ways.near(...world(4690, 1621), 200)!, [-1, 0]);
  let off = 0;
  drive(car, 200, { go: 1 }, () => {
    assert.match(car.on!.way.name, /Toll ?gate Canyon Road/i);
    off = Math.max(off, car.on!.over);
  });
  assert.ok(car.gone > 3000 && off < 1.5, `${car.gone.toFixed()} m, ${off.toFixed(1)} m past the edge`);
});

test("on the real map: animals stand in likely places, clear of roads and homes, and as many as live here", { skip: !have }, async () => {
  const meta = JSON.parse(readFileSync(`${DATA}meta.json`, "utf8")) as Meta, count = Object.fromEntries(WALKERS.map((k) => [k, 0])) as Record<Kind, number>, on = (day: number, sun = 10): Moment => ({ day, sun }), height = { july: 0, january: 0 }, elk = { july: 0, january: 0 };
  const names = readdirSync(`${DATA}squares`).map((f) => f.replace(".json", "")).filter((_, k) => k % 2 === 0);
  for (const name of names) {
    const { g, roads, buildings } = await ground(meta, name), july = groupsIn(g, name, on(190)), at = (o: { x: number; y: number }) => Math.floor(o.y / g.cell) * g.n + Math.floor(o.x / g.cell);
    assert.deepEqual(july, groupsIn(g, name, on(190)));
    for (const [season, list] of [["july", july], ["january", groupsIn(g, name, on(15))]] as const) for (const o of list) {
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

test("on the real map: every kind that's around can be found where people can go, in any season and light", { skip: !have }, async () => {
  const meta = JSON.parse(readFileSync(`${DATA}meta.json`, "utf8")) as Meta, q = meta.square_m, squares = await Promise.all(readdirSync(`${DATA}squares`).map((f) => f.replace(".json", "")).map(async (name) => ({ name, g: (await ground(meta, name)).g })));
  for (const day of [15, 75, 120, 190, 240, 290, 340]) for (const sun of [-10, 5, 35]) {
    const now = { day, sun }, seen = new Set(squares.flatMap(({ name, g }) => {
      const [c, r] = name.split("-").map(Number);
      return [...groupsIn(g, name, now), ...flyersIn(name, q, now)].filter((o) => past(meta.whole[0] + c * q + o.x, meta.whole[3] - r * q - o.y).by < -50).map((o) => o.kind);
    }));
    for (const kind of EVERYONE) assert.ok(absent(kind, now) || seen.has(kind), `no ${kind} on day ${day} with the sun at ${sun}`);
  }
});

test("a herd grazes where it is, and moves off from a car without crossing its road", () => {
  const group = { kind: "elk" as const, x: 0, y: 0, grown: 10, males: 1, young: 3, rest: 0, seed: 5 }, free = (_: number, z: number) => z < -20; // the road is at z = 0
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

test("a herd on its way out stops where it is when someone comes to look", () => {
  const herd = new Herd({ kind: "elk", x: 0, y: 0, grown: 6, males: 1, young: 2, rest: 0, seed: 5 }, 0, 0, () => true), car = { x: 25, z: 0, heard: 80, feared: 40 };
  for (let t = 0; t < 4; t += 1 / 30) herd.step(1 / 30, car);
  // Chased on and on, they stay together.
  for (let t = 0; t < 60; t += 1 / 30) herd.step(1 / 30, { ...car, x: herd.animals[0].x + 20, z: herd.animals[0].z });
  assert.ok(Math.max(...herd.animals.map((a) => Math.hypot(a.x - herd.animals[0].x, a.z - herd.animals[0].z))) < 60);
  assert.ok(herd.spread < 150, `their middle is ${herd.spread.toFixed()} m from them`);
  const { spread } = herd;
  herd.stay(14);
  const [x, z] = herd.home;
  assert.ok(herd.spread < spread, "its middle isn't where they are");
  for (let t = 0; t < 8; t += 1 / 30) herd.step(1 / 30, null);
  assert.deepEqual(herd.home, [x, z]);
  assert.ok(herd.animals.every((a) => a.speed < 0.5), "they ran on");
});

test("those lying down get up before they leave, and a third of a herd rests at noon", () => {
  const h = new Herd({ kind: "elk", x: 0, y: 0, grown: 12, males: 1, young: 0, rest: 0.5, seed: 9 }, 0, 0, () => true), lying = h.animals.filter((a) => a.down === 1);
  assert.ok(lying.length > 2 && lying.length < 11, `${lying.length} lie down`);
  for (let k = 0; k < 30 * 12; k++) {
    h.step(1 / 30, { x: 0, z: 30, heard: 100, feared: 50 });
    for (const a of h.animals) assert.ok(a.down < 0.4 || a.speed < 0.5, "one slid off lying down");
  }
  assert.ok(h.animals.every((a) => a.down === 0));
});

test("the seasons come from the records: cranes and vultures in summer, bald eagles in winter, ravens and hawks all year", () => {
  const JAN20 = 19, APR20 = 109, JUL10 = 190, months = Array.from({ length: 12 }, (_, m) => 15 + m * 30.4);
  for (const kind of ["crane", "vulture"] as const) assert.ok(about(kind, JAN20) < FEW && about(kind, APR20) > 0.8, kind);
  assert.ok(about("bald", JAN20) > 0.9 && about("bald", JUL10) < FEW);
  for (const kind of ["raven", "hawk", "golden", "deer", "moose"] as const) assert.ok(months.every((d) => about(kind, d) > FEW), kind);
  assert.match(absent("crane", { day: JAN20, sun: 20 })!, /^Back in (February|March)$/);
  assert.match(absent("bear", { day: JAN20, sun: 20 })!, /den/);
  assert.equal(absent("fox", { day: JUL10, sun: 5 }), null);
  assert.ok(absent("fox", { day: JUL10, sun: 50 }) && absent("hawk", { day: JUL10, sun: -10 }));
});

test("what's said about each kind keeps recorded sightings apart from likely places", () => {
  for (const kind of EVERYONE) assert.match(recorded(kind), kind === "fox" ? /^Lives nearby$/ : /^[1-9][\d,]* recorded$/);
  assert.match(known("fox", 0, 0), /^Nobody has recorded one on this map yet/);
  assert.match(known("moose", 0, 0), /^\d+ recorded on this map, the nearest (less than a mile|about \d+ miles?) away\.$/);
  for (const kind of ["bear", "lion"] as const) assert.match(known(kind, 0, 0), /not exactly where/); // never placed
  assert.match(known("raven", 0, 0), /by birders/);
});

test("a bird circles near home, over any hill, and doesn't turn on the spot", () => {
  const hill = (x: number, z: number) => 2000 + 180 * Math.exp(-(((x - 120) ** 2 + z * z) / 9000)), birds = ["0-0", "1-0", "2-3", "4-1"].flatMap((s) => flyersIn(s, 3000, { day: 150, sun: 40 }));
  assert.ok(new Set(birds.map((b) => b.kind)).size >= 3);
  assert.equal(flyersIn("0-0", 3000, { day: 150, sun: -5 }).length, 0);
  for (const bird of birds) {
    const b = new Soarer(bird, 0, 0, hill);
    let turned = 0;
    for (let k = 0; k < 30 * 240; k++) {
      const [x, z, yaw] = [b.x, b.z, b.yaw];
      b.step(1 / 30);
      const v = Math.hypot(b.x - x, b.z - z) * 30, w = Math.abs(((b.yaw - yaw + 9.4248) % 6.2832) - 3.1416) * 30;
      assert.ok(b.y > hill(b.x, b.z) + 7 && v > 6 && v < 16 && w < 0.75 && Math.hypot(b.x, b.z) < 900, `${bird.kind}: ${(b.y - hill(b.x, b.z)).toFixed(1)} m up, ${v.toFixed(1)} m/s, turning ${w.toFixed(2)}, ${Math.hypot(b.x, b.z).toFixed()} m from home`);
      turned += w / 30;
    }
    assert.ok(turned > 12, "it never circled");
  }
});

test("Next goes round every kind that's out, never the same twice running, with birds only now and then", () => {
  const out: Anyone[] = EVERYONE.filter((k) => k !== "crane" && k !== "vulture");
  for (const luck of [0, 0.37, 0.999]) {
    const trail: Anyone[] = ["elk"];
    for (let i = 0; i < 60; i++) trail.push(nextKind(out, trail, luck)!);
    trail.forEach((k, i) => {
      assert.ok(out.includes(k), `${k} isn't out`);
      if (i) assert.notEqual(k, trail[i - 1]);
      if (i > 1 && flies(k)) assert.ok(!flies(trail[i - 1]) && !flies(trail[i - 2]), `birds too close together: ${trail.slice(i - 2, i + 1)}`);
    });
    assert.equal(new Set(trail.slice(0, 25)).size, out.length, `only ${[...new Set(trail.slice(0, 25))]}`);
  }
  assert.equal(nextKind([], ["elk"], 0.5), null);
  assert.equal(nextKind(["elk"], ["elk"], 0.5), "elk"); // the only one out: another herd
});

test("antlers come and go with the seasons", () => {
  const JAN20 = 19, MAY1 = 120, SEP1 = 243;
  assert.deepEqual((["deer", "elk", "moose"] as const).map((k) => antlers(k, SEP1)), [1, 1, 1]);
  assert.deepEqual((["deer", "elk", "moose"] as const).map((k) => antlers(k, JAN20)), [1, 1, 0]);
  assert.ok((["deer", "elk", "moose"] as const).every((k) => antlers(k, MAY1) < 0.3));
});

test("the camera comes in where a tree would hide the car, but looks under high leaves and over low ones", () => {
  const car: [number, number, number] = [0, 1, 0], back: [number, number, number] = [-0.97, 0.24, 0], tree = { x: -8, z: 0, r: 2, tall: 12, foot: 0, kind: 2 };
  assert.equal(clearTo([], car, back, 10), 10);
  assert.equal(clearTo([{ ...tree, z: 5 }], car, back, 10), 10); // beside the way
  assert.equal(clearTo([tree], car, back, 10), 10); // an aspen's leaves begin well over the camera
  assert.equal(clearTo([{ ...tree, tall: 1 }], car, back, 10), 10);
  const at = clearTo([{ ...tree, x: -10, kind: 1 }], car, back, 12);
  assert.ok(at >= 6.4 && at < 8.5, `${at}`);
  assert.equal(clearTo([{ ...tree, x: -3, kind: 1 }], car, back, 10), 6.4); // never on top of the car
  assert.equal(clearTo([{ ...tree, x: -3, kind: 1 }], car, back, 5.5), 5.5); // unless they came nearer themselves
});

test("the camera swings round a tree, to the open side, and back when it's gone", () => {
  const oak = { x: -4, z: 1.5, r: 2, tall: 6, foot: 0, kind: 1 }, car: [number, number, number][] = [[0, 1.5, 0]];
  const way = (turn: number): [number, number, number] => [-Math.cos(turn), 0.2, Math.sin(turn)]; // more than nothing goes toward z
  assert.equal(pastLeaves([], car, way, 0.4), 0);
  const turn = pastLeaves([oak], car, way, 0);
  assert.ok(turn < -0.1, `${turn}`);
  assert.equal(pastLeaves([{ ...oak, z: -1.5 }], car, way, 0), -turn);
  assert.equal(pastLeaves([{ ...oak, x: -9 }], car, way, 0), 0, "coming closer is enough");
});

test("a tree in between hides an animal, but not one beside the way, a low bush or the bare trunk of an aspen", () => {
  const eye: [number, number, number] = [0, 2, 0], deer: [number, number, number] = [60, 1, 0], oak = { x: 30, z: 0, r: 2.5, tall: 5, foot: 0, kind: 1 };
  assert.ok(inSight([], eye, deer));
  assert.ok(!inSight([oak], eye, deer));
  assert.ok(inSight([{ ...oak, z: 4 }], eye, deer));
  assert.ok(inSight([{ ...oak, tall: 1 }], eye, deer));
  assert.ok(inSight([{ ...oak, kind: 2, tall: 14 }], eye, deer));
  assert.ok(inSight([{ ...oak, x: 80 }], eye, deer) && inSight([{ ...oak, x: -5 }], eye, deer));
  assert.ok(!inSight([{ ...oak, foot: 5 }, oak], eye, deer));
});

test("animals beside the road are pointed out once, on the right side, and only when they can be seen", () => {
  const herd = (x: number, z: number) => ({ home: [x, z] }) as unknown as Herd, north: [number, number] = [0, -1], open = () => false;
  assert.equal(new Lookout().look(0.1, [herd(-60, -40)], 0, 0, north, open)?.side, "left");
  assert.equal(new Lookout().look(0.1, [herd(60, -40)], 0, 0, north, open)?.side, "right");
  assert.equal(new Lookout().look(0.1, [herd(5, -90)], 0, 0, north, open)?.side, "ahead");
  assert.equal(new Lookout().look(0.1, [herd(5, 90)], 0, 0, north, open), null); // behind the car
  assert.equal(new Lookout().look(0.1, [herd(5, -400)], 0, 0, north, open), null);
  const out = new Lookout(), near = herd(50, -50), far = herd(-90, -60);
  assert.equal(out.look(0.1, [near], 0, 0, north, () => true), null);
  assert.equal(out.look(0.4, [far, near], 0, 0, north, open)?.herd, near);
  assert.equal(out.look(0.4, [far, near], 0, 0, north, open)?.herd, far);
  assert.equal(out.look(0.4, [far, near], 0, 0, north, open), null); // both said
  out.look(300, [], 1000, 1000, north, open);
  assert.equal(out.herd, null);
  assert.equal(out.look(0.4, [near], 0, 0, north, open)?.herd, near); // a good while later
});
