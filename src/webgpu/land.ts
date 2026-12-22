// The land as today's app draws it, handed over as two flat pictures: its colours, and how far away each pixel is. This is
// what lets the new smoke stand behind ridges and trees without rewriting anything the app already draws.
import * as THREE from "three";
import type { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import type { View } from "../scene/view.ts";
import type { WindField } from "../sim/messages.ts";
import type { Eye, Light, Place } from "./smoke3d.ts";

/** Distances are packed into 24 bits as a share of this many metres. */
export const FAR = 40000;

/** The parts of the view this test borrows. The view keeps them to itself; nothing in it is changed. */
interface Inside {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  composer: EffectComposer | null;
  plume: { group: THREE.Group };
  sky: { sun: THREE.DirectionalLight; fill: THREE.HemisphereLight; toSun: THREE.Vector3; fog: THREE.FogExp2 };
  draw(dt: number): void;
}

export class Land {
  readonly inside: Inside;
  /** Where the last picture was drawn, with its distances. Only the full-quality view draws into one; phones need their own. */
  private target = new THREE.WebGLRenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  private readonly pack: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly flat = new THREE.Scene();
  private readonly still = new THREE.Camera();
  private readonly size = new THREE.Vector2();

  constructor(private readonly view: View) {
    this.inside = view as unknown as Inside;
    const quad = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.pack = new THREE.Mesh(quad, new THREE.ShaderMaterial({
      uniforms: { uDepth: { value: this.target.depthTexture as THREE.Texture }, uNear: { value: 1 }, uFar: { value: 1 } }, depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `uniform highp sampler2D uDepth; uniform highp float uNear, uFar;
        void main() {
          highp float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
          highp float z = uNear * uFar / (uFar - d * (uFar - uNear));
          highp float v = d >= 1.0 ? 16777215.0 : floor(min(z / ${FAR.toFixed(1)}, 1.0) * 16777214.0);
          gl_FragColor = vec4(floor(v / 65536.0), floor(mod(v, 65536.0) / 256.0), mod(v, 256.0), 255.0) / 255.0;
        }`,
    }));
    const c = this.inside.composer;
    if (c) for (const t of [c.renderTarget1, c.renderTarget2]) {
      t.depthTexture = new THREE.DepthTexture(t.width, t.height, THREE.UnsignedIntType);
      t.dispose(); // made again, with its distances, when next drawn into
    }
    this.pack.frustumCulled = false;
    this.flat.add(this.pack);
  }

  /** One picture of everything, with or without today's smoke and flames. */
  picture(dt: number, withSmoke: boolean) {
    this.inside.plume.group.visible = withSmoke;
    if (this.inside.composer) this.target = this.inside.composer.readBuffer; // the one it's about to draw the land into
    this.inside.draw(dt);
  }

  /** Replace the picture on the canvas with packed distances. Call straight after a picture without today's smoke. */
  distances() {
    const { renderer: r, scene, composer } = this.inside, cam = this.view.camera;
    if (!composer) {
      r.getDrawingBufferSize(this.size);
      if (this.target.width !== this.size.x || this.target.height !== this.size.y) this.target.setSize(this.size.x, this.size.y);
      r.setRenderTarget(this.target);
      r.clear();
      r.render(scene, cam);
    }
    r.setRenderTarget(null);
    Object.assign(this.pack.material.uniforms, { uDepth: { value: this.target.depthTexture }, uNear: { value: cam.near }, uFar: { value: cam.far } });
    r.render(this.flat, this.still);
  }

  /** The app's own sun, sky and haze. */
  light(): Light {
    const { sun, fill, toSun, fog } = this.inside.sky, c = (q: THREE.Color, k: number): [number, number, number] => [q.r * k, q.g * k, q.b * k];
    return { toSun: toSun.toArray(), sun: c(sun.color, sun.intensity), sky: c(fill.color, fill.intensity), bounce: c(fill.groundColor, fill.intensity), haze: c(fog.color, 1), hazeK: fog.density };
  }
  eye(): Eye {
    const cam = this.view.camera, dir = new THREE.Vector3();
    cam.updateMatrixWorld();
    cam.getWorldDirection(dir);
    return { at: cam.position.toArray(), forward: dir.toArray(), toWorld: cam.matrixWorld.clone().multiply(cam.projectionMatrixInverse).elements, far: FAR };
  }
  /** The ground and the simulation's wind. Its field runs north, the picture runs south. */
  place(w: WindField): Place {
    const S = this.view.terrain.size, cell = (v: number) => Math.min(w.m - 1, Math.max(0, ((v / S + 0.5) * w.m) | 0));
    return {
      heightAt: (x, z) => this.view.terrain.heightAt(x, z),
      windAt: (x, z) => {
        const k = 2 * (cell(z) * w.m + cell(x));
        return [w.field[k], -w.field[k + 1]];
      },
      aloft: [Math.cos(w.toward) * w.speed, -Math.sin(w.toward) * w.speed],
      gust: Math.min(0.6, Math.max(0.08, 0.5 * (w.weather.windGust / Math.max(1, w.weather.windSpeed) - 1))),
      solar: w.weather.solar,
    };
  }
}
