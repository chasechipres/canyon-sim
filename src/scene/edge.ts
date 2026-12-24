// The edge of what a real fire burned, as a line on the ground. It's drawn twice: plainly where it can be seen, and faintly
// through hills and trees, so its shape can always be followed.
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import type { Terrain } from "./terrain.ts";

const COLOR = 0x6fd8ff, LIFT = 7;

export class RealEdge {
  readonly group = new THREE.Group();
  private geometry: LineSegmentsGeometry | null = null;
  private readonly plain = new LineMaterial({ color: COLOR, linewidth: 3.5, transparent: true, depthWrite: false, toneMapped: false });
  private readonly faint = new LineMaterial({ color: COLOR, linewidth: 2.5, transparent: true, opacity: 0.38, depthTest: false, depthWrite: false, toneMapped: false });

  constructor(scene: THREE.Scene, private readonly terrain: Terrain, private readonly rings: [number, number][][]) {
    this.again();
    scene.add(this.group);
  }
  end() {
    this.group.removeFromParent();
    this.geometry?.dispose();
    this.plain.dispose();
    this.faint.dispose();
  }
  /** Lay it on the ground anew: finer ground may have arrived. */
  again() {
    this.group.clear();
    this.geometry?.dispose();
    const at: number[] = [];
    for (const ring of this.rings) {
      const up = ring.map(([x, z]) => [x, this.terrain.heightAt(x, z) + LIFT, z]);
      up.forEach((p, i) => at.push(...p, ...up[(i + 1) % up.length]));
    }
    this.geometry = new LineSegmentsGeometry().setPositions(at);
    for (const [k, m] of [this.faint, this.plain].entries()) {
      const line = new LineSegments2(this.geometry, m);
      line.renderOrder = 8 + k; // after the smoke, before the pins
      this.group.add(line);
    }
  }
}
