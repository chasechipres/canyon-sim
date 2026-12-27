import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { sunThrough } from "../src/scene/filmSky.ts";
import { Pace } from "../src/scene/pace.ts";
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
