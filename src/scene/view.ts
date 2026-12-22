// The whole picture: canyon, sky, trees, homes and fire. Knows nothing about tools or panels.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { loadAround, loadGround, loadPhoto, loadTrees, type FirstLook } from "../map/load.ts";
import { flameLength } from "../sim/crown.ts";
import type { Frame, WindField } from "../sim/messages.ts";
import { NEVER } from "../sim/messages.ts";
import { sunPosition, type Weather } from "../sim/weather.ts";
import { Buildings } from "./buildings.ts";
import { FireMap } from "./fireGlsl.ts";
import { Sky } from "./sky.ts";
import { Breeze, Plume, WindLines, type Flame } from "./smoke.ts";
import { createSurroundings } from "./surroundings.ts";
import { Terrain } from "./terrain.ts";
import { Forest } from "./trees.ts";

export class View {
  readonly terrain: Terrain;
  readonly buildings: Buildings;
  readonly controls: OrbitControls;
  readonly camera: THREE.PerspectiveCamera;
  readonly canvas: HTMLCanvasElement;
  readonly markers = new THREE.Group();
  /** Simple shapes and small shadows, for phones and slow computers. */
  readonly light: boolean;
  /** Every frame, with seconds since the last. */
  onFrame: (dt: number) => void = () => {};
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly composer: EffectComposer | null;
  private readonly fire: FireMap;
  private readonly sky: Sky;
  private readonly plume: Plume;
  private readonly breeze: Breeze;
  private readonly wind: WindLines;
  private forest: Forest | null = null;
  private frame: Frame | null = null;
  private flames: Flame[] = [];
  private flamesAt = -1;
  private now = 0;
  private pace = 0;
  private warm = false;
  private readonly meta: FirstLook["meta"];
  private flight: { from: THREE.Vector3; to: THREE.Vector3; aimFrom: THREE.Vector3; aimTo: THREE.Vector3; t: number } | null = null;
  /** Share of full sharpness, lowered while frames are slow. */
  private sharp = 1;
  private slow = 0;
  private readonly home: { at: THREE.Vector3; aim: THREE.Vector3 };

  constructor(host: HTMLElement, first: FirstLook, light: boolean) {
    this.light = light;
    this.meta = first.meta;
    const { size_m: S, grid } = first.meta;
    this.renderer = new THREE.WebGLRenderer({ antialias: light, powerPreference: "high-performance" });
    const r = this.renderer;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.canvas = r.domElement;
    host.appendChild(this.canvas);

    this.camera = new THREE.PerspectiveCamera(40, 1, 8, 40000);
    this.controls = new OrbitControls(this.camera, this.canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.09, maxPolarAngle: Math.PI * 0.485, minDistance: 40, maxDistance: 9000, screenSpacePanning: false, zoomToCursor: true });

    this.fire = new FireMap(grid.px, S);
    this.terrain = new Terrain(first.ground, first.photo, S, light ? 499 : 999, this.fire);
    this.buildings = new Buildings(first.features.buildings, this.terrain, this.fire.uniforms);
    this.sky = new Sky(S, light ? 2048 : 4096);
    this.scene.fog = this.sky.fog;
    this.plume = new Plume(light);
    this.breeze = new Breeze(S);
    this.wind = new WindLines(light ? 700 : 1800);
    this.scene.add(this.sky.dome, this.sky.sun, this.sky.sun.target, this.sky.fill, this.terrain.group, this.buildings.mesh, this.wind.lines, this.plume.group, this.markers);

    if (light) this.composer = null;
    else {
      this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.55, 1.0));
      this.composer.addPass(new OutputPass());
    }

    // Start above the mouth of the canyon, looking over the homes.
    let hx = 0, hy = 0;
    for (const b of first.features.buildings) {
      hx += b.ring[0][0] / first.features.buildings.length;
      hy += b.ring[0][1] / first.features.buildings.length;
    }
    const aim = new THREE.Vector3(hx - S / 2, 0, S / 2 - hy);
    aim.y = this.terrain.heightAt(aim.x, aim.z);
    this.home = { aim, at: new THREE.Vector3(aim.x - 1550, aim.y + 1600, aim.z + 2900) };
    this.camera.position.copy(this.home.at);
    this.controls.target.copy(aim);
    this.setTime(new Date(), 0);
    this.resize();
    addEventListener("resize", () => this.resize());
    const clock = new THREE.Timer();
    this.loop = () => {
      clock.update();
      this.draw(Math.min(0.06, clock.getDelta()));
    };
    r.setAnimationLoop(this.loop);
  }
  private readonly loop: () => void;
  /** Stop drawing over and over, for taking pictures on a machine with no graphics card. */
  hold(on: boolean) {
    this.renderer.setAnimationLoop(on ? null : this.loop);
  }
  /** Draw one picture now. */
  still() {
    this.draw(0.03);
  }

  /** Fetch the fine detail. Each part appears as it arrives; one that fails leaves the simple version in place. */
  async sharpen(told: (what: string) => void): Promise<void> {
    const part = async <T>(what: string, get: Promise<T>, use: (v: T) => void) => {
      try {
        use(await get);
        this.sky.sun.shadow.needsUpdate = true;
      } catch (e) {
        console.warn(`${what} didn't load: ${(e as Error).message}`);
        told(`${what} didn't load. Showing a simpler view.`);
      }
    };
    await Promise.all([
      part("The hills around", loadAround(this.meta), (a) => this.scene.add(createSurroundings(a.ground, a.photo, this.meta.around.size_m, this.meta.size_m, this.terrain.uniforms, this.light ? 255 : 383))),
      part("The detailed ground", loadGround(this.meta), (g) => {
        this.terrain.setGround(g);
        this.forest?.settle(this.terrain);
      }),
      part("The detailed photo", loadPhoto(), (p) => this.terrain.setPhoto(p)),
      part("The trees", loadTrees(), (t) => {
        this.forest = new Forest(t, this.terrain, this.fire, this.light);
        this.scene.add(this.forest.group);
      }),
    ]);
  }

  setTime(date: Date, cloud: number) {
    const { elevation, azimuth } = sunPosition(date, this.meta.center.lat, this.meta.center.lon);
    this.sky.set(elevation, azimuth, cloud);
    // Oak and maple green up in May and turn from mid September.
    const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400e3;
    this.terrain.uniforms.uSummer.value = THREE.MathUtils.smoothstep(day, 125, 145) * (1 - THREE.MathUtils.smoothstep(day, 252, 275));
    this.plume.shade.uSun.value.copy(this.sky.sun.color).multiplyScalar(0.25 + 0.28 * this.sky.sun.intensity);
    this.plume.shade.uAir.value.copy(this.sky.fill.color).multiplyScalar(0.12 + 0.5 * this.sky.fill.intensity);
  }
  setWeather(w: Weather) {
    this.terrain.uniforms.uSnow.value = Math.min(1, w.snowDepth / 0.12);
    this.terrain.uniforms.uWet.value = Math.min(1, w.rain);
  }

  setFrame(f: Frame) {
    this.frame = f;
    this.fire.set(f);
    this.buildings.setBurning(f.structLit);
    this.flamesAt = -1;
  }
  setWind(w: WindField) {
    this.breeze.set(w.m, w.field, w.speed, w.toward);
  }
  set windShown(on: boolean) {
    this.wind.show(on, this.breeze, this.terrain);
  }

  /** The moment to show, seconds into the fire, and how fast it's playing (0 = paused, 1 = usual). */
  setMoment(t: number, pace: number) {
    const jumped = t < this.now || t > this.now + 900;
    this.now = this.fire.uniforms.uNow.value = t;
    this.pace = pace;
    if (jumped) this.warm = true;
    if (!this.frame || (this.flamesAt >= 0 && Math.abs(t - this.flamesAt) < 20)) return;
    this.flamesAt = t;
    const { lit, look, box } = this.frame, cell = this.meta.grid.cell_m, S = this.meta.size_m;
    this.flames = [];
    for (let i = 0; i < lit.length; i++) {
      if (lit[i] > t || t - lit[i] > look[4 * i + 1] * 8) continue;
      const x = (box.c + (i % box.w) + 0.5) * cell - S / 2, z = (box.r + ((i / box.w) | 0) + 0.5) * cell - S / 2;
      const kw = 100 * (2 ** (look[4 * i] / 25.5) - 1);
      this.flames.push({ x, z, y: this.terrain.heightAt(x, z), tall: Math.min(45, flameLength(kw, look[4 * i + 3] / 85)) });
    }
    this.frame.structLit.forEach((at, k) => {
      if (at >= NEVER || t < at + 200 || t > at + 4200 || k >= this.buildings.count) return; // tagged sheds have no model
      const c = this.buildings.center(k);
      for (let q = 0; q < 3; q++) this.flames.push({ x: c[0], z: c[1], y: this.terrain.heightAt(c[0], c[1]) + 4, tall: 9 });
    });
  }

  /** After a jump in time, run the smoke for a while unseen so the sky already has its plume. */
  fillSky() {
    this.warm = false;
    this.plume.clear();
    for (let k = 0; k < 90; k++) this.plume.update(0.12, this.flames, this.breeze, this.terrain, 1);
  }

  burst(x: number, z: number) {
    this.plume.burst(x, this.terrain.heightAt(x, z), z);
  }

  /** The spot on the ground under a point on the screen. */
  pick(px: number, py: number): THREE.Vector3 | null {
    const b = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((px - b.left) / b.width) * 2 - 1, 1 - ((py - b.top) / b.height) * 2), this.camera);
    return this.terrain.hit(ray.ray);
  }
  /** Where a world point is on the screen, or null if behind the camera. */
  project(p: THREE.Vector3): [number, number] | null {
    const v = p.clone().project(this.camera), b = this.canvas.getBoundingClientRect();
    return v.z > 1 ? null : [b.left + ((v.x + 1) / 2) * b.width, b.top + ((1 - v.y) / 2) * b.height];
  }

  flyHome() {
    this.flyTo(this.home.at, this.home.aim);
  }
  /** Look at a spot from a given distance, keeping the current direction. */
  lookAt(x: number, z: number, distance: number) {
    const aim = new THREE.Vector3(x, this.terrain.heightAt(x, z), z);
    const back = this.camera.position.clone().sub(this.controls.target).setY(0).normalize().multiplyScalar(distance * 0.8);
    this.flyTo(aim.clone().add(back).setY(aim.y + distance * 0.55), aim);
  }
  flyTo(at: THREE.Vector3, aim: THREE.Vector3, now = false) {
    if (now) {
      this.camera.position.copy(at);
      this.controls.target.copy(aim);
      this.flight = null;
      return;
    }
    this.flight = { from: this.camera.position.clone(), to: at.clone(), aimFrom: this.controls.target.clone(), aimTo: aim.clone(), t: 0 };
  }
  stopFlight() {
    this.flight = null;
  }

  private resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.light ? 1.5 : 2) * this.sharp);
    this.renderer.setSize(w, h);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    // Tall phone screens would otherwise see a thin slice.
    this.camera.fov = w < h ? 55 : 40;
    this.camera.updateProjectionMatrix();
    this.plume.resize(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  /** Trade sharpness for smoothness on slow machines: a step down after a second or so below 25 frames a second. */
  private pacing(dt: number) {
    this.slow = dt > 0.04 ? this.slow + dt : Math.max(0, this.slow - 2 * dt);
    if (this.slow < 1.2 || this.sharp <= 0.5) return;
    this.slow = 0;
    this.sharp = Math.max(0.5, this.sharp - 0.17);
    this.resize();
  }

  private draw(dt: number) {
    if (document.body.dataset.sharp && !document.hidden) this.pacing(dt);
    this.onFrame(dt);
    this.fire.uniforms.uTime.value += dt;
    if (this.flight) {
      const f = this.flight;
      f.t = Math.min(1, f.t + dt / 1.4);
      const e = f.t * f.t * (3 - 2 * f.t);
      this.camera.position.lerpVectors(f.from, f.to, e);
      this.controls.target.lerpVectors(f.aimFrom, f.aimTo, e);
      if (f.t >= 1) this.flight = null;
    }
    this.controls.update();
    const p = this.camera.position, half = this.meta.size_m / 2;
    if (Math.abs(p.x) < half && Math.abs(p.z) < half) p.y = Math.max(p.y, this.terrain.heightAt(p.x, p.z) + 14);
    this.forest?.update(p);
    if (this.warm) this.fillSky();
    this.plume.update(dt * (this.pace > 0 ? 1 : 0.25), this.flames, this.breeze, this.terrain, this.pace);
    this.wind.update(dt, this.breeze, this.terrain);
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }
}
