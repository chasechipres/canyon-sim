import { test } from "node:test";
import assert from "node:assert/strict";
import { Lanes } from "../src/scene/snow.ts";

/** A canvas that only notes what's drawn. */
function pad() {
  const strokes: { wide: number; style: string }[] = [], pen = { lineWidth: 0, strokeStyle: "", fillStyle: "", setTransform() {}, fillRect() {}, stroke() { strokes.push({ wide: this.lineWidth, style: this.strokeStyle }); } };
  Object.assign(globalThis, { document: { createElement: () => ({ width: 0, height: 0, getContext: () => pen }) }, Path2D: class { moveTo() {} lineTo() {} } });
  return strokes;
}
const road = (width: number, x = 0, paved = false) => ({ line: [[x, -100], [x, 100]] as [number, number][], width, paved });

test("roads are plowed, paths and roads out of reach aren't", () => {
  const strokes = pad(), lanes = new Lanes(512);
  lanes.update({ x: 0, z: 0 }, 3, [road(2), road(9, 4000)]);
  assert.equal(strokes.length, 0);
  lanes.update({ x: 0, z: 0 }, 3, [road(9)]); // not looked at again from the same spot
  assert.equal(strokes.length, 0);
  lanes.again();
  lanes.update({ x: 0, z: 0 }, 3, [road(9, 0, true)]);
  assert.ok(strokes.length >= 5);
});

test("how far it is to a road's middle can be read back from its picture", () => {
  const strokes = pad(), lanes = new Lanes(512);
  lanes.update({ x: 0, z: 0 }, 3, [road(9)]);
  const range = lanes.uniforms.uLanesAt.value.w;
  let last = Infinity;
  for (const { wide, style } of strokes) {
    const [r, g, b] = style.match(/\d+/g)!.map(Number);
    assert.ok(wide < last); // each narrower than the one before
    last = wide;
    assert.ok(Math.abs((1 - r / 255) * range - wide / 2) < 0.05, `${style} ${wide}`);
    assert.equal(g, 0);
    assert.ok(Math.abs((b / 255) * 16 - 4.5) < 0.05); // half as wide as the road
  }
});

test("driving on, the roads are drawn again only now and then, and from high up they take in more", () => {
  const strokes = pad(), lanes = new Lanes(512), roads = [road(9)];
  let drawn = 0;
  for (let z = 0; z <= 200; z += 1) {
    const was = strokes.length;
    lanes.update({ x: 0, z }, 3, roads);
    if (strokes.length > was) drawn++;
  }
  assert.ok(drawn >= 4 && drawn <= 5, `${drawn}`);
  const near = lanes.uniforms.uLanesAt.value.z;
  lanes.update({ x: 0, z: 0 }, 1500, roads);
  assert.ok(lanes.uniforms.uLanesAt.value.z > 4 * near);
});
