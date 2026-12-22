// Sagebrush and grass around the camera. The lidar can't tell single plants this low apart, so where each one stands is
// a guess, led by the photo: shrubs where it's darker or greener than its surroundings, grass elsewhere, nothing on roads
// and bare dirt. Their colours are the photo's. For looks only: the fire works from the measured cover.
import * as THREE from "three";
import { FIRE_GLSL, SEASON_GLSL, type FireMap, type Season } from "./fireGlsl.ts";
import type { Terrain } from "./terrain.ts";

/** Repeatable per-spot dice, 0..1. */
const dice = (x: number, y: number, k: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(k, 2147483629);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Sprigs on the left half, grass blades on the right. */
function sprigs(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d")!, r = (k: number) => dice(k, 5, 1), grey = (v: number) => `rgb(${v | 0},${v | 0},${v | 0})`;
  g.lineCap = "round";
  for (let k = 0; k < 60; k++) {
    // Stems fan up from the foot, with small leaves along the outer half.
    const a = -Math.PI / 2 + (r(k) - 0.5) * 2.5, l = 120 + 110 * r(k + 100), x0 = 128 + 14 * (r(k + 200) - 0.5);
    g.strokeStyle = grey(70);
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x0, 254);
    g.lineTo(x0 + Math.cos(a) * l * 0.95, 254 + Math.sin(a) * l * 0.95);
    g.stroke();
    for (let q = 0; q < 16; q++) {
      const t = 0.35 + 0.63 * (q / 16), n = k * 16 + q;
      g.fillStyle = grey(110 + 60 * t + 70 * r(n + 300));
      g.beginPath();
      g.ellipse(Math.min(250, Math.max(6, x0 + Math.cos(a) * l * t + 13 * (r(n + 1500) - 0.5))), 254 + Math.sin(a) * l * t + 13 * (r(n + 2700) - 0.5), 6, 3, a + (r(n + 3900) - 0.5) * 2, 0, 6.283);
      g.fill();
    }
  }
  for (let k = 0; k < 75; k++) {
    const x = 268 + 232 * r(k + 6000), lean = 60 * (r(k + 6100) - 0.5), top = 250 - (90 + 150 * r(k + 6200));
    g.strokeStyle = grey(120 + 120 * r(k + 6300));
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(x, 256);
    g.quadraticCurveTo(x, (256 + top) / 2, Math.min(508, Math.max(260, x + lean)), top);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.anisotropy = 4;
  return t;
}

/** Upright cards crossing at the foot, 1 m wide and tall. */
function clump(cards: number, u0: number, lean: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], normal: number[] = [];
  for (let k = 0; k < cards; k++) {
    const a = (k * Math.PI) / cards, x = Math.cos(a) * 0.5, z = Math.sin(a) * 0.5, tip = lean * (k % 2 ? 1 : -1);
    for (const [s, t] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) {
      const px = s * x - t * z * tip, pz = s * z + t * x * tip, n = new THREE.Vector3(px * 0.7, 0.75, pz * 0.7).normalize();
      pos.push(px, t, pz);
      uv.push(u0 + 0.25 + s * 0.245, 1 - t);
      normal.push(n.x, n.y, n.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  return g;
}

export class Brush {
  readonly group = new THREE.Group();
  private readonly kinds: { mesh: THREE.InstancedMesh; tint: THREE.InstancedBufferAttribute }[];
  private readonly reach: number;
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private stale = true;

  constructor(private readonly terrain: Terrain, fire: FireMap, season: Season, light: boolean) {
    this.reach = light ? 55 : 110;
    const map = sprigs(), eye = { value: this.last }, reach = { value: this.reach };
    const mat = new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, fire.uniforms, season, { uSprig: { value: map }, uEye: eye, uReach: reach, uSnow: terrain.uniforms.uSnow });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>\nattribute vec3 aTint;\nuniform vec3 uEye;\nuniform float uReach;\nvarying vec3 vTint;\nvarying vec4 vFire;\nvarying vec2 vPic;${FIRE_GLSL}${SEASON_GLSL}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
vec3 foot = instanceMatrix[3].xyz;
vFire = fireCell(ivec2((foot.xz / uSize + 0.5) * uCells));
transformed *= (1.0 - smoothstep(uReach * 0.65, uReach * 0.95, distance(foot.xz, uEye.xz))) * (1.0 - 0.75 * vFire.z);
vTint = season(pow(aTint, vec3(2.2)));
vPic = uv;`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D uSprig;\nuniform float uSnow;\nvarying vec3 vTint;\nvarying vec4 vFire;\nvarying vec2 vPic;")
        .replace("#include <map_fragment>", `
vec4 pic = texture2D(uSprig, vPic);
vec2 dx = dFdx(vPic * vec2(512.0, 256.0)), dy = dFdy(vPic * vec2(512.0, 256.0));
if (pic.a * (1.0 + 0.45 * max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))))) < 0.4) discard;
diffuseColor.rgb = vTint * (0.45 + 1.15 * pic.r) * (0.6 + 0.55 * (1.0 - vPic.y));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.97), uSnow * smoothstep(0.7, 0.2, vPic.y));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.026, 0.023), vFire.z * 0.95);`)
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;")
        .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += vec3(1.0, 0.4, 0.08) * vFire.x * (0.5 + 2.0 * vFire.y);");
    };
    this.kinds = [clump(light ? 3 : 5, 0, 0.12), clump(light ? 2 : 3, 0.5, 0.2)].map((g, k) => {
      const most = (light ? [1500, 2500] : [6000, 14000])[k], mesh = new THREE.InstancedMesh(g, mat, most), tint = new THREE.InstancedBufferAttribute(new Uint8Array(3 * most), 3, true);
      g.setAttribute("aTint", tint);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      return { mesh, tint };
    });
  }

  /** Finer ground or a finer photo arrived. */
  again() {
    this.stale = true;
  }

  update(p: THREE.Vector3) {
    if (!this.stale && Math.hypot(p.x - this.last.x, p.z - this.last.z) < this.reach * 0.12) return;
    this.stale = false;
    this.last.copy(p);
    const near = p.y - this.terrain.heightAt(p.x, p.z) < this.reach, half = this.terrain.size / 2 - 2, m = new THREE.Matrix4();
    this.kinds.forEach(({ mesh, tint }, k) => {
      const step = k ? 1.25 : 1.6, R = this.reach, most = mesh.instanceMatrix.count, rgb = [0, 0, 0], soft = [0, 0, 0];
      let n = 0;
      if (near) for (let j = Math.ceil((p.z - R) / step); j * step < p.z + R && n < most; j++) for (let i = Math.ceil((p.x - R) / step); i * step < p.x + R && n < most; i++) {
        const x = (i + 0.9 * (dice(i, j, 10 + k) - 0.5)) * step, z = (j + 0.9 * (dice(i, j, 20 + k) - 0.5)) * step;
        if (Math.hypot(x - p.x, z - p.z) > R || Math.abs(x) > half || Math.abs(z) > half) continue;
        if (!this.terrain.photoAt(x, z, rgb, soft)) continue;
        const own = dice(i, j, 30 + k), light = rgb[0] + rgb[1] + rgb[2], around = soft[0] + soft[1] + soft[2], green = rgb[1] - rgb[2] - 0.08 * light;
        if (rgb[0] - rgb[2] < 14 && rgb[1] - rgb[2] < 14 && light > 210 || light > 560) continue; // road, roof, gravel or rock
        let size;
        if (k === 0) {
          const chance = (around - light) / 110 + green / 90 - 0.06;
          if (own > chance) continue;
          size = 0.55 + 0.75 * dice(i, j, 40);
        } else {
          if (light > 520 || own > 0.75) continue; // bare dirt
          size = 0.22 + 0.33 * dice(i, j, 41);
        }
        const a = own * 40, wide = size * (k ? 1.5 : 1.35), c = Math.cos(a) * wide, s = Math.sin(a) * wide;
        m.set(c, 0, s, x, 0, size, 0, this.terrain.heightAt(x, z) - 0.05, -s, 0, c, z, 0, 0, 0, 1);
        mesh.setMatrixAt(n, m);
        const lift = 0.9 + 0.25 * dice(i, j, 50);
        for (let q = 0; q < 3; q++) tint.array[3 * n + q] = Math.min(255, (0.5 * rgb[q] + 0.5 * soft[q]) * lift);
        n++;
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = tint.needsUpdate = true;
    });
  }
}
