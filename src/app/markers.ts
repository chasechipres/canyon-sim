// Pins for tags and fire starts, always the same size on screen.
import * as THREE from "three";
import { TAG_KINDS } from "../map/scenario.ts";
import type { App } from "./state.ts";

const made = new Map<string, THREE.SpriteMaterial>();
function pin(color: string, text: string): THREE.SpriteMaterial {
  const key = color + text;
  let m = made.get(key);
  if (!m) {
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 84;
    const g = c.getContext("2d")!;
    g.beginPath();
    g.moveTo(32, 82);
    g.arc(32, 32, 27, Math.PI * 0.8, Math.PI * 0.2);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = "#fffaf0";
    g.stroke();
    g.fillStyle = "#17130f";
    g.font = "700 32px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 32, 34);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    made.set(key, (m = new THREE.SpriteMaterial({ map, depthTest: false, sizeAttenuation: false, fog: false, toneMapped: false })));
  }
  return m;
}

export function drawPins(app: App) {
  const { view } = app, { size, cell } = app.land.info;
  view.markers.clear();
  const put = (x: number, z: number, m: THREE.SpriteMaterial, big: number) => {
    const s = new THREE.Sprite(m);
    s.position.set(x, view.terrain.heightAt(x, z) + 2, z);
    s.center.set(0.5, 0);
    s.scale.set(big, big * 1.31, 1);
    s.renderOrder = 10;
    view.markers.add(s);
  };
  for (const t of app.tags) put(t.x - size / 2, size / 2 - t.y, pin(TAG_KINDS[t.kind].color, TAG_KINDS[t.kind].short), 0.03);
  for (const s of app.session.spec.starts) put((s.col + 0.5) * cell - size / 2, (s.row + 0.5) * cell - size / 2, pin("#ff8a3c", "▲"), 0.024);
}
