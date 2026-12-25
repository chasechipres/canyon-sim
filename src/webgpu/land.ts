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

/** Pictures the land's colours may be old, while nothing moves: they only say about how bright it is there. */
const COLOURS_LAST = 20;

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

  /** For a phone: draw the land on its canvas for good, and hand over a small picture of its colours and distances, `w` by
   * `h`, only when it's another one. Safari copies a whole canvas through the page's memory each time one is handed to
   * WebGPU, which takes a phone longer than drawing it. */
  handOver(w: number, h: number, take: (both: Uint8Array<ArrayBuffer>) => void) {
    (this.thin ??= new Thin(this.s)).draw(w, h, take);
  }
  private thin: Thin | null = null;

  /** The app's own sun, sky and haze. */
  light(): Light {
    const { sky } = this.s, { fill, toSun, fog } = sky, c = (q: THREE.Color, k: number): [number, number, number] => [q.r * k, q.g * k, q.b * k];
    return { toSun: toSun.toArray(), sun: c(sky.smokeSun(), 1), sky: c(fill.color, fill.intensity), bounce: c(fill.groundColor, fill.intensity), haze: c(fog.color, 1), hazeK: fog.density };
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
    this.thin?.end();
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      t.depthTexture?.dispose();
      t.depthTexture = null;
      t.dispose();
    }
  }
}

const FLAT = "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }";

/** The land, drawn once with its distances, then put on the canvas as it is and, much smaller, into a picture that's read back. */
class Thin {
  private readonly full: THREE.WebGLRenderTarget;
  private readonly small = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly flat = new THREE.Scene();
  private readonly still = new THREE.Camera();
  private readonly size = new THREE.Vector2();
  private readonly show = new THREE.ShaderMaterial({
    uniforms: { uLand: { value: null as THREE.Texture | null } }, depthTest: false, depthWrite: false, toneMapped: false, vertexShader: FLAT,
    fragmentShader: "uniform sampler2D uLand; void main() { gl_FragColor = vec4(texelFetch(uLand, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }",
  });
  private readonly pack = new THREE.ShaderMaterial({
    uniforms: { uLand: { value: null as THREE.Texture | null }, uDepth: { value: null as THREE.Texture | null }, uSize: { value: new THREE.Vector2() }, uNear: { value: 1 }, uFar: { value: 1 } },
    depthTest: false, depthWrite: false, toneMapped: false, vertexShader: FLAT,
    // Colours below, distances above. Both upside down, as WebGPU counts rows from the top.
    fragmentShader: `uniform sampler2D uLand; uniform highp sampler2D uDepth; uniform highp vec2 uSize; uniform highp float uNear, uFar;
      void main() {
        highp vec2 p = gl_FragCoord.xy;
        bool far = p.y > uSize.y;
        if (far) p.y -= uSize.y;
        highp vec2 uv = vec2(p.x, uSize.y - p.y) / uSize;
        if (!far) {
          highp vec2 q = 0.25 / uSize;
          gl_FragColor = vec4((texture2D(uLand, uv + q).rgb + texture2D(uLand, uv - q).rgb + texture2D(uLand, uv + vec2(q.x, -q.y)).rgb + texture2D(uLand, uv + vec2(-q.x, q.y)).rgb) / 4.0, 1.0);
          return;
        }
        highp float d = texelFetch(uDepth, ivec2(uv * vec2(textureSize(uDepth, 0))), 0).r;
        highp float z = uNear * uFar / (uFar - d * (uFar - uNear));
        highp float v = d >= 1.0 ? 16777215.0 : floor(min(z / ${FAR.toFixed(1)}, 1.0) * 16777214.0);
        gl_FragColor = vec4(floor(v / 65536.0), floor(mod(v, 65536.0) / 256.0), mod(v, 256.0), 255.0) / 255.0;
      }`,
  });
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private both = new Uint8Array(0);
  /** The camera and size the last small picture was for, and how many pictures ago. */
  private was = "";
  private age = 0;

  constructor(private readonly s: Stage) {
    // Drawn as if it were the screen: the same colours from the same shaders, so none has to be made again for it.
    this.full = new THREE.WebGLRenderTarget(1, 1, { samples: 4, colorSpace: THREE.SRGBColorSpace, internalFormat: "RGBA8", depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
    Object.assign(this.full, { isXRRenderTarget: true });
    const wide = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(wide, this.show);
    this.quad.frustumCulled = false;
    this.flat.add(this.quad);
  }
  draw(w: number, h: number, take: (both: Uint8Array<ArrayBuffer>) => void) {
    const { renderer: r, scene, camera: cam } = this.s, { full, small, size } = this;
    r.getDrawingBufferSize(size);
    if (full.width !== size.x || full.height !== size.y) full.setSize(size.x, size.y);
    r.setRenderTarget(full);
    r.render(scene, cam);
    const now = [w, h, ...cam.matrixWorld.elements, ...cam.projectionMatrix.elements].join();
    if (now !== this.was || ++this.age > COLOURS_LAST) {
      this.was = now;
      this.age = 0;
      if (small.width !== w || small.height !== 2 * h) {
        small.setSize(w, 2 * h);
        this.both = new Uint8Array(8 * w * h);
      }
      const u = this.pack.uniforms;
      u.uLand.value = full.texture;
      u.uDepth.value = full.depthTexture;
      u.uSize.value.set(w, h);
      u.uNear.value = cam.near;
      u.uFar.value = cam.far;
      this.quad.material = this.pack;
      r.setRenderTarget(small);
      r.render(this.flat, this.still);
      r.readRenderTargetPixels(small, 0, 0, w, 2 * h, this.both);
      take(this.both);
    }
    this.show.uniforms.uLand.value = full.texture;
    this.quad.material = this.show;
    r.setRenderTarget(null);
    r.render(this.flat, this.still);
  }
  end() {
    this.full.depthTexture?.dispose();
    for (const it of [this.full, this.small, this.show, this.pack, this.quad.geometry]) it.dispose();
  }
}
