// Puts the Blender aspens and conifers on the map in place of today's, using everything the forest already knows: where
// each tree stands, its height, crown, colour, season, snow and fire. Oak stays as it is. Three levels: a full tree
// close by, a simple one further out, then the same flat pictures as today, taken from the full tree.
import * as THREE from "three";
import { disposeOwn } from "../scene/terrain.ts";
import type { Forest } from "../scene/trees.ts";
import { FRAME, LEAF_PX, PROPORTION, SHAPES, TILTS, leafTexture, treeShapes } from "../scene/treeModels.ts";
import { shapes, texture, type Pictures } from "./assets.ts";

/** The parts of Forest this swaps. They're private there; this is a trial, so it reaches in instead of changing it. */
interface Inner {
  near: THREE.Mesh[];
  group: THREE.Group;
  nearest: number;
  farMat: THREE.Material;
  farShade: THREE.Material;
  stale: boolean;
  gather(p: THREE.Vector3): void;
}
const SHARED = ["position", "normal", "uv", "_tone"];
const NAMES = ["conifer0", "conifer1", null, null, "aspen0", "aspen1"];
/** Height over crown radius the models were built at, which sets how their flat pictures are framed. */
const TALL: Record<string, number> = { conifer: PROPORTION.conifer, oak: PROPORTION.oak, aspen: PROPORTION.aspen };

/** How the picture's grey turns into light and shade: a power, then a gain. */
const DEEP = { aspen: [2, 1.75], conifer: [1.5, 3.6] } as const;

interface Kind {
  atlas: THREE.Texture;
  facing: THREE.Texture;
}

/** Colour, edges and light for the new trees, laid over today's tree shader. */
function dress(mat: THREE.Material, base: THREE.Material, kind: Kind, key: string, smooth: boolean) {
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (s, r) => {
    base.onBeforeCompile(s, r);
    s.uniforms.uLeaf = { value: kind.atlas };
    s.uniforms.uTurned = { value: kind.facing };
    if (mat instanceof THREE.MeshDepthMaterial) {
      s.vertexShader = s.vertexShader.replace("attribute vec2 aTone;", "attribute vec2 _tone;\n#define aTone _tone");
      return;
    }
    s.vertexShader = s.vertexShader.replace("attribute vec2 aTone;", "attribute vec2 _tone;\n#define aTone _tone");
    s.fragmentShader = s.fragmentShader
      .replaceAll(`vec2(${LEAF_PX.join(".0, ")}.0)`, "vec2(textureSize(uLeaf, 0))")
      .replace("uniform sampler2D uLeaf;", "uniform sampler2D uLeaf, uTurned;")
      .replace(/if \(pic\.a \* [^;]*discard;/, `
// Keep crowns full as the picture shrinks with distance, and let the edge of a leaf be partly clear.
float edge = pic.a * (1.0 + 0.25 * small);
${smooth ? "edge = mix(clamp((edge - 0.45) / max(fwidth(edge), 0.0001) + 0.5, 0.0, 1.0), smoothstep(0.12, uSolid, edge), clamp(small, 0.0, 1.0));\nif (edge < 0.05) discard;\ndiffuseColor.a = edge;" : "if (edge < 0.45) discard;"}
bool wood = vTone.y < 0.5;
float shaded = clamp(vTone.x, 0.0, 1.25); // on slivers thinner than a pixel the card's shade can run far past its ends
vec3 flat_ = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
if (!wood && !(abs(dot(flat_, normalize(vViewPosition))) > 0.16 + 0.12 * pic.b)) discard; // a card seen edge-on is only a streak
if (!wood) pic.r = pow(pic.r, uDeep.x) * uDeep.y;`)
      .replace("vec2 tone = vec2(pic.r * vTone.x, vTone.y);", "vec2 tone = vec2(pic.r * shaded, vTone.y);")
      // Bark has its own colour; twigs among the leaves are brown; each leaf is a little different.
      .replace("vec3 leafy = mix(vBark, vLeaf * (0.4 + 1.9 * tone.x), tone.y);", `
vec3 ownLeaf = vLeaf * mix(vec3(0.72, 0.92, 0.55), vec3(1.02, 1.06, 0.55), pic.b);
vec3 leafy = wood ? pow(pic.rgb, vec3(2.2)) * shaded * 1.3 : mix(vec3(0.16, 0.12, 0.085) * (0.3 + tone.x), ownLeaf * (0.05 + 2.4 * tone.x), smoothstep(0.2, 0.6, pic.g));`)
      .replace("vec3 nonPerturbedNormal = normal;", `vec3 nonPerturbedNormal = normal;
{
  // Small bumps from the picture, whichever way the card or trunk runs.
  vec3 bump = texture2D(uTurned, vPic).xyz * 2.0 - 1.0, px = dFdx(vViewPosition), py = dFdy(vViewPosition);
  vec2 ux = dFdx(vPic), uy = dFdy(vPic);
  vec3 perpX = cross(py, normal), perpY = cross(normal, px), T = perpX * ux.x + perpY * uy.x, B = perpX * ux.y + perpY * uy.y;
  float big = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  normal = normalize(normal * 1.0 - (T * bump.x - B * bump.y) * big * (wood ? 1.0 : 1.25));
  if (!(dot(normal, normal) > 0.5)) normal = nonPerturbedNormal;
}`)
      .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>
// Sun through the leaves: thin leaves glow yellow-green when lit from behind, and pass light on to their neighbours.
if (!wood) {
  reflectedLight.indirectDiffuse *= 1.35;
  float behind = pow(saturate(0.35 - 0.65 * dot(normal, directLight.direction)), 1.3) * (1.0 - vFire.z);
  reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * uGlow * behind * RECIPROCAL_PI;
}`)
      .replace("void main() {", "uniform vec3 uGlow;\nuniform vec2 uDeep;\nuniform float uSolid;\nvoid main() {");
    const aspen = key.includes("aspen");
    s.uniforms.uGlow = { value: aspen ? new THREE.Vector3(0.42, 0.56, 0.3) : new THREE.Vector3(0.4, 0.45, 0.25) };
    s.uniforms.uDeep = { value: new THREE.Vector2(...(aspen ? DEEP.aspen : DEEP.conifer)) };
    s.uniforms.uSolid = { value: aspen ? 0.62 : 0.85 };
  };
}

/** Flat pictures of all six shapes from four heights: tone, leaf share and colour change; and which way each part faces. */
function photograph(renderer: THREE.WebGLRenderer, set: { shape: THREE.BufferGeometry; map: THREE.Texture; ours: readonly [number, number] | null }[], cell: number) {
  const w = cell * SHAPES.length, h = cell * TILTS.length;
  const old = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear };
  const shoot = (facing: boolean) => {
    const target = new THREE.WebGLRenderTarget(w, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, samples: 4 });
    target.texture.anisotropy = 4;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0, 0);
    renderer.autoClear = false;
    renderer.clear();
    set.forEach(({ shape, map, ours }, i) => {
      const mat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, uniforms: { uLeaf: { value: map } },
        vertexShader: `attribute vec2 ${ours ? "_tone" : "aTone"}; varying vec2 vUv, vTone; varying vec3 vN; void main() { vUv = uv; vTone = ${ours ? "_tone" : "aTone"}; vN = mat3(viewMatrix) * normalize(normal + vec3(0.0, ${ours ? "0.25" : "0.0"}, 0.0)); gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform sampler2D uLeaf; varying vec2 vUv, vTone; varying vec3 vN; void main() {
          vec4 t = texture2D(uLeaf, vUv); if (t.a < 0.4) discard;
          gl_FragColor = ${facing ? "vec4(normalize(vN) * 0.5 + 0.5, 1.0)" : ours ? `vec4(vTone.y < 0.5 ? dot(t.rgb, vec3(0.33)) * vTone.x : (0.05 + ${(2.4 * ours[1]).toFixed(2)} * pow(t.r, ${ours[0].toFixed(2)}) * 1.15 * pow(vTone.x, 2.0) - 0.4) / 1.9, vTone.y * smoothstep(0.2, 0.6, t.g), 1.0, 1.0)` : "vec4(t.r * vTone.x, vTone.y, 0.0, 1.0)"}; }`,
      });
      TILTS.forEach((deg, j) => {
        const e = THREE.MathUtils.degToRad(deg), P = TALL[SHAPES[i]], hh = (P * Math.cos(e) + 2 * FRAME * Math.sin(e)) / 2;
        const cam = new THREE.OrthographicCamera(-FRAME, FRAME, hh, -hh, 0.1, 40), scene = new THREE.Scene(), mesh = new THREE.Mesh(shape, mat);
        cam.position.set(0, P / 2 + 20 * Math.sin(e), 20 * Math.cos(e));
        cam.lookAt(0, P / 2, 0);
        mesh.scale.y = P;
        scene.add(mesh);
        target.viewport.set(i * cell, j * cell, cell, cell);
        target.scissor.set(i * cell, j * cell, cell, cell);
        target.scissorTest = true;
        renderer.setRenderTarget(target);
        renderer.render(scene, cam);
      });
      mat.dispose();
    });
    return target.texture;
  };
  const out = { tone: shoot(false), facing: shoot(true) };
  renderer.setRenderTarget(old.target);
  renderer.setClearColor(old.clear, old.alpha);
  renderer.autoClear = old.auto;
  return out;
}

export interface TreeCount {
  full: number;
  simple: number;
  triangles: number;
}

/** Swap the trees. Returns how to turn them on and off, and what's being drawn. */
export async function blenderTrees(forest: Forest, renderer: THREE.WebGLRenderer, light: boolean, from: Pictures): Promise<{ show: (on: boolean) => void; count: () => TreeCount }> {
  const inner = forest as unknown as Inner;
  const small = light ? 1024 : undefined; // a quarter of the graphics memory on phones
  const [aspen, conifer] = await Promise.all(["aspen", "conifer"].map(async (n) => {
    const [set, atlas, facing] = await Promise.all([shapes(from, `${n}.glb`), texture(from, `${n}.webp`, small), texture(from, `${n}-facing.webp`, small)]);
    return { set, atlas, facing };
  }));
  const kinds = { aspen, conifer };
  /** How far the full tree is used, m. Past it, the simple one takes over until the flat pictures do. */
  const FULL = light ? 22 : 45;
  const old = inner.near.slice(), oldGather = inner.gather.bind(forest), oldNear = old[0].material as THREE.Material, oldShade = old[0].customDepthMaterial!;
  const today = treeShapes(true), leaf = leafTexture();

  const mats = Object.fromEntries((["aspen", "conifer"] as const).map((k) => {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide, alphaToCoverage: true });
    const shade = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
    dress(mat, oldNear, kinds[k], `blender ${k}`, true);
    dress(shade, oldShade, kinds[k], `blender ${k} shade`, false);
    return [k, { mat, shade }];
  }));
  const group = new THREE.Group();
  inner.group.add(group);
  const slots = NAMES.map((name) => {
    if (!name) return null;
    const k = SHAPES[NAMES.indexOf(name)] as "aspen" | "conifer";
    return (["near", "mid"] as const).map((level) => {
      const shape = kinds[k].set.get(`${name}-${level}`);
      if (!shape) throw new Error(`${name}-${level} isn't in the model file`);
      const g = new THREE.InstancedBufferGeometry();
      g.index = shape.index;
      for (const a of SHARED) g.setAttribute(a, shape.getAttribute(a));
      const mesh = new THREE.Mesh(g, mats[k].mat);
      mesh.customDepthMaterial = mats[k].shade;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.visible = false;
      group.add(mesh);
      return mesh;
    });
  });

  const cell = light ? 128 : 256;
  const pics = photograph(renderer, NAMES.map((name, i) => {
    if (!name) return { shape: today[i], map: leaf, ours: null };
    const k = SHAPES[i] as "aspen" | "conifer";
    return { shape: kinds[k].set.get(`${name}-near`)!, map: kinds[k].atlas, ours: DEEP[k] };
  }), cell);
  const far = [inner.farMat, inner.farShade].map((mat) => {
    const next = mat.clone(), before = mat.onBeforeCompile;
    next.customProgramCacheKey = () => `blender ${mat.type}`;
    next.onBeforeCompile = (s, r) => {
      before(s, r);
      s.uniforms.uTone = { value: pics.tone };
      if (s.uniforms.uFacing) s.uniforms.uFacing = { value: pics.facing };
      s.fragmentShader = s.fragmentShader.replace("vec3 leafy = mix(vBark,", "float ours = pic.b / pic.a;\nvec3 leafy = mix(vBark * mix(1.0, 1.3 * tone.x, ours),")
        .replace("vLeaf * (0.4 + 1.9 * tone.x), tone.y);", "vLeaf * mix(vec3(1.0), vec3(0.88, 0.95, 0.72), ours) * (0.4 + 1.9 * tone.x), tone.y);")
        .replace("#include <lights_fragment_begin>", "#include <lights_fragment_begin>\nfloat behind = pow(saturate(0.35 - 0.65 * dot(normal, directLight.direction)), 1.3) * (1.0 - vFire.z) * tone.y * ours;\nreflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(0.17, 0.2, 0.12) * behind * RECIPROCAL_PI;\nreflectedLight.indirectDiffuse *= 1.0 + 0.15 * ours;");
    };
    return next;
  });

  const shared = NAMES.map((name, i) => !name ? null : (["near", "mid"] as const).map((level) => kinds[SHAPES[i] as "aspen" | "conifer"].set.get(`${name}-${level}`)!));

  let on = false;
  const counts = { full: 0, simple: 0, triangles: 0 };
  /** Share out the trees today's code picked: full ones close by, simple ones past that. */
  const share = (p: THREE.Vector3) => {
    counts.full = counts.simple = counts.triangles = 0;
    slots.forEach((pair, k) => {
      if (!pair) return;
      const src = old[k].geometry as THREE.InstancedBufferGeometry, n = src.instanceCount;
      old[k].visible = false;
      const [at, tint, form] = ["aAt", "aTint", "aShape"].map((a) => src.getAttribute(a) as THREE.BufferAttribute | undefined);
      const lists: number[][] = [[], []];
      if (at) for (let i = 0; i < n; i++) lists[Math.hypot(at.getX(i) - p.x, at.getY(i) + at.getW(i) / 2 - p.y, at.getZ(i) - p.z) < FULL ? 0 : 1].push(i);
      pair.forEach((mesh, level) => {
        const g = mesh.geometry as THREE.InstancedBufferGeometry, list = lists[level];
        mesh.visible = list.length > 0;
        g.instanceCount = list.length;
        if (!list.length) return;
        if (list.length > ((g.getAttribute("aAt") as THREE.BufferAttribute | undefined)?.count ?? 0)) {
          const room = Math.ceil(list.length * 1.4) + 20;
          // Freed first, or three.js would keep drawing only as many as fitted before.
          const shape = shared[k]![level];
          disposeOwn(g, SHARED);
          g.index = shape.index;
          for (const a of SHARED) g.setAttribute(a, shape.getAttribute(a));
          g.setAttribute("aAt", new THREE.InstancedBufferAttribute(new Float32Array(4 * room), 4));
          g.setAttribute("aTint", new THREE.InstancedBufferAttribute(new Uint8Array(4 * room), 4, true));
          g.setAttribute("aShape", new THREE.InstancedBufferAttribute(new Float32Array(2 * room), 2));
        }
        const [a, t, f] = ["aAt", "aTint", "aShape"].map((name) => g.getAttribute(name) as THREE.BufferAttribute);
        list.forEach((i, j) => {
          a.array.set(at!.array.subarray(4 * i, 4 * i + 4) as never, 4 * j);
          t.array.set(tint!.array.subarray(4 * i, 4 * i + 4) as never, 4 * j);
          f.array.set(form!.array.subarray(2 * i, 2 * i + 2) as never, 2 * j);
        });
        a.needsUpdate = t.needsUpdate = f.needsUpdate = true;
        counts[level ? "simple" : "full"] += list.length;
        counts.triangles += (list.length * g.index!.count) / 3;
      });
    });
  };
  inner.gather = (p) => {
    oldGather(p);
    if (on) share(p);
  };
  const flats = () => {
    for (const o of inner.group.children) if (o instanceof THREE.Mesh && (o.material === inner.farMat || o.material === far[0])) {
      o.material = on ? far[0] : inner.farMat;
      o.customDepthMaterial = on ? far[1] : inner.farShade;
    }
  };
  const grown = forest.onGrown;
  forest.onGrown = () => {
    flats();
    grown();
  };
  return {
    show: (yes) => {
      on = yes;
      group.visible = yes;
      flats();
      inner.stale = true;
      grown();
    },
    count: () => {
      if (on) return { ...counts };
      let full = 0, triangles = 0;
      slots.forEach((pair, k) => {
        if (!pair) return;
        const n = (old[k].geometry as THREE.InstancedBufferGeometry).instanceCount;
        full += n;
        triangles += (n * old[k].geometry.getAttribute("position").count) / 3;
      });
      return { full, simple: 0, triangles };
    },
  };
}
