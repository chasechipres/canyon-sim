// The land as the app draws it with WebGL, handed over as two flat pictures: its colours, and how far away each pixel is.
// This is what lets the smoke stand behind ridges and trees without rewriting anything the app already draws.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import type { Buildings } from "../scene/buildings.ts";
import type { Sky } from "../scene/sky.ts";
import type { Breeze } from "../scene/smoke.ts";
import type { Terrain } from "../scene/terrain.ts";
import type { WindField } from "../sim/messages.ts";
import type { Eye, Light, Place } from "./smoke3d.ts";

/** Distances are packed into 24 bits as a share of this many metres. */
export const FAR = 40000;

/** The parts of the view the smoke needs. */
export interface Stage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Null where the view draws straight to the screen, as on phones. */
  composer: EffectComposer | null;
  sky: Sky;
  terrain: Terrain;
  breeze: Breeze;
  buildings: Buildings;
  /** Side of a fire cell, m. */
  cell: number;
}

export class Land {
  private readonly composer: EffectComposer;
  private readonly own: boolean;
  private readonly pack: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly flat = new THREE.Scene();
  private readonly still = new THREE.Camera();
  private readonly size = new THREE.Vector2();
  private readonly s: Stage;

  constructor(stage: Stage) {
    this.s = stage;
    this.own = !stage.composer;
    if (stage.composer) this.composer = stage.composer;
    else {
      // Without one, the land would have to be drawn twice: once for its colours and once for its distances.
      this.composer = new EffectComposer(stage.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
      this.composer.addPass(new RenderPass(stage.scene, stage.camera));
      this.composer.addPass(new OutputPass());
    }
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      t.depthTexture = new THREE.DepthTexture(t.width, t.height, THREE.UnsignedIntType);
      t.dispose(); // made again, with its distances, when next drawn into
    }
    const quad = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.pack = new THREE.Mesh(quad, new THREE.ShaderMaterial({
      uniforms: { uDepth: { value: null as THREE.Texture | null }, uNear: { value: 1 }, uFar: { value: 1 } }, depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `uniform highp sampler2D uDepth; uniform highp float uNear, uFar;
        void main() {
          highp float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
          highp float z = uNear * uFar / (uFar - d * (uFar - uNear));
          highp float v = d >= 1.0 ? 16777215.0 : floor(min(z / ${FAR.toFixed(1)}, 1.0) * 16777214.0);
          gl_FragColor = vec4(floor(v / 65536.0), floor(mod(v, 65536.0) / 256.0), mod(v, 256.0), 255.0) / 255.0;
        }`,
    }));
    this.pack.frustumCulled = false;
    this.flat.add(this.pack);
  }

  /** Draw the land on its canvas, then what `then` does with it, then its packed distances in its place. */
  picture(dt: number, then: () => void) {
    const { renderer: r, camera: cam } = this.s;
    r.getDrawingBufferSize(this.size);
    if (this.own && (this.composer.renderTarget1.width !== this.size.x || this.composer.renderTarget1.height !== this.size.y)) {
      this.composer.setPixelRatio(1);
      this.composer.setSize(this.size.x, this.size.y);
    }
    const land = this.composer.readBuffer; // the one it's about to draw the land into
    this.composer.render(dt);
    then();
    r.setRenderTarget(null);
    const u = this.pack.material.uniforms;
    u.uDepth.value = land.depthTexture;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    r.render(this.flat, this.still);
  }

  /** The app's own sun, sky and haze. */
  light(): Light {
    const { sun, fill, toSun, fog } = this.s.sky, c = (q: THREE.Color, k: number): [number, number, number] => [q.r * k, q.g * k, q.b * k];
    return { toSun: toSun.toArray(), sun: c(sun.color, sun.intensity), sky: c(fill.color, fill.intensity), bounce: c(fill.groundColor, fill.intensity), haze: c(fog.color, 1), hazeK: fog.density };
  }
  private readonly dir = new THREE.Vector3();
  private readonly toWorld = new THREE.Matrix4();
  eye(): Eye {
    const cam = this.s.camera;
    cam.updateMatrixWorld();
    cam.getWorldDirection(this.dir);
    return { at: cam.position.toArray(), forward: this.dir.toArray(), toWorld: this.toWorld.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse).elements, far: FAR };
  }
  /** The ground, and the simulation's wind over it. */
  place(w: WindField): Place {
    const { terrain, breeze } = this.s, out = new THREE.Vector2();
    return {
      heightAt: (x, z) => terrain.heightAt(x, z),
      windAt: (x, z) => breeze.at(x, z, 0, out).toArray(),
      aloft: [Math.cos(w.toward) * w.speed, -Math.sin(w.toward) * w.speed],
      gust: Math.min(0.6, Math.max(0.08, 0.5 * (w.weather.windGust / Math.max(1, w.weather.windSpeed) - 1))),
      solar: w.weather.solar,
    };
  }
  end() {
    this.pack.geometry.dispose();
    this.pack.material.dispose();
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      t.depthTexture?.dispose();
      t.depthTexture = null;
      t.dispose();
    }
  }
}
