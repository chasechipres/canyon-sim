import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { furthest, keepOn } from "../src/scene/afar.ts";

const small = { edge: { west: -6000, north: -6000, east: 6000, south: 6000 } }, large = { edge: { west: -21000, north: -6000, east: 6000, south: 12000 } };
const desk = { fov: 40, aspect: 16 / 9 }, phone = { fov: 55, aspect: 390 / 844 }, mid = { x: 0, z: 0 };

test("the view goes further back on a larger map, and never so far that the map is lost in it", () => {
  const a = furthest(small, desk, mid), b = furthest(large, desk, mid);
  assert.ok(b > 1.4 * a && b < 9000 && a > 5000, `${a} ${b}`);
  // The width a computer shows and the height a phone shows both stay inside the map's shorter side.
  assert.ok(2 * a * Math.tan((20 * Math.PI) / 180) * desk.aspect < 12000 && 2 * furthest(small, phone, mid) * Math.tan((27.5 * Math.PI) / 180) < 12000);
});

test("near the map's edge it stays closer, but far enough for the opening view", () => {
  const middle = furthest(small, desk, mid), rim = furthest(small, desk, { x: -5400, z: 0 });
  assert.ok(rim < 0.7 * middle && rim > 3650, `${rim}`);
});

test("a mouse can't turn the view about a spot off the map, and the camera moves along", () => {
  const aim = new THREE.Vector3(9000, 10, 0), eye = new THREE.Vector3(9500, 800, 700);
  keepOn(small, aim, eye);
  assert.deepEqual([...aim.toArray(), ...eye.toArray()], [5400, 10, 0, 5900, 800, 700]);
});

test("the ground's shader still has every line the look from afar changes", () => {
  const read = (f: string) => readFileSync(new URL(`../src/scene/${f}`, import.meta.url), "utf8"), ground = read("terrain.ts"), lines = [...read("afar.ts").matchAll(/^ {4}change\("(.+?)", /gm)].map((m) => m[1]);
  assert.equal(lines.length, 6);
  for (const l of lines) assert.ok(l === "void main() {" || l === "#include <aomap_fragment>" || ground.includes(l), l);
  assert.ok(THREE.ShaderLib.physical.fragmentShader.includes("#include <aomap_fragment>"));
});
