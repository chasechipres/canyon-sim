import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { sunThrough } from "../src/scene/filmSky.ts";
import { Sky } from "../src/scene/sky.ts";

test("a low sun is dimmer and redder than a high one", () => {
  const high = sunThrough(1.2), low = sunThrough(0.12);
  assert.ok(high.every((v, k) => v > low[k] && v < 1 && low[k] > 0));
  assert.ok(low[0] / low[2] > 2 && high[0] / high[2] < 1.5, `${low} ${high}`);
});

test("three.js still lights its materials the way the film's shadows hook onto", () => {
  assert.ok((THREE.ShaderChunk as Record<string, string>).lights_fragment_begin.includes("#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )"));
});

test("smoke gets the sun as it is, or weaker and paler when told to", () => {
  const sky = new Sky(16);
  sky.sun.color.setRGB(0.45, 0.15, 0.02);
  sky.sun.intensity = 4;
  const all = sky.smokeSun();
  assert.ok(Math.abs(all.r - 1.8) < 1e-6 && Math.abs(all.b - 0.08) < 1e-6);
  Object.assign(sky.onSmoke, { share: 0.3, grey: 0.5 });
  const some = sky.smokeSun();
  assert.ok(some.r < 0.4 * all.r && some.r / some.b < 0.5 * (all.r / all.b) && some.r > some.b, `${some.toArray()}`);
});
