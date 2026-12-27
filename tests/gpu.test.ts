// The WebGPU version's own part: today's shaders put into WGSL. Whether a graphics card takes them is checked in a real browser
// (scripts/webgpu_check.mjs); here only what the page itself has to get right.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import * as THREE from "three";
import { PICTURE, SUNS, THING, toWgsl, type Options } from "../src/gpu/glsl.ts";
import { preprocess } from "../src/gpu/preprocess.ts";

registerHooks({ resolve: (what, from, next) => next(what === "three-itself" ? "three" : what, from) }); // vite.config.ts does this in the browser
const { assemble } = await import("../src/gpu/assemble.ts");
const plain: Options = { kind: () => undefined, attribute: () => "f", points: false };
const around = { suns: 1, shadows: 1, skies: 1, fog: true, screen: true, toneMapping: THREE.ACESFilmicToneMapping, instanced: false, tinted: false, has: (n: string) => ["position", "normal", "uv"].includes(n) };

test("branches of a shader that don't apply are left out", () => {
  const out = JSON.stringify(preprocess("#define A 2\n#if A > 1 && !defined(B)\nfloat yes;\n#else\nfloat no;\n#endif\nfloat two = float(A);"));
  assert.match(out, /yes/);
  assert.doesNotMatch(out, /"no"/);
});

test("a shader comes out as WGSL with its numbers, pictures and corners listed", () => {
  const p = toWgsl(
    "attribute vec3 position; attribute float aTone; uniform mat4 projectionMatrix, modelViewMatrix; varying float vTone; void main() { vTone = aTone; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    "uniform sampler2D uPhoto; uniform float uMany[3]; uniform vec3 uHue; varying float vTone; void main() { vec4 t = texture2D(uPhoto, vec2(vTone)); if (t.a < .5) discard; t.rgb *= uHue * uMany[1]; gl_FragColor = t; }", plain);
  assert.deepEqual(p.attributes.map((a) => a.name).sort(), ["aTone", "position"]);
  assert.deepEqual(p.textures.map((t) => [t.name, t.kind]), [["uPhoto", "flat"]]);
  const many = p.own.fields.find((f) => f.name === "uMany")!;
  assert.equal(many.count, 3);
  assert.equal(many.offset % 16, 0);
  assert.match(p.fragment, /discard;/);
  assert.match(p.fragment, /textureSample/);
  assert.doesNotMatch(p.vertex + p.fragment, /\b(vec[234]|float|texture2D|gl_FragColor\.rgb) ?\(/);
});

test("three.js's own materials all translate, lit, in shadow, in fog and by the hundred", () => {
  for (const m of [new THREE.MeshStandardMaterial({ map: new THREE.Texture(), normalMap: new THREE.Texture(), alphaTest: 0.5 }), new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), new THREE.MeshBasicMaterial({ transparent: true }), new THREE.MeshDepthMaterial()]) {
    for (const instanced of [false, true]) {
      const { vertex, fragment } = assemble(m, { ...around, instanced }), p = toWgsl(vertex, fragment, plain);
      assert.match(p.vertex, /@vertex/, m.type);
      assert.match(p.fragment, /@fragment/, m.type);
      assert.equal(p.attributes.some((a) => a.name === "instanceMatrix"), instanced, m.type);
    }
  }
});

test("the snow and light in front of a car, and what its wheels throw, translate too", async () => {
  const { underAir } = await import("../src/scene/air.ts"), { Falling } = await import("../src/scene/falling.ts");
  underAir();
  const seen: string[] = [];
  new Falling({ value: 0 }, true).group.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (!m) return;
    const { vertex, fragment } = assemble(m, around), p = toWgsl(vertex, fragment, { ...plain, points: (o as THREE.Points).isPoints === true });
    assert.match(p.fragment, /@fragment/);
    seen.push(o.type);
  });
  assert.deepEqual(seen, ["LineSegments", "Points", "Points", "Mesh"]);
});

test("what every shader shares stands where the page writes it", () => {
  // In rows of 16 bytes, as every device wants its lists. Some browsers take less and draw no shadows from it.
  for (const { fields, size } of [PICTURE, THING]) {
    assert.equal(size % 16, 0);
    for (const f of fields.filter((f) => f.count)) assert.equal(f.offset % 16, 0, f.name);
  }
  const at = (n: string) => PICTURE.fields.find((f) => f.name === n)!.offset;
  assert.equal(at("directionalShadowMatrix") - at("directionalLightShadows"), 32 * SUNS);
  const { vertex, fragment } = assemble(new THREE.MeshLambertMaterial(), around);
  assert.match(toWgsl(vertex, fragment, plain).vertex, /struct DirectionalLightShadow \{\n\s*@align\(16\)/);
});

test("something it doesn't know is said, not drawn wrong", () => {
  assert.throws(() => assemble(new THREE.MeshToonMaterial(), around), /MeshToonMaterial/);
});

test("what's made ahead comes out of its file as it went in, once, and what's asked for goes first", async () => {
  const { Ahead, pack, signOf, unpack } = await import("../src/gpu/ahead.ts"), { vertex, fragment } = assemble(new THREE.MeshLambertMaterial(), around), program = toWgsl(vertex, fragment, plain);
  const known = ["a", "b", "c"].map((sign, k) => ({ sign, program: { ...program, fragment: `${program.fragment}// ${k}\n` }, entries: [], asked: [JSON.stringify({ flipY: 1, buffers: [], targets: null })] })), file = pack(known);
  assert.deepEqual(unpack(JSON.parse(JSON.stringify(file))), known);
  assert.ok(JSON.stringify(file).length < 0.6 * JSON.stringify(known).length); // they share nearly all of it
  assert.notEqual(signOf(vertex), signOf(`${vertex} `));

  const begun: string[] = [], finish: (() => void)[] = [], ask = known[0].asked[0];
  const ahead = new Ahead((k) => new Promise((ok) => {
    begun.push(k.sign);
    finish.push(() => ok(k.sign as unknown as GPURenderPipeline));
  }), (sign) => sign === "b", 1);
  ahead.take(file);
  assert.deepEqual(begun, ["a"]); // one at a time here
  assert.equal(ahead.pipeline("b", ask, false), null); // the page had it already
  assert.equal(ahead.pipeline("c", ask, false)!.ready, null);
  assert.deepEqual(begun, ["a", "c"]); // wanted now
  finish.forEach((f) => f());
  await new Promise((ok) => setTimeout(ok));
  assert.equal(ahead.pipeline("c", ask, true)!.ready, "c");
  assert.equal(ahead.pipeline("d", ask, false), null);
  assert.deepEqual(begun, ["a", "c"]);
});
