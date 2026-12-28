import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { sunThrough } from "../src/scene/filmSky.ts";
import { Due } from "../src/scene/due.ts";
import { Pace, soft } from "../src/scene/pace.ts";
import { Pauses, Turns } from "../src/scene/share.ts";
import { finerThan } from "../src/scene/spare.ts";
import { Sky } from "../src/scene/sky.ts";

test("a low sun is dimmer and redder than a high one", () => {
  const high = sunThrough(1.2), low = sunThrough(0.12);
  assert.ok(high.every((v, k) => v > low[k] && v < 1 && low[k] > 0));
  assert.ok(low[0] / low[2] > 2 && high[0] / high[2] < 1.5, `${low} ${high}`);
});

test("three.js still lights its materials the way the film's shadows hook onto", () => {
  assert.ok((THREE.ShaderChunk as Record<string, string>).lights_fragment_begin.includes("#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )"));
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

  // A dense screen gives up a little sharpness for a steadier picture, but not where that doesn't help.
  const dense = (cost: (sharp: number) => number) => {
    const pace = new Pace();
    let sharp = 0, steps = 0;
    for (let t = 0; t < 120; t += cost(sharp)) {
      const way = pace.turn(cost(sharp), sharp > -2);
      steps += way && sharp + way <= 0 ? 1 : 0;
      sharp = Math.min(0, sharp + way);
    }
    return { sharp, steps };
  };
  assert.equal(dense((sharp) => 0.026 + 0.006 * sharp).sharp, -1);
  assert.deepEqual(dense(() => 0.0333), { sharp: 0, steps: 2 }, "a screen that asks for 30");
  assert.equal(dense(() => 0.0167).steps, 0);
});

test("drawing without a graphics card is told by its name", () => {
  for (const name of ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)", "llvmpipe (LLVM 17.0.6, 256 bits)", "ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11)", "Apple Software Renderer"]) assert.ok(soft(name), name);
  for (const name of ["Apple GPU", "ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)", "Mali-G78", "Adreno (TM) 740"]) assert.ok(!soft(name), name);
});

test("a night has light to see by under any sky, and a day none of it", () => {
  const sky = new Sky(16), light = (deg: number, cloud: number, gloom = 0) => {
    sky.set((deg * Math.PI) / 180, 1, cloud, gloom);
    return sky.sun.intensity * sky.sun.color.g + sky.fill.intensity * sky.fill.color.g;
  };
  const day = light(40, 0), clear = light(-30, 0), rain = light(-30, 1, 0.35);
  assert.ok(rain > 0.3 && clear > rain && clear < day / 3, `${day} ${clear} ${rain}`);
  assert.ok([0, -2, -4, -8].every((deg) => light(deg, 0) > 0.2), "dusk isn't darker than night");
  light(4, 0.5);
  assert.equal(sky.dark, 0);
});

test("shadows are drawn again soon after something arrives, and not once for each of many things", () => {
  const due = new Due(), drawn: number[] = [];
  for (let k = 0; k < 120; k++) {
    if (k < 60) due.ask(0.15); // a second of ground arriving with every picture
    due.tick(1 / 60);
    if (!due.ready) continue;
    drawn.push(k);
    due.done();
  }
  assert.ok(drawn.length <= 8 && drawn[0] < 12 && drawn.at(-1)! >= 59 && drawn.at(-1)! < 72, `${drawn}`);
  due.ask(5);
  due.ask();
  assert.ok(due.ready, "the most urgent one counts");
});

test("small plants are left out of shadow pictures too coarse to show them, and drawn again after", () => {
  const near = new THREE.PerspectiveCamera(), many = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.Material(), 9), g = new THREE.InstancedBufferGeometry(), one = new THREE.Mesh(g, new THREE.Material());
  g.instanceCount = 7;
  for (const [mesh, count, all] of [[many, () => many.count, 9], [one, () => g.instanceCount, 7]] as const) {
    finerThan(1, mesh);
    for (const [dot, left] of [[0.4, all], [2, 0]]) {
      const sun = new THREE.OrthographicCamera(), args = [null, mesh, near, sun, mesh.geometry, mesh.material, null] as unknown as Parameters<THREE.Mesh["onBeforeShadow"]>;
      sun.userData.dot = dot;
      mesh.onBeforeShadow(...args);
      assert.equal(count(), left);
      mesh.onAfterShadow(...(args as unknown as Parameters<THREE.Mesh["onAfterShadow"]>));
      assert.equal(count(), all);
    }
  }
});

test("work around the camera that takes long goes on with the next picture, and none of it is left out", () => {
  let now = 0, cost = [1, 6, 1];
  const done: number[] = [], turns = new Turns(4, () => now), jobs = [0, 1, 2].map((k) => () => { done.push(k); now += cost[k]; });
  turns.run(jobs);
  assert.deepEqual([done.splice(0), turns.behind], [[0, 1], true]);
  turns.run(jobs);
  assert.deepEqual([done.splice(0), turns.behind], [[2], false]);
  cost = [1, 1, 1];
  turns.run(jobs);
  assert.deepEqual([done, turns.behind], [[0, 1, 2], false]);
});

test("long work lets pictures in now and then", async () => {
  let now = 0;
  const pauses = new Pauses(4, () => now);
  assert.ok(!pauses.due);
  now = 5;
  assert.ok(pauses.due);
  await pauses.rest();
  assert.ok(!pauses.due);
});

test("work between two pictures stops for the next one, but not when none are being drawn", async () => {
  let now = 1000;
  const work = async (n: number) => {
    const pauses = new Pauses(4, () => now);
    for (let k = 0; k < n; k++) {
      now += 5;
      await pauses.rest();
    }
  };
  Pauses.drawn(now);
  let done = false;
  const all = work(3).then(() => (done = true));
  await new Promise((ok) => setTimeout(ok, 30));
  assert.ok(!done, "10 ms gone: the rest is for after the next picture");
  Pauses.drawn(now);
  await all;
  now += 5000; // no pictures for a while
  const t = performance.now();
  await work(6);
  assert.ok(performance.now() - t < 90);
});
