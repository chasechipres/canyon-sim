import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { sunThrough } from "../src/scene/filmSky.ts";
import { joinRoad } from "../src/scene/ride.ts";

test("a low sun is dimmer and redder than a high one", () => {
  const high = sunThrough(1.2), low = sunThrough(0.12);
  assert.ok(high.every((v, k) => v > low[k] && v < 1 && low[k] > 0));
  assert.ok(low[0] / low[2] > 2 && high[0] / high[2] < 1.5, `${low} ${high}`);
});

test("a road's pieces join into one line from the right end, whichever way each was drawn", () => {
  const line = joinRoad([[[10, 0], [20, 0]], [[10, 0], [0, 0]], [[40, 0], [20, 0]], [[500, 0], [600, 0]]], [-5, 0]);
  assert.deepEqual(line.map(([x]) => x), [0, 10, 20, 40]);
});

test("three.js still lights its materials the way the film's shadows hook onto", () => {
  assert.ok((THREE.ShaderChunk as Record<string, string>).lights_fragment_begin.includes("#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )"));
});
