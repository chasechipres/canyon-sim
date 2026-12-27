import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { furthest } from "../src/scene/afar.ts";

const map = { fine: { west: -9000, north: -6000, east: 3000, south: 6000 } }, desk = { fov: 40, aspect: 16 / 9 }, phone = { fov: 55, aspect: 390 / 844 };

test("the view goes back far enough for the whole canyon, and no further than the detailed map fills the picture", () => {
  const a = furthest(map, desk), b = furthest(map, phone);
  assert.ok(a > 3700 && b > 6200, `the first view of the whole canyon is from 3700 m, or 6200 on a phone: ${a} ${b}`);
  // The width a computer shows and the height a phone shows.
  assert.ok(2 * a * Math.tan((20 * Math.PI) / 180) * desk.aspect < 12000 && 2 * b * Math.tan((27.5 * Math.PI) / 180) < 12000);
});

test("the ground's shader still has every line the look from afar changes", () => {
  const read = (f: string) => readFileSync(new URL(`../src/scene/${f}`, import.meta.url), "utf8"), ground = read("terrain.ts"), lines = [...read("afar.ts").matchAll(/^ {4}change\("(.+?)", /gm)].map((m) => m[1]);
  assert.equal(lines.length, 3);
  for (const l of lines) assert.ok(l === "void main() {" || l === "#include <aomap_fragment>" || ground.includes(l), l);
  assert.ok(THREE.ShaderLib.physical.fragmentShader.includes("#include <aomap_fragment>"));
});
