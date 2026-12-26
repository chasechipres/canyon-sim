// Signs over places on the ground, always the same size on screen, so they're seen from far away and through trees.
import * as THREE from "three";

export class Signs {
  readonly mesh = new THREE.Group();
  private readonly look: THREE.SpriteMaterial;

  constructor(color: string, text: string) {
    const c = document.createElement("canvas"), g = c.getContext("2d")!;
    c.width = 64;
    c.height = 84;
    g.beginPath();
    g.moveTo(32, 82);
    g.arc(32, 32, 27, Math.PI * 0.8, Math.PI * 0.2);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = g.fillStyle = "#fff";
    g.stroke();
    g.font = "700 40px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 32, 33);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    this.look = new THREE.SpriteMaterial({ map, depthTest: false, sizeAttenuation: false, fog: false, toneMapped: false });
  }
  /** Where they stand, in the scene. */
  set(at: [number, number, number][]) {
    const { children } = this.mesh;
    while (children.length < at.length) {
      const s = new THREE.Sprite(this.look);
      s.center.set(0.5, 0);
      s.scale.set(0.026, 0.034, 1);
      s.renderOrder = 10;
      this.mesh.add(s);
    }
    children.forEach((s, k) => {
      s.visible = k < at.length;
      if (s.visible) s.position.set(...at[k]);
    });
  }
  dispose() {
    this.look.map!.dispose();
    this.look.dispose();
  }
}
