// Buildings from the map footprints, extruded to their height and set on the ground. Each one changes colour
// with its state: fine, threatened, burning (glowing), destroyed.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { MapData } from "../map/data.ts";
import type { Terrain } from "./terrain.ts";

export interface Buildings {
  mesh: THREE.Mesh | null;
  setStates(states: Uint8Array, hardened: Set<number>, t: number): void;
  /** Index of the building under a world point, or -1. */
  pick(x: number, z: number): number;
}

const ROOF = new THREE.Color(0.55, 0.5, 0.46);
const HARD = new THREE.Color(0.35, 0.55, 0.75);
const THREAT = new THREE.Color(0.95, 0.75, 0.2);
const BURNT = new THREE.Color(0.05, 0.045, 0.04);

export function createBuildings(data: MapData, terrain: Terrain): Buildings {
  const S = data.meta.size_m;
  const geos: THREE.BufferGeometry[] = [];
  const ranges: [number, number][] = [];
  const centers: [number, number, number][] = [];
  let v = 0;
  for (const b of data.features.buildings) {
    const pts = b.ring.map(([x, y]) => new THREE.Vector2(x - S / 2, y - S / 2)); // x east, y north
    if (pts.length < 3) {
      ranges.push([v, v]);
      centers.push([0, 0, 0]);
      continue;
    }
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const shape = new THREE.Shape(pts);
    const g = new THREE.ExtrudeGeometry(shape, { depth: b.height + 2, bevelEnabled: false });
    // Shape is in x/y (north up); stand it up along +y. Rotating -90 degrees about x sends north to -z.
    g.rotateX(-Math.PI / 2);
    let ground = Infinity;
    for (const p of pts) ground = Math.min(ground, terrain.heightAt(p.x, -p.y));
    g.translate(0, ground - 2, 0);
    const n = g.getAttribute("position").count;
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("glow", new THREE.BufferAttribute(new Float32Array(n), 1));
    geos.push(g.index ? g.toNonIndexed() : g);
    const cnt = geos[geos.length - 1].getAttribute("position").count;
    ranges.push([v, v + cnt]);
    v += cnt;
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const cz = -pts.reduce((a, p) => a + p.y, 0) / pts.length;
    centers.push([cx, cz, Math.sqrt(b.area) * 0.75 + 4]);
  }
  if (!geos.length) return { mesh: null, setStates() {}, pick: () => -1 };
  const geo = mergeGeometries(geos, false)!;
  const color = geo.getAttribute("color") as THREE.BufferAttribute;
  const glow = geo.getAttribute("glow") as THREE.BufferAttribute;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float glow;\nvarying float vGlow;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlow = glow;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vGlow;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.35, 0.06) * vGlow * 4.0;");
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const paint = (k: number, c: THREE.Color, gl: number) => {
    const [a, b] = ranges[k];
    for (let i = a; i < b; i++) {
      color.setXYZ(i, c.r, c.g, c.b);
      glow.setX(i, gl);
    }
  };
  data.features.buildings.forEach((_, k) => paint(k, ROOF, 0));
  color.needsUpdate = true;

  return {
    mesh,
    setStates(states, hardened, t) {
      data.features.buildings.forEach((_, k) => {
        const s = states[k] ?? 0;
        if (s === 3) paint(k, BURNT, 0);
        else if (s === 2) paint(k, BURNT, 0.6 + 0.4 * Math.sin(t * 9 + k));
        else if (s === 1) paint(k, THREAT, 0.15);
        else paint(k, hardened.has(k) ? HARD : ROOF, 0);
      });
      color.needsUpdate = true;
      glow.needsUpdate = true;
    },
    pick(x, z) {
      let best = -1, bd = Infinity;
      centers.forEach(([cx, cz, r], k) => {
        const d = Math.hypot(cx - x, cz - z);
        if (d < r && d < bd) {
          bd = d;
          best = k;
        }
      });
      return best;
    },
  };
}
