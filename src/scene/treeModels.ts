// The simple tree shapes: conifer, oak, aspen and maple, two of each, built from cards of leaves on a trunk. They stand on
// the map until the detailed ones made in Blender have loaded (models.ts), and stay on devices too slow for those. Every
// tree is one of these, stretched to the height and crown the lidar measured; how the leaves are arranged is made up.
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

export const SHAPES = ["conifer", "conifer", "oak", "oak", "aspen", "aspen", "maple", "maple"] as const;
/** Height over crown radius of each shape as built. */
export const PROPORTION = { conifer: 4.6, oak: 1.9, aspen: 3.6, maple: 3 };
/** Camera heights the flat pictures of each tree are taken from, degrees above level. */
export const TILTS = [4, 30, 56, 82];
/** Half the width of a picture, in crown radii. */
export const FRAME = 1.12;

/** Repeatable dice, so trees look the same on every visit. */
function dice(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Pixels of the leaf texture. */
export const LEAF_PX = [1024, 512];

/** Leaves on the left half, a fir branch on the right, a patch of bark in the bottom corner. Grey: colour comes later. */
export function leafTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  [c.width, c.height] = LEAF_PX;
  const g = c.getContext("2d", { willReadFrequently: true })!, r = dice(7);
  const grey = (v: number) => `rgb(${v | 0},${v | 0},${v | 0})`;
  // Sprays of leaves with gaps between, darker underneath.
  for (let k = 0; k < 46; k++) {
    const a = k * 2.4, d = Math.sqrt((k + 0.5) / 46) * 205, x = 256 + Math.cos(a) * d, y = 256 + Math.sin(a) * d, tone = 95 + 90 * (k % 7) / 6;
    for (let q = 0; q < 13; q++) {
      const b = r() * 6.283, e = Math.sqrt(r()) * 38;
      g.fillStyle = grey(tone * (0.7 + 0.3 * (q / 13)) + 55 * r());
      g.beginPath();
      g.ellipse(x + Math.cos(b) * e, y + Math.sin(b) * e, 9 + 5 * r(), 5 + 3 * r(), r() * 3.14, 0, 6.283);
      g.fill();
    }
  }
  // A branch from the left edge, side twigs sweeping forward, needles on all of them.
  const twig = (x0: number, y0: number, x1: number, y1: number, long: number, v: number) => {
    const n = Math.max(4, Math.hypot(x1 - x0, y1 - y0) / 3), ang = Math.atan2(y1 - y0, x1 - x0);
    g.lineWidth = 3.4;
    for (let k = 0; k <= n; k++) {
      const t = k / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, l = long * (1 - 0.6 * t) * (0.6 + 0.7 * r());
      for (const side of [-1, 1]) {
        g.strokeStyle = grey(v + 75 * r());
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(ang + side * 0.75) * l, y + Math.sin(ang + side * 0.75) * l);
        g.stroke();
      }
    }
  };
  g.save();
  g.translate(512, 0);
  g.beginPath();
  g.rect(4, 4, 504, 504);
  g.clip();
  for (let k = 0; k < 11; k++) for (const side of [-1, 1]) {
    const x = 14 + k * 42 + 12 * r(), l = 215 * (1 - k / 12.5) * (0.72 + 0.5 * r());
    twig(x, 256, x + l * 0.7, 256 + side * l, 25, 80 + k * 9);
  }
  twig(4, 256, 500, 256, 30, 130);
  g.restore();
  g.fillStyle = grey(200);
  g.fillRect(0, 488, 24, 24);
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.anisotropy = 4;
  return t;
}

interface Cards {
  pos: number[];
  normal: number[];
  uv: number[];
  /** Shade (dark inside the crown), and 1 for leaves, 0 for wood. */
  tone: number[];
}
type V = THREE.Vector3;
const LEAF = [0, 0, 0.5, 1], TWIG = [0.5, 0, 1, 1];

/** A card from a middle point and its two half sides. */
function card(o: Cards, mid: V, a: V, b: V, normal: (p: V) => V, [u0, v0, u1, v1]: number[], shade: (p: V) => number) {
  const at = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, t]) => mid.clone().addScaledVector(a, s).addScaledVector(b, t));
  const uv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  for (const k of [0, 1, 2, 0, 2, 3]) {
    const p = at[k], n = normal(p);
    o.pos.push(p.x, p.y, p.z);
    o.normal.push(n.x, n.y, n.z);
    o.uv.push(...uv[k]);
    o.tone.push(shade(p), 1);
  }
}
function trunk(o: Cards, top: number, wide: number) {
  for (let k = 0; k < 5; k++) {
    const p = [k, k + 1].map((q) => [Math.cos((q * 6.2832) / 5), Math.sin((q * 6.2832) / 5)]);
    for (const [q, y] of [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]]) {
      const r = wide * (y ? 0.3 : 1);
      o.pos.push(p[q][0] * r, y ? top : -0.15, p[q][1] * r);
      o.normal.push(p[q][0], 0, p[q][1]);
      o.uv.push(0.01, 0.98);
      o.tone.push(1, 0);
    }
  }
}

function conifer(seed: number, rich: boolean): Cards {
  const o: Cards = { pos: [], normal: [], uv: [], tone: [] }, r = dice(seed), H = PROPORTION.conifer, tiers = rich ? 15 : 9;
  trunk(o, H * 0.82, 0.08);
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers, y = H * (0.07 + 0.88 * f), R = (1 - f) ** 0.8 * (0.86 + 0.24 * r()) + 0.07, n = Math.round((rich ? 7 : 5) - 2.5 * f), turn = r() * 6.283;
    for (let k = 0; k < n; k++) {
      const a = turn + (k * 6.283) / n + 0.5 * (r() - 0.5), out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), side = new THREE.Vector3(-out.z, 0, out.x);
      const long = R * (0.85 + 0.25 * r()), droop = -0.32 + 0.45 * f + 0.12 * r(), along = out.clone().setY(droop).normalize();
      const mid = new THREE.Vector3(0, y, 0).addScaledVector(along, long * 0.5);
      const tone = 0.72 + 0.5 * r(), normal = (p: V) => new THREE.Vector3(p.x, 0.5 * R + 0.12, p.z).normalize();
      const shade = (p: V) => tone * (0.2 + 0.8 * Math.min(1, Math.hypot(p.x, p.z) / (R + 0.05)));
      // Two crossed cards a branch, so it has body from every side.
      for (const lean of rich ? [0.45, -0.75] : [0.2]) {
        const across = side.clone().multiplyScalar(Math.cos(lean)).add(new THREE.Vector3(0, Math.sin(lean), 0)).multiplyScalar(long * 0.46);
        card(o, mid, along.clone().multiplyScalar(long * 0.54), across, normal, TWIG, shade);
      }
    }
  }
  // The tip: upright twigs, wide enough to cover the end of the trunk.
  for (const a of [0, 1.05, 2.1]) {
    const s = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.2);
    card(o, new THREE.Vector3(0, H * 0.89, 0), new THREE.Vector3(0, H * 0.11, 0), s, (p) => new THREE.Vector3(p.x, 0.5, p.z).normalize(), TWIG, () => 0.95);
  }
  return o;
}

function broadleaf(seed: number, tall: number, from: number, rich: boolean): Cards {
  const o: Cards = { pos: [], normal: [], uv: [], tone: [] }, r = dice(seed), sprays = rich ? (tall > 2.5 ? 170 : 150) : 54;
  trunk(o, tall * 0.72, 0.06 + 0.02 * r());
  const mid = tall * (from + 1) / 2, half = (tall * (1 - from)) / 2;
  // A few big limbs, each its own size and reach, make the outline uneven; sprays of leaves fill the space around them
  // without gathering into balls.
  const limbs = Array.from({ length: 9 }, (_, k) => {
    const v = 0.92 - (1.75 * (k + 0.5)) / 9 + 0.16 * (r() - 0.5), a = k * 2.39996 + 0.8 * r(), ring = Math.sqrt(Math.max(0, 1 - v * v));
    return { at: new THREE.Vector3(Math.cos(a) * ring * 0.6, v, Math.sin(a) * ring * 0.6), reach: 0.42 + 0.2 * r(), tone: 0.86 + 0.24 * r() };
  });
  for (let k = 0; k < sprays; k++) {
    const l = limbs[k % limbs.length], b = 6.283 * r(), w = 2 * r() - 1, ring = Math.sqrt(1 - w * w), out = l.reach * (0.45 + 0.55 * Math.sqrt(r()));
    const p = l.at.clone().add(new THREE.Vector3(Math.cos(b) * ring, w * 0.85, Math.sin(b) * ring).multiplyScalar(out)); // in a unit ball
    const far = Math.hypot(p.x, p.y, p.z);
    if (far > 0.97) p.multiplyScalar(0.97 / far);
    const size = (rich ? 0.19 : 0.31) * (0.8 + 0.5 * r()), at = new THREE.Vector3(p.x, mid + p.y * (half - size * 0.6), p.z);
    const face = p.clone().add(new THREE.Vector3(r() - 0.5, 0.35 + 0.5 * r(), r() - 0.5).multiplyScalar(0.9)).normalize();
    const s = new THREE.Vector3().crossVectors(face, new THREE.Vector3(0.1, 1, 0.2)).normalize(), t = new THREE.Vector3().crossVectors(face, s), spin = 6.283 * r();
    const s2 = s.clone().multiplyScalar(Math.cos(spin)).addScaledVector(t, Math.sin(spin)), t2 = t.clone().multiplyScalar(Math.cos(spin)).addScaledVector(s, -Math.sin(spin));
    // Lit mostly as one crown, a little by limb; darker inside and underneath.
    const inLimb = p.clone().sub(l.at).multiplyScalar(0.5 / l.reach);
    const normal = (q: V) => new THREE.Vector3(q.x, ((q.y - mid) / half) * 0.9 + 0.3, q.z).add(inLimb).normalize();
    const tone = l.tone * (0.85 + 0.3 * r()), shade = (q: V) => {
      const y = (q.y - mid) / half, deep = Math.hypot(q.x, q.z, y * 0.9);
      return tone * Math.max(0.16, Math.min(1.1, 0.16 + 0.66 * deep * deep + 0.24 * y + 0.12));
    };
    card(o, at, s2.multiplyScalar(size), t2.multiplyScalar(size), normal, LEAF, shade);
  }
  return o;
}

/** The eight shapes, 1 m tall with a 1 m crown radius. */
export function treeShapes(rich: boolean): THREE.BufferGeometry[] {
  return SHAPES.map((kind, k) => {
    const o = kind === "conifer" ? conifer(11 + k, rich) : kind === "oak" ? broadleaf(31 + k, PROPORTION.oak, 0.02, rich) : kind === "maple" ? broadleaf(41 + k, PROPORTION.maple, 0.12, rich) : broadleaf(51 + k, PROPORTION.aspen, 0.3, rich);
    for (let i = 1; i < o.pos.length; i += 3) o.pos[i] /= PROPORTION[kind];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(o.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(o.normal, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(o.uv, 2));
    g.setAttribute("aTone", new THREE.Float32BufferAttribute(o.tone, 2));
    return g;
  });
}

/** Small bumps from a picture, whichever way the card or trunk runs. `at` is the spot as seen from the camera, negated. */
export const BUMP = /* glsl */ `
vec3 bumped(sampler2D map, vec2 uv, vec3 at, vec3 n, float strong) {
  vec3 bump = texture2D(map, uv).xyz * 2.0 - 1.0, px = dFdx(at), py = dFdy(at);
  vec2 ux = dFdx(uv), uy = dFdy(uv);
  vec3 perpX = cross(py, n), perpY = cross(n, px), T = perpX * ux.x + perpY * uy.x, B = perpX * ux.y + perpY * uy.y;
  float big = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  vec3 r = normalize(n - strong * (T * bump.x - B * bump.y) * big);
  return dot(r, r) > 0.5 ? r : n;
}`;

/** Flat pictures of every shape from four heights, for trees further off: shade, leaf or wood; and which way it faces.
 * `tone` is the shader's sum for one spot, from `t`, the leaf picture there, and `vTone`. With `twigs` the leafy trees are bare: light,
 * twig or bark, and snow, as solid as the twigs are there. */
export function photograph(renderer: THREE.WebGLRenderer, set: { shape: THREE.BufferGeometry; leaf: THREE.Texture; bumps?: THREE.Texture; tone?: string }[], cell: number, lift = 0, twigs?: { map: THREE.Texture; cells: [number, number] }): { tone: THREE.WebGLRenderTarget; facing: THREE.WebGLRenderTarget } {
  const w = cell * SHAPES.length, h = cell * TILTS.length, scene = new THREE.Scene();
  const old = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear };
  const still = new THREE.ShaderMaterial({ uniforms: { uOf: { value: null as THREE.Texture | null } }, depthTest: false, depthWrite: false, toneMapped: false, vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }", fragmentShader: "uniform sampler2D uOf; void main() { gl_FragColor = texelFetch(uOf, ivec2(gl_FragCoord.xy), 0); }" }), copy = new FullScreenQuad(still);
  const used: THREE.Material[] = []; // let go of together: shapes share their drawing code as long as one still has it
  const shoot = (facing: boolean) => {
    const target = new THREE.WebGLRenderTarget(w, h, { samples: 4 });
    renderer.setRenderTarget(target);
    renderer.setClearColor(0, 0);
    renderer.autoClear = false;
    renderer.clear();
    set.forEach(({ shape, leaf, bumps, tone }, i) => {
      const bare = !!twigs && SHAPES[i] !== "conifer", facing_ = `${bumps ? "bumped(uBumps, vUv, vAt, normalize(vN), 1.4)" : "normalize(vN)"} * 0.5 + 0.5`;
      const up = "smoothstep(0.35, 0.75, (vec4(normalize(vN), 0.0) * viewMatrix).y)";
      // Twigs go over the wood in a pass of their own, letting what's behind them through.
      const passes = (bare ? [0, 1] : [-1]).map((pass) => new THREE.ShaderMaterial({
        side: THREE.DoubleSide, uniforms: { uLeaf: { value: leaf }, uBumps: { value: bumps ?? null }, uTwig: { value: twigs?.map ?? null } },
        ...(pass === 1 ? { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } : {}),
        vertexShader: `attribute vec2 aTone; varying vec2 vUv, vTone; varying vec3 vN, vAt; void main() { vAt = -(viewMatrix * modelMatrix * vec4(position, 1.0)).xyz; vUv = uv; vTone = aTone; vN = mat3(viewMatrix) * normalize(normal + vec3(0.0, ${lift.toFixed(2)}, 0.0)); gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform sampler2D uLeaf, uBumps, uTwig; varying vec2 vUv, vTone; varying vec3 vN, vAt; ${bumps ? BUMP : ""} void main() {
          ${pass === 1 ? `if (vTone.y < 0.5) discard;
          vec4 t = texture2D(uTwig, vUv * vec2(${twigs!.cells.map((v) => (v / 2).toFixed(4)).join(", ")})); // already multiplied by its alpha
          gl_FragColor = vec4(${facing ? "(normalize(vN) * 0.5 + 0.5) * t.a" : "t.r * (0.5 + 0.5 * vTone.x), t.a - t.g, t.g"}, t.a);` : `${pass === 0 ? "if (vTone.y > 0.5) discard;" : ""}
          vec4 t = texture2D(uLeaf, vUv); if (t.a < 0.4) discard;
          gl_FragColor = ${facing ? `vec4(${facing_}, 1.0)` : pass === 0 ? `vec4(dot(t.rgb, vec3(0.33)) * vTone.x, 0.0, ${up}, 1.0)` : tone ?? "vec4(t.r * vTone.x, vTone.y, 0.0, 1.0)"};`} }`,
      }));
      TILTS.forEach((deg, j) => {
        const e = THREE.MathUtils.degToRad(deg), P = PROPORTION[SHAPES[i]], hh = (P * Math.cos(e) + 2 * FRAME * Math.sin(e)) / 2;
        const cam = new THREE.OrthographicCamera(-FRAME, FRAME, hh, -hh, 0.1, 40), meshes = passes.map((m, order) => Object.assign(new THREE.Mesh(shape, m), { renderOrder: order }));
        cam.position.set(0, P / 2 + 20 * Math.sin(e), 20 * Math.cos(e));
        cam.lookAt(0, P / 2, 0);
        for (const m of meshes) m.scale.y = P;
        scene.clear();
        scene.add(...meshes);
        target.viewport.set(i * cell, j * cell, cell, cell);
        target.scissor.set(i * cell, j * cell, cell, cell);
        target.scissorTest = true;
        renderer.setRenderTarget(target);
        renderer.render(scene, cam);
      });
      used.push(...passes);
    });
    // What smoothing the edges takes is eight times the picture, so keep only a copy of the picture.
    const kept = new THREE.WebGLRenderTarget(w, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    kept.texture.anisotropy = 4;
    still.uniforms.uOf.value = target.texture;
    renderer.setRenderTarget(kept);
    copy.render(renderer);
    target.dispose();
    return kept;
  };
  const out = { tone: shoot(false), facing: shoot(true) };
  for (const m of [...used, still]) m.dispose();
  copy.dispose();
  renderer.setRenderTarget(old.target);
  renderer.setClearColor(old.clear, old.alpha);
  renderer.autoClear = old.auto;
  return out;
}
