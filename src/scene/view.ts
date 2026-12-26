// The whole picture: canyon, sky, trees, homes and fire. Knows nothing about tools or panels.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import type { Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { photoTexture, repaint, unpack } from "./picture.ts";
import { loadAround, loadRoofs, loadSquare, loadTile, loadTrees, type FirstLook } from "../map/load.ts";
import { infoOf } from "../map/window.ts";
import { flameLength } from "../sim/crown.ts";
import { FLAMES, after } from "../sim/frame.ts";
import type { Frame, WindField } from "../sim/messages.ts";
import { NEVER } from "../sim/messages.ts";
import { sunPosition, type Weather } from "../sim/weather.ts";
import { Brush } from "./brush.ts";
import { Buildings } from "./buildings.ts";
import { Cover } from "./cover.ts";
import type { Film, FilmParts } from "./film.ts";
import type { RealEdge } from "./edge.ts";
import { FireMap, makeSeason } from "./fireGlsl.ts";
import { groundDetail } from "./groundDetail.ts";
import type { Models, Pictures } from "./models.ts";
import type { Roadside } from "./roadside.ts";
import { Sky } from "./sky.ts";
import { Breeze, Plume, type Flame, type Where } from "./smoke.ts";
import { Drift } from "./drift.ts";
import { Flight } from "./flight.ts";
import { clear, natural, stand } from "./grip.ts";
import { Mouse } from "./mouse.ts";
import { Mover } from "./mover.ts";
import { createSurroundings } from "./surroundings.ts";
import { Terrain } from "./terrain.ts";
import { Touch } from "./touch.ts";
import { Forest } from "./trees.ts";
import type { Layer } from "../webgpu/layer.ts";

/** Draws the scene its own way. `hide` is what the usual picture has in the air, for lenses that see through it. */
export type Lens = (r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, fire: FireMap["uniforms"], hide: THREE.Object3D[], dt: number) => void;

type Drawn = Parameters<NonNullable<Parameters<THREE.WebGLRenderer["setOpaqueSort"]>[0]>>[0];
/** Which of two things to draw first. */
export const nearFirst = (a: Drawn, b: Drawn) =>
  a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || Number(a.object.frustumCulled) - Number(b.object.frustumCulled) || a.z - b.z || a.id - b.id;

export class View {
  readonly terrain: Terrain;
  readonly buildings: Buildings;
  /** Whoever moves around does it through this. */
  readonly controls: Mover;
  /** What the camera does while nobody does. */
  readonly drift: Drift;
  private readonly touch: Touch;
  private readonly mouse: Mouse;
  readonly camera: THREE.PerspectiveCamera;
  readonly canvas: HTMLCanvasElement;
  /** How close to the ground the camera may come, m. */
  eyeUp = 4;
  /** Draws the picture instead of the view, while there is one. */
  lens: Lens | null = null;
  /** Simple shapes and small shadows, for phones and slow computers. */
  readonly light: boolean;
  /** Every frame, with seconds since the last. */
  onFrame: (dt: number) => void = () => {};
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private composer: EffectComposer | null;
  /** What the composer does for the plain look. None on phones, which draw straight to the screen. */
  private readonly plainPasses: Pass[];
  private readonly fire: FireMap;
  readonly sky: Sky;
  private readonly plume: Plume;
  private readonly breeze: Breeze;
  readonly forest: Forest;
  private readonly brush: Brush;
  private readonly cover: Cover;
  private readonly season = makeSeason();
  private frame: Frame | null = null;
  private flames: Flame[] = [];
  private flamesAt = -1;
  private now = 0;
  /** The edge of a real fire, during a replay. */
  private edge: RealEdge | null = null;
  private pace = 0;
  private warm = false;
  private readonly meta: FirstLook["meta"];
  private flight: Flight | null = null;
  /** Share of full sharpness, lowered while frames are slow. */
  private sharp = 1;
  private slow = 0;
  /** Fuller smoke and flames, where the browser can draw them. Without it, or until it's here, `plume` does. */
  private layer: Layer | null = null;
  private lastWind: WindField | null = null;
  private at: FirstLook;
  /** The middle of the canyon: above its homes, looking up it. */
  private readonly middle: THREE.Vector3;

  constructor(host: HTMLElement, first: FirstLook, light: boolean) {
    this.light = light;
    this.meta = first.meta;
    this.at = first;
    const { size_m: S } = first.meta;
    this.renderer = new THREE.WebGLRenderer({ antialias: light, powerPreference: "high-performance" });
    const r = this.renderer;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    // Near to far, so what a hill or a tree hides costs nothing: three.js goes by material first, and every piece of ground
    // has its own. What always follows the camera, like the trees and homes close by, isn't culled, and comes before the rest.
    r.setOpaqueSort(nearFirst);
    this.canvas = r.domElement;
    this.canvas.addEventListener("webglcontextrestored", () => void repaint());
    host.appendChild(this.canvas);

    this.camera = new THREE.PerspectiveCamera(40, 1, 3, 40000);

    this.fire = new FireMap(infoOf(first.meta, first.window));
    this.terrain = new Terrain(first.meta, (l, x, y) => loadTile(first.meta, l, x, y), this.fire, this.season, light);
    this.controls = new Mover(this.canvas, this.camera, this.terrain, () => this.eyeUp, () => matchMedia("(prefers-reduced-motion: reduce)").matches);
    this.touch = new Touch(this.controls);
    this.mouse = new Mouse(this.controls);
    this.drift = new Drift(this);
    this.controls.onHand = () => {
      this.flight = null;
      this.drift.still();
    };
    this.controls.onFly = (to) => {
      if (to === "home") return this.flyHome();
      const { pose, reach } = this.controls, aim = stand(pose, pose.yaw, pose.pitch, -reach), at = stand(aim, to === "north" ? 0 : pose.yaw, to === "down" ? 1.55 : pose.pitch, reach);
      this.flyTo(new THREE.Vector3(at.x, at.y, at.z), new THREE.Vector3(aim.x, aim.y, aim.z));
    };
    const roofs = (q: string) => loadRoofs(q).catch(() => {
      this.onTrouble("Some roof shapes didn't load. Showing simpler ones.");
      return [];
    });
    this.buildings = new Buildings(first.meta, async (q) => {
      const [{ buildings, water, roads }, shapes] = await Promise.all([loadSquare(q), roofs(q)]);
      return { buildings, roads, water: water ?? [], roofs: shapes };
    }, this.terrain, this.fire.uniforms, light ? 4500 : 9000, light);
    this.forest = new Forest(r, first.meta, (x, y) => loadTrees(first.meta, x, y), (left, top, side, p) => this.terrain.sees(left, top, side, p), this.fire, this.season, this.terrain.uniforms, light);
    this.brush = new Brush(this.terrain, this.fire, this.season, light);
    this.cover = new Cover(light ? 100 : 170, light ? 256 : 512, () => this.buildings.roads(), (x, z, r, each) => this.forest.crowns(x, z, r, each));
    this.brush.road = (x, z) => this.cover.road(x, z);
    this.sky = new Sky(light ? 2048 : 4096);
    this.brush.onGrown = () => this.reshade();
    this.buildings.onBuilt = this.forest.onGrown = () => {
      this.reshade();
      this.cover.again();
    };
    this.buildings.onDressed = () => this.reshade();
    this.terrain.onRead = (where) => {
      this.roadside?.again(where);
      this.brush.again(where);
    };
    this.terrain.onSharper = (where) => {
      this.roadside?.again(where);
      this.reshade();
      this.brush.again(where);
      this.buildings.again(where);
      this.layer?.sharper();
      this.edge?.again();
    };
    this.scene.fog = this.sky.fog;
    this.plume = new Plume(light);
    this.breeze = new Breeze();
    this.scene.add(this.sky.dome, this.sky.sun, this.sky.sun.target, this.sky.fill, this.terrain.group, this.forest.group, this.brush.group, this.buildings.group, this.plume.group);

    if (light) this.composer = null;
    else {
      this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.55, 1.0));
      this.composer.addPass(new OutputPass());
    }
    this.plainPasses = this.composer?.passes ?? [];

    this.setWindow(first);

    this.middle = new THREE.Vector3(first.meta.focus[0] - S / 2, 0, S / 2 - first.meta.focus[1]);
    this.setTime(new Date(), 0);
    this.resize();
    addEventListener("resize", () => this.resize());
    const clock = new THREE.Timer();
    this.loop = () => {
      clock.update();
      this.draw(Math.min(0.06, clock.getDelta()));
    };
  }
  /** Fetch the first ground, then start drawing. */
  async begin(): Promise<void> {
    const { x, z } = this.middle;
    await this.terrain.begin(x, z);
    this.middle.y = this.terrain.heightAt(x, z);
    this.flyHome(true);
    this.renderer.setAnimationLoop(this.loop);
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
  /** Fetch everything the view from here needs, without drawing. */
  async arrive(): Promise<void> {
    for (let k = 0; k < 600; k++) {
      this.camera.lookAt(this.controls.target);
      this.terrain.update(this.camera);
      this.forest.update(this.camera.position);
      this.buildings.update(this.camera.position);
      this.plant(this.camera.position, 0);
      if (this.terrain.settled && this.forest.settled && this.buildings.settled) return;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error("the view never finished loading");
  }

  /** Something didn't load, in words for the person looking. */
  onTrouble: (what: string) => void = () => {};
  /** Fetch the hills around the map. */
  async sharpen(): Promise<void> {
    void this.lookAfar();
    try {
      const a = await loadAround(this.meta), { size_m: S, around } = this.meta;
      const mid = { x: around.center[0] - S / 2, z: S / 2 - around.center[1] };
      this.scene.add(createSurroundings(a.ground, photoTexture(await unpack(a.photo), a.photo), around.size_m, a.size, mid, this.terrain.edge, this.terrain.zero, this.terrain.uniforms.uSnow, this.season, this.light ? 255 : 383));
    } catch (e) {
      console.warn(`the hills around didn't load: ${(e as Error).message}`);
      this.onTrouble("The hills around the map didn't load.");
    }
  }

  private afar: typeof import("./afar.ts") | null = null;
  /** Clear light and fire from far away, and how far that is. */
  private async lookAfar() {
    try {
      this.afar = await import("./afar.ts");
      this.afar.clear(this.terrain, this.light);
    } catch {
      // It only adds to the look: the canyon works without it.
    }
  }

  /** Something new stands in the sun. */
  private reshade() {
    this.sky.sun.shadow.needsUpdate = true;
    if (this.wearing) this.film!.again();
  }
  private models: Promise<Models> | null = null;
  private detailed = false;
  /** Detailed plants, homes and ground were turned on or off, by hand or because drawing was too slow. */
  onDetail: (on: boolean) => void = () => {};
  get detail(): boolean {
    return this.detailed;
  }
  /** Show the Blender models in place of the simple shapes, fetching them the first time, or go back. */
  async setDetail(on: boolean, from?: Pictures): Promise<void> {
    if (on === this.detailed) return;
    this.detailed = on;
    if (on) try {
      const models = await (this.models ??= import("./models.ts").then((m) => m.loadModels(this.light, from ?? m.fromSite)));
      if (this.detailed) this.wear(models); // unless it was turned off again meanwhile
    } catch (e) {
      console.warn(`the detailed models didn't load: ${(e as Error).message}`);
      this.models = null;
      this.detailed = false;
      this.onTrouble("The detailed trees and homes didn't load. Showing simpler ones.");
    } else this.wear(null);
    this.onDetail(this.detailed);
  }
  /** Get ready to draw what's not been near yet. Only phones: they take longest over it. */
  async prepare(): Promise<void> {
    if (!this.light || this.wearing) return;
    const { ready } = await import("./ready.ts");
    await ready(this.renderer, this.scene, this.camera, this.sky.sun);
  }
  private wear(models: Models | null) {
    this.forest.detail(models);
    this.brush.detail(models?.brush ?? null);
    this.terrain.detail(models && groundDetail(models.ground, this.cover, this.light));
    this.buildings.detail(models, this.sky.uniforms);
    if (models && this.roadside) this.roadside.ground = models.ground;
    this.reshade();
  }

  /** Swap the simple smoke and flames for fuller ones, drawn with WebGPU. Changes nothing where that isn't there.
   * `insist` keeps them however slow it gets. */
  async fuller(insist = false): Promise<void> {
    if (this.layer) return;
    this.insist = insist;
    if (!navigator.gpu) return void (this.whySimple = "this browser has no WebGPU");
    try {
      const { startLayer } = await import("../webgpu/layer.ts");
      this.layer = await startLayer({ ...this.stage(), cell: this.meta.grid.cell_m }, this.light, (why) => this.simpler(why));
      this.whySimple = "";
      this.layer.setWindow(this.at.features.buildings, this.where);
      if (this.frame) this.layer.setFrame(this.frame);
      if (this.lastWind) this.layer.setWind(this.lastWind);
    } catch (e) {
      this.simpler((e as Error).message);
    }
  }
  private stage() {
    // On phones the composer is the film look's, and goes when that is turned off.
    const { renderer, scene, camera, sky, terrain, breeze, buildings } = this, composer = this.light ? null : this.composer;
    return { renderer, scene, camera, composer, sky, terrain, breeze, buildings };
  }
  private insist = false;
  /** Why the simple smoke is used, or nothing when the fuller one is ready. */
  whySimple = "it's still loading";
  /** How sharp the picture and the smoke are drawn now, as shares of full size. */
  get sharpness(): { picture: number; smoke: number } {
    return { picture: this.sharp, smoke: this.layer?.scale ?? 0 };
  }
  /** Back to the simple smoke. */
  simpler(why: string) {
    this.whySimple = why;
    console.warn(`showing the simple smoke: ${why}`);
    this.layer?.end();
    this.layer = null;
    this.warm = true;
  }
  /** Whether the fuller smoke is ready, burning or not. */
  get layer3d(): boolean {
    return !!this.layer;
  }
  /** Whether the fuller smoke is on screen. */
  get full(): boolean {
    return this.drawnFull;
  }
  private drawnFull = false;

  /** The fire window in the world. */
  private where: Where = { x: 0, z: 0, wide: 1, tall: 1 };
  /** The part of the map a simulation has now. */
  get window(): FirstLook {
    return this.at;
  }
  /** The fire window moved: nothing burns there yet. */
  setWindow(at: FirstLook) {
    this.frame = null;
    this.flames = [];
    this.flamesAt = -1;
    this.plume.clear();
    this.fitWindow(at);
    this.breeze.move(this.where);
    this.layer?.setWindow(at.features.buildings, this.where);
  }
  /** It grew around the fire that's burning. The next frame and wind are the bigger window's; until then the smoke, the
   * flames and the wind stay as they are. */
  widen(at: FirstLook) {
    this.fitWindow(at);
    this.layer?.widen(at.features.buildings, this.where);
  }
  private fitWindow(at: FirstLook) {
    const { size_m: S } = this.meta, info = infoOf(this.meta, at.window), { wide, tall } = info;
    this.where = { x: at.window.x + (wide - S) / 2, z: (S - tall) / 2 - at.window.y, wide, tall };
    this.fire.move(info, this.where.x, this.where.z);
    this.buildings.setWindow(at.features.buildings, at.slots, at.window);
    this.at = at;
  }

  /** The film look (film.ts). Off, everything is as it was. */
  film: Film | null = null;
  private filming = false;
  roadside: Roadside | null = null;
  private hour: [Date, number] = [new Date(), 0];
  /** The film look was turned on or off, by hand or because drawing was too slow. */
  onFilm: (on: boolean) => void = () => {};
  /** On, and here. */
  private get wearing(): boolean {
    return this.filming && !!this.film;
  }
  get filmed(): boolean {
    return this.filming;
  }
  /** Turn the film look on, whole or without some parts, or off with null. */
  async setFilm(parts: Partial<FilmParts> | null): Promise<void> {
    this.filming = !!parts;
    if (parts) try {
      const [{ ALL_PARTS, Film }, { Roadside }] = await Promise.all([import("./film.ts"), import("./roadside.ts")]);
      if (!this.filming) return; // turned off again meanwhile
      if (!this.film) {
        const film = (this.film = new Film(this.renderer, this.scene, this.camera, this.sky, this.plume, this.light));
        this.roadside = new Roadside(this.terrain, () => this.buildings.roads(), this.light);
        this.roadside.onGrown = () => film.again(0);
        void this.models?.then((m) => (this.roadside!.ground = m.ground));
      }
      this.film.parts = { ...ALL_PARTS, ...parts };
    } catch (e) {
      console.warn(`the film look didn't load: ${(e as Error).message}`);
      this.filming = false;
      this.onTrouble("The film look didn't load. Showing the plain one.");
    }
    const { film, roadside } = this;
    if (film && roadside) {
      if (this.filming) {
        this.composer ??= new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
        this.composer.passes = [film];
        this.scene.add(roadside.group);
      } else {
        if (this.composer) this.composer.passes = this.plainPasses;
        if (this.light) {
          this.composer?.dispose();
          this.composer = null;
        }
        this.scene.remove(roadside.group);
      }
      film.wear(this.filming);
      if (!this.filming) film.rest();
      if (!this.filming) this.camera.near = 3;
      this.resize();
      this.setTime(...this.hour);
    }
    this.onFilm(this.filming);
  }
  /** The hour it is in the picture. */
  get date(): number {
    return this.hour[0].getTime();
  }
  setTime(date: Date, cloud: number) {
    this.hour = [date, cloud];
    const { elevation, azimuth } = sunPosition(date, this.meta.center.lat, this.meta.center.lon);
    this.sky.set(elevation, azimuth, cloud);
    if (this.wearing) this.film!.setSun(elevation, azimuth, cloud);
    // Grass is green in May and June; oak and maple turn from mid September and are bare from late October to May.
    const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400e3, rise = THREE.MathUtils.smoothstep;
    this.season.uSpring.value = rise(day, 105, 135) * (1 - rise(day, 165, 188));
    this.season.uFall.value = rise(day, 252, 275) * (1 - rise(day, 292, 305));
    this.season.uBare.value = Math.max(1 - rise(day, 118, 142), rise(day, 290, 308));
    if (this.wearing) {
      this.sky.smokeSun(this.plume.shade.uSun.value).multiplyScalar(0.3 * this.sky.onSmoke.share);
      this.plume.shade.uAir.value.copy(this.sky.fill.color).multiplyScalar(0.32);
      return;
    }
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
    this.layer?.setFrame(f);
  }
  setWind(w: WindField) {
    this.breeze.set(this.where, w);
    this.lastWind = w;
    this.layer?.setWind(w);
  }

  private flamesSet = 0;
  /** The moment to show, seconds into the fire, and how fast it's playing (0 = paused, 1 = usual). */
  setMoment(t: number, pace: number) {
    const jumped = t < this.now || t > this.now + 900;
    this.now = this.fire.uniforms.uNow.value = t;
    this.pace = pace;
    if (jumped) this.warm = true;
    const clock = performance.now();
    if (!this.frame || (this.flamesAt >= 0 && !jumped && (Math.abs(t - this.flamesAt) < 20 || clock - this.flamesSet < 100))) return;
    this.flamesAt = t;
    this.flamesSet = clock;
    const { lit, look, n, order } = this.frame, cell = this.meta.grid.cell_m, { wide, tall } = this.where;
    this.flames = [];
    for (let q = after(this.frame, t - FLAMES), all = after(this.frame, t); q < all; q++) {
      const i = order[q];
      if (t - lit[i] > look[4 * i + 1] * 8) continue;
      const x = this.where.x + ((i % n) + 0.5) * cell - wide / 2, z = this.where.z + (((i / n) | 0) + 0.5) * cell - tall / 2;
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

  /** Draw the edge of a real fire on the ground: closed lines, x and z in the world. None takes it away. */
  async setEdge(rings: [number, number][][]): Promise<void> {
    if (!rings.length) {
      this.edge?.end();
      this.edge = null;
      return;
    }
    const { RealEdge } = await import("./edge.ts");
    this.edge?.end();
    this.edge = new RealEdge(this.scene, this.terrain, rings);
  }
  get edgeShown(): boolean {
    return !!this.edge?.group.visible;
  }
  set edgeShown(on: boolean) {
    if (this.edge) this.edge.group.visible = on;
  }

  /** Put something more on the canyon. */
  add(o: THREE.Object3D) {
    this.scene.add(o);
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

  /** The whole canyon. A tall screen shows less across, so it's from further back there. */
  flyHome(now = false) {
    const wide = this.camera.aspect, p = wide < 1 ? stand(this.middle, 0.49, 0.72, Math.min(6200, 4300 / Math.sqrt(wide))) : stand(this.middle, 0.49, 0.56, 3700);
    this.flyTo(new THREE.Vector3(p.x, p.y, p.z), this.middle, now);
  }
  /** Look at a spot from a given distance, keeping the current direction, and over any hill in between. */
  lookAt(x: number, z: number, distance: number) {
    const aim = new THREE.Vector3(x, this.terrain.heightAt(x, z), z), { yaw } = this.controls.pose;
    const at = stand(aim, yaw, clear(this.terrain, aim, yaw, Math.max(0.5, natural(distance)), distance), distance);
    this.flyTo(new THREE.Vector3(at.x, at.y, at.z), aim);
  }
  /** Come close enough to a new fire to see its flames, if the view isn't already. */
  comeTo(x: number, z: number) {
    this.afar?.comeTo(this, x, z);
  }
  flyTo(at: THREE.Vector3, aim: THREE.Vector3, now = false) {
    this.drift.still();
    for (const hand of [this.controls, this.touch, this.mouse]) hand.stop();
    if (now || this.controls.calm()) {
      this.camera.position.copy(at);
      this.controls.target.copy(aim);
      this.flight = null;
      return;
    }
    this.flight = new Flight(this.camera.position, this.controls.target, at, aim);
  }
  stopFlight() {
    this.flight = null;
  }
  get flying(): boolean {
    return !!this.flight;
  }

  /** How much the lens takes in, top to bottom, in degrees. Tall phone screens would otherwise see a thin slice. In between, in
   * between, so nothing jumps as a window is resized. */
  get lensAngle(): number {
    return THREE.MathUtils.clamp(55 - 25 * (innerWidth / innerHeight - 0.7), 40, 55);
  }
  private resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * this.sharp);
    this.renderer.setSize(w, h);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = this.lensAngle;
    this.camera.updateProjectionMatrix();
    this.plume.resize(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  /** Trade sharpness for smoothness on slow machines: a step down after a second or so below 25 frames a second. The fuller
   * smoke gets softer first, and gives way to the simple one before the land gets blurry. In the end the simple shapes take
   * the place of the detailed ones. */
  private pacing(dt: number) {
    this.slow = dt > 0.04 ? this.slow + dt : Math.max(0, this.slow - 2 * dt);
    if (this.slow < 1.2) return;
    this.slow = 0;
    if (this.drawnFull && this.layer?.ease()) return;
    if (this.wearing && this.sharp < 0.7) {
      // The plain look first, before the picture gets blurry.
      this.sharp = 1;
      void this.setFilm(null);
      this.onTrouble("Switched off the film look to keep things smooth.");
      return;
    }
    if (this.drawnFull && !this.insist && this.sharp < 0.8) {
      this.sharp = 1;
      this.simpler("the new one was too slow here");
      return this.resize();
    }
    if (this.sharp <= 0.5) {
      // As soft as it goes and still slow: back to the simple shapes.
      if (this.detailed) {
        this.sharp = 1;
        this.resize();
        void this.setDetail(false);
        this.onTrouble("Switched to simpler trees and homes to keep things smooth.");
      }
      return;
    }
    this.sharp = Math.max(0.5, this.sharp - 0.17);
    this.resize();
  }

  /** What grows close to the camera, by the photo's colours there. */
  private plant(p: THREE.Vector3, dt: number) {
    if (this.detailed || p.y - this.terrain.heightAt(p.x, p.z) < 60) this.cover.update(p); // nothing grows on roads
    this.brush.update(p);
    if (!this.wearing) return;
    const { roadside } = this;
    roadside!.group.visible = this.film!.parts.roadside && this.detailed;
    if (roadside!.group.visible) roadside!.update(p, dt);
  }
  /** What the film look needs to know each frame. */
  private brief(p: THREE.Vector3) {
    const film = this.film!, up = this.terrain.covers(p.x, p.z) ? p.y - this.terrain.heightAt(p.x, p.z) : 1000, near = THREE.MathUtils.clamp(up * 0.15, 0.6, 3);
    if (Math.abs(near - this.camera.near) > 0.1 * near) {
      this.camera.near = near; // grass right beside a low camera
      this.camera.updateProjectionMatrix();
    }
    film.up = up;
    if (this.flames.length) {
      // About the middle of the flames, and a little up.
      film.fireAt.set(0, 90, 0);
      for (const f of this.flames) film.fireAt.add(this.spot.set(f.x / this.flames.length, f.y / this.flames.length, f.z / this.flames.length));
    }
  }
  private readonly spot = new THREE.Vector3();

  /** Move the camera on by dt seconds: flying, by hand, or by itself. */
  steer(dt: number) {
    if (this.flight?.step(dt, this.terrain, this.eyeUp, this.camera.position, this.controls.target)) this.flight = null;
    this.touch.step();
    this.mouse.step(dt);
    this.controls.update(dt);
    this.drift.tick(dt);
    const p = this.camera.position;
    this.afar?.limit(this);
    if (this.terrain.covers(p.x, p.z)) p.y = Math.max(p.y, this.terrain.heightAt(p.x, p.z) + this.eyeUp);
    this.camera.lookAt(this.controls.target);
  }
  private draw(dt: number) {
    if (document.body.dataset.sharp && !document.hidden) this.pacing(dt);
    this.onFrame(dt);
    this.fire.uniforms.uTime.value += dt;
    this.steer(dt);
    const p = this.camera.position;
    this.terrain.update(this.camera);
    this.forest.update(p);
    this.buildings.update(p);
    this.plant(p, dt);
    if (this.wearing) this.brief(p);
    if (!this.wearing || !this.film!.parts.shadows) this.sky.follow(p, this.controls.target);
    if (this.lens) {
      this.layer?.show(false);
      this.warm = true;
      return this.lens(this.renderer, this.scene, this.camera, this.fire.uniforms, [this.plume.group], dt);
    }
    // A phone's film look has a picture of its own that the fuller smoke can't read, so the simple one is used there.
    const full = this.layer ? (this.light && this.wearing ? this.layer.show(false) : this.layer.wants(this.now)) : false;
    if (full !== this.drawnFull) {
      this.warm = true;
      this.drawnFull = full;
    }
    if (this.warm && full) {
      this.warm = false;
      this.plume.clear();
    } else if (this.warm) this.fillSky();
    // Where the fuller smoke is drawn, this one makes no more.
    this.plume.update(dt * (this.pace > 0 ? 1 : 0.25), full ? [] : this.flames, this.breeze, this.terrain, this.pace);
    if (full) this.layer!.draw(dt, this.now, this.pace > 0);
    else if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }
}
