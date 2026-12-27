// Bare branches for the leafy trees from November to May: a picture of twigs in place of each sprig of leaves, with a line of
// snow along the top of them. Drawn here, so there's nothing more to fetch. How they fork is made up.
import * as THREE from "three";

/** Repeatable dice. */
function dice(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let made: THREE.Texture | null = null;
/** Four sprigs of twigs, two by two, each growing up from the middle of its bottom edge. Red is how light it is and green how much
 * of it is snow. Its colours are multiplied by its alpha: the smaller versions of thin lines would turn dark otherwise. */
export function twigTexture(light: boolean): THREE.Texture {
  if (made) return made;
  const px = light ? 256 : 512, c = document.createElement("canvas");
  c.width = c.height = 2 * px;
  const g = c.getContext("2d", { willReadFrequently: true })!, r = dice(19), one = px / 256;
  g.lineCap = "round";
  const lines: [number, number, number, number, number, number][] = [];
  const grow = (x: number, y: number, way: number, long: number, wide: number, depth: number) => {
    const n = 5 + 2 * depth;
    for (let k = 0; k < n; k++) {
      const w = wide * (1 - (0.55 * k) / n), x1 = x + Math.cos(way) * (long / n), y1 = y + Math.sin(way) * (long / n);
      lines.push([x, y, x1, y1, w, 95 + 110 * r()]);
      [x, y] = [x1, y1];
      way += (r() - 0.5) * 0.42 + (-Math.PI / 2 - way) * 0.05; // crooked, and a little toward the light
      if (depth && k > 0 && r() < 0.93) grow(x, y, way + (k % 2 ? 1 : -1) * (0.45 + 0.55 * r()), long * (0.62 - (0.34 * k) / n) * (0.75 + 0.5 * r()), w * 0.62, depth - 1);
    }
  };
  for (let k = 0; k < 4; k++) {
    g.save();
    g.beginPath();
    g.rect((k & 1) * px, (k >> 1) * px, px, px);
    g.clip();
    g.translate((k & 1) * px, (k >> 1) * px);
    g.scale(one, one);
    lines.length = 0;
    grow(128, 254, -Math.PI / 2 + 0.25 * (r() - 0.5), 238, 5.2, 3);
    for (const [x0, y0, x1, y1, w, v] of lines) {
      g.strokeStyle = `rgb(${v | 0},0,0)`;
      g.lineWidth = Math.max(1.15, w);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    }
    // Snow lies on what's nearer level than upright.
    for (const [x0, y0, x1, y1, w] of lines) {
      const flat = Math.abs(x1 - x0) / (Math.hypot(x1 - x0, y1 - y0) || 1);
      if (flat < 0.42 || w < 0.9 || r() < 0.3) continue;
      g.strokeStyle = "rgb(235,255,0)";
      g.lineWidth = Math.max(1.1, w * 0.8) * (0.7 + 0.5 * flat);
      g.beginPath();
      g.moveTo(x0, y0 - 0.55 * w - 0.4);
      g.lineTo(x1, y1 - 0.55 * w - 0.4);
      g.stroke();
    }
    g.restore();
  }
  made = new THREE.CanvasTexture(c);
  made.flipY = false;
  made.premultiplyAlpha = true;
  made.anisotropy = 4;
  return made;
}

/** The twigs at a spot of a card, given where it is in the picture of leaves: \`cells\` is how many sprigs that has each way in a unit. */
export const TWIG_GLSL = /* glsl */ `
uniform sampler2D uTwig;
vec4 twig(vec2 at, vec2 cells, out float small) {
  vec2 p = at * cells * 0.5, px = vec2(textureSize(uTwig, 0)), dx = dFdx(p), dy = dFdy(p);
  small = max(0.0, 0.5 * log2(max(dot(dx * px, dx * px), dot(dy * px, dy * px))));
  vec4 t = textureGrad(uTwig, p, dx, dy);
  return vec4(t.rgb / max(t.a, 0.02), t.a);
}`;
