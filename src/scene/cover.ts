// What covers the ground close to the camera, as a small picture kept centred on it: roads, where the ground is packed
// and nothing grows, and the shade of tree crowns, where leaves gather. From the map's own roads and measured trees.
import * as THREE from "three";

export interface RoadLine {
  /** World x and z along the middle. */
  line: [number, number][];
  width: number;
  /** Certainly paved, going by its kind. The rest go by the photo's colour. */
  paved: boolean;
}

export class Cover {
  readonly texture: THREE.Texture;
  /** Middle of the picture in the world and half its side, m. */
  readonly uniforms: { uCover: { value: THREE.Texture }; uCoverAt: { value: THREE.Vector3 } };
  /** It was drawn again. */
  onDrawn: () => void = () => {};
  private readonly canvas = document.createElement("canvas");
  private readonly pen: CanvasRenderingContext2D;
  private pixels: Uint8ClampedArray | null = null;
  private stale = true;

  constructor(readonly half: number, readonly px: number, private readonly roads: () => Iterable<RoadLine>, private readonly crowns: (x: number, z: number, reach: number, each: (x: number, z: number, r: number) => void) => void) {
    this.canvas.width = this.canvas.height = px;
    this.pen = this.canvas.getContext("2d", { willReadFrequently: true })!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.flipY = false;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.uniforms = { uCover: { value: this.texture }, uCoverAt: { value: new THREE.Vector3(1e9, 0, half) } };
  }
  /** More roads or trees have loaded. */
  again() {
    this.stale = true;
  }

  update(eye: THREE.Vector3) {
    const at = this.uniforms.uCoverAt.value, { half, px, pen } = this;
    if (!this.stale && Math.hypot(eye.x - at.x, eye.z - at.y) < half * 0.15) return;
    this.stale = false;
    // Whole pixels, so nothing shimmers as the picture moves along.
    const size = (2 * half) / px, x0 = Math.round(eye.x / size) * size - half, z0 = Math.round(eye.z / size) * size - half;
    at.set(x0 + half, z0 + half, half);
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.globalCompositeOperation = "source-over";
    pen.fillStyle = "#000";
    pen.fillRect(0, 0, px, px);
    pen.setTransform(1 / size, 0, 0, 1 / size, -x0 / size, -z0 / size);
    pen.globalCompositeOperation = "lighter";
    pen.lineCap = pen.lineJoin = "round";
    pen.fillStyle = "#0000b0";
    this.crowns(at.x, at.y, half, (x, z, r) => {
      pen.beginPath();
      pen.arc(x, z, r * 0.95, 0, 6.2832);
      pen.fill();
    });
    for (const { line, width, paved } of this.roads()) {
      if (!line.some(([x, z]) => Math.abs(x - at.x) < half + 400 && Math.abs(z - at.y) < half + 400)) continue;
      pen.beginPath();
      line.forEach(([x, z], k) => (k ? pen.lineTo(x, z) : pen.moveTo(x, z)));
      // Two strokes, for a shoulder that fades out.
      for (const [wide, strength] of [[width + 1.6, 90], [width, 165]]) {
        pen.lineWidth = wide;
        pen.strokeStyle = `rgb(${strength},${paved ? strength : 0},0)`;
        pen.stroke();
      }
    }
    this.pixels = pen.getImageData(0, 0, px, px).data;
    this.texture.needsUpdate = true;
    this.onDrawn();
  }

  /** How much of a road there is at world x, z, 0..1. */
  road(x: number, z: number): number {
    const at = this.uniforms.uCoverAt.value, c = Math.floor(((x - at.x) / this.half + 1) * 0.5 * this.px), r = Math.floor(((z - at.y) / this.half + 1) * 0.5 * this.px);
    return this.pixels && c >= 0 && r >= 0 && c < this.px && r < this.px ? this.pixels[4 * (r * this.px + c)] / 255 : 0;
  }
}
