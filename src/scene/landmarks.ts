// Roads as lines and homes as dots, to pick them out from far away. Made when the layers panel first shows them.
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import type { View } from "./view.ts";

const LIFT = 5, STRETCH = 30;

/** Every road of the squares that have loaded, laid on the ground. */
export class RoadLines {
  private readonly line: LineSegments2;
  private readonly dark: LineSegments2;
  private readonly mats: LineMaterial[];
  constructor(private readonly view: View) {
    const mat = (color: number, linewidth: number) => new LineMaterial({ color, linewidth, transparent: true, depthWrite: false, toneMapped: false });
    this.mats = [mat(0x191613, 5), mat(0xf6efdf, 2.5)];
    [this.dark, this.line] = this.mats.map((m, k) => {
      const l = new LineSegments2(new LineSegmentsGeometry(), m);
      l.renderOrder = 1 + k;
      l.frustumCulled = false;
      view.drawn.add(l);
      return l;
    });
    this.again();
  }
  again() {
    const at: number[] = [], { terrain, buildings } = this.view;
    const up = (x: number, z: number) => [x, terrain.heightAt(x, z) + LIFT, z];
    for (const { line } of buildings.roads()) for (let k = 1; k < line.length; k++) {
      const [ax, az] = line[k - 1], [bx, bz] = line[k], n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / STRETCH));
      for (let q = 0; q < n; q++) at.push(...up(ax + ((bx - ax) * q) / n, az + ((bz - az) * q) / n), ...up(ax + ((bx - ax) * (q + 1)) / n, az + ((bz - az) * (q + 1)) / n));
    }
    if (!at.length) return;
    this.line.geometry.dispose();
    this.line.geometry = this.dark.geometry = new LineSegmentsGeometry().setPositions(at);
  }
  set fade(v: number) {
    this.mats.forEach((m, k) => (m.opacity = v * (k ? 1 : 0.55)));
    this.line.visible = this.dark.visible = v > 0;
  }
}

/** A dot over each home, the same size however far away. */
export class HomeDots {
  private readonly points: THREE.Points;
  private readonly mat: THREE.ShaderMaterial;
  constructor(private readonly view: View) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uFade: { value: 1 }, uPx: { value: 9 * Math.min(2, devicePixelRatio) } }, transparent: true, depthWrite: false, depthTest: false,
      vertexShader: "attribute vec3 tint; varying vec3 vTint; uniform float uPx; void main() { vTint = tint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uPx; }",
      fragmentShader: "varying vec3 vTint; uniform float uFade; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.86, r); if (a < 0.02) discard; gl_FragColor = vec4(mix(vTint, vec3(0.06, 0.05, 0.05), smoothstep(0.62, 0.72, r)), a * uFade); }",
    });
    this.points = new THREE.Points(new THREE.BufferGeometry(), this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 9;
    view.drawn.add(this.points);
  }
  /** Where the homes are, x and z in the world. */
  place(list: [number, number][]) {
    const pos = new Float32Array(3 * list.length);
    list.forEach(([x, z], k) => pos.set([x, this.view.terrain.heightAt(x, z) + 7, z], 3 * k));
    this.points.geometry.dispose();
    const g = (this.points.geometry = new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("tint", new THREE.BufferAttribute(new Float32Array(3 * list.length), 3));
  }
  /** A colour for each, in the same order. */
  paint(colours: Iterable<readonly number[]>) {
    const tint = this.points.geometry.getAttribute("tint"), a = tint.array;
    let k = 0;
    for (const c of colours) for (const v of c) a[k++] = v / 255;
    tint.needsUpdate = true;
  }
  set fade(v: number) {
    this.mat.uniforms.uFade.value = v;
    this.points.visible = v > 0;
  }
}
