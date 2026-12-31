// The whole picture: canyon, sky, weather, trees and homes. Knows nothing about tools or panels.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import type { Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { Patch } from "../map/tiles.ts";
import { loadRoofs, loadSquare, loadTile, loadTrees, type FirstLook } from "../map/load.ts";
import { withSheds } from "../map/masts.ts";
import { sunPosition } from "../weather/weather.ts";
import { air, underAir, type Airs } from "./air.ts";
import { Brush } from "./brush.ts";
import { Buildings } from "./buildings.ts";
import { Banks } from "./banks.ts";
import { Cover } from "./cover.ts";
import type { Film, FilmParts } from "./film.ts";
import { Falling } from "./falling.ts";
import { makeSeason } from "./groundGlsl.ts";
import { groundDetail } from "./groundDetail.ts";
import type { Models, Pictures } from "./models.ts";
import type { Roadside } from "./roadside.ts";
import { Pauses, rush, Turns } from "./share.ts";
import { Sky } from "./sky.ts";
import { glows } from "./spare.ts";
import { Drift } from "./drift.ts";
import { Flight } from "./flight.ts";
import { clear, natural, stand } from "./grip.ts";
import { Mouse } from "./mouse.ts";
import { Mover } from "./mover.ts";
import { lens } from "./opening.ts";
import { Pace, soft } from "./pace.ts";
import { Terrain } from "./terrain.ts";
import { Touch } from "./touch.ts";
import { Forest } from "./trees.ts";
import type { Turf } from "./turf.ts";

/** From this high up nothing is near enough for what covers the ground to show, m: it has faded out by 140 m (groundDetail.ts), and this leaves
 * room for a steep hillside that's nearer than the ground right below. Plants, which ask it for roads, start from 110 m. An estimate. */
const COVERED = 250;

/** What the scene is drawn into before the last steps to the screen. */
const filmed = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
/** Most dots in a picture, as many as a 4K screen has: an estimate. What the film look draws into takes about 85 bytes of the graphics card's
 * memory a dot (counted December 31, 2026), so a 5K screen would take 1.3 GB for that alone. */
const DOTS = 3840 * 2160;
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
  /** Simple shapes and small shadows, for phones and slow computers. */
  readonly light: boolean;
  /** There's no graphics card to draw with, or the browser doesn't use it. */
  readonly soft: boolean = false;
  /** Nobody can move it yet. It stays as sharp as it is, because a change of size can hold a slow device up for longer than it saves. */
  held = false;
  /** Every frame, with seconds since the last. */
  onFrame: (dt: number) => void = () => {};
  /** Every frame, once the camera is where it's drawn from. */
  onStood: (dt: number) => void = () => {};
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private composer: EffectComposer | null;
  /** What the composer does for the plain look. None on phones, which draw straight to the screen. */
  private readonly plainPasses: Pass[];
  /** Seconds since the start, for water, wind and whatever else moves by itself. */
  readonly time = { value: 0 };
  readonly sky: Sky;
  private readonly falling: Falling;
  readonly forest: Forest;
  private readonly brush: Brush;
  private readonly cover: Cover;
  /** Blades of grass between the plants, only among the detailed ones. */
  private turf: Turf | null = null;
  private readonly banks: Banks;
  private readonly season = makeSeason();
  private readonly meta: FirstLook["meta"];
  private flight: Flight | null = null;
  /** Share of full sharpness, lowered while frames are slow. */
  private sharp = 1;
  private readonly pace = new Pace();
  /** What's worked out around the camera for each picture: a quarter of its time at 60 a second. */
  private readonly turns = new Turns(4);
  /** The middle of the canyon: above its homes, looking up it. */
  private readonly middle: THREE.Vector3;

  /** @param light simple shapes and small shadows  @param choose whether to turn to those by itself where there's no graphics card */
  constructor(host: HTMLElement, first: FirstLook, light: boolean, choose = false) {
    this.meta = first.meta;
    underAir();
    const { size_m: S } = first.meta;
    this.renderer = new THREE.WebGLRenderer({ antialias: light, powerPreference: "high-performance" });
    const r = this.renderer;
    const gl = choose && (r as { getContext?: () => WebGL2RenderingContext }).getContext?.(); // the WebGPU version's has none
    if (gl) {
      const more = gl.getExtension("WEBGL_debug_renderer_info");
      this.soft = soft(String(gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
      if (this.soft) [light, this.sharp] = [true, 0.5]; // as soft as it goes from the start: a picture takes a second or more
    }
    this.light = light;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    // Near to far, so what a hill or a tree hides costs nothing: three.js goes by material first, and every piece of ground
    // has its own. What always follows the camera, like the trees and homes close by, isn't culled, and comes before the rest.
    r.setOpaqueSort(nearFirst);
    this.canvas = r.domElement;
    host.appendChild(this.canvas);

    this.camera = new THREE.PerspectiveCamera(40, 1, 3, 40000);

    this.terrain = new Terrain(first.meta, (l, x, y) => loadTile(first.meta, l, x, y), this.season, light);
    this.terrain.send = (t) => r.initTexture(t);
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
      return { roads, water: water ?? [], ...withSheds(first.meta, q, buildings, shapes) };
    }, this.terrain, this.time, light ? 4500 : 9000, light);
    this.forest = new Forest(r, first.meta, (x, y) => loadTrees(first.meta, x, y), (left, top, side, p) => this.terrain.sees(left, top, side, p), this.time, this.season, this.terrain.uniforms, light);
    this.brush = new Brush(this.terrain, this.season, light);
    this.cover = new Cover(light ? 100 : 170, light ? 256 : 512, () => this.buildings.roads(), (x, z, r, each) => this.forest.crowns(x, z, r, each));
    this.brush.road = (x, z) => this.cover.road(x, z);
    this.banks = new Banks(this.terrain, (x, z) => this.roadside?.group.parent && this.roadside.group.visible ? this.roadside.heightAt(x, z) : null, light);
    this.sky = new Sky(light ? 2048 : 4096);
    this.brush.onGrown = () => this.reshade(undefined, 0.35, 0); // only what stands close by casts a shadow
    this.forest.onGrown = (where) => {
      this.reshade(where);
      this.cover.again(where);
      this.turf?.again(where && { left: where.left - 10, top: where.top - 10, side: where.side + 20 }); // crowns lean over
    };
    this.buildings.onBuilt = (where) => {
      this.forest.onGrown(where);
      this.terrain.lanes.again(where);
      this.banks.again(where);
    };
    this.buildings.onRoads = (where) => {
      this.brush.again(where);
      this.turf?.again(where);
    };
    this.buildings.onDressed = () => this.reshade(undefined, 0.35, 1);
    this.terrain.onRead = (where) => {
      this.roadside?.again(where);
      this.brush.again(where, false);
      this.turf?.again(where);
    };
    this.terrain.onSharper = (where) => {
      this.banks.again(where);
      this.roadside?.again(where);
      this.reshade(where, 0.15);
      this.brush.again(where);
      this.turf?.again(where);
      this.buildings.again(where);
    };
    this.scene.fog = this.sky.fog;
    this.falling = new Falling(this.time, light);
    this.scene.add(this.sky.dome, this.sky.sun, this.sky.sun.target, this.sky.fill, this.terrain.group, this.forest.group, this.brush.group, this.buildings.group, this.banks.group, this.falling.group);

    if (light) this.composer = null;
    else {
      this.composer = new EffectComposer(r, filmed());
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.55, 1.0));
      this.composer.addPass(new OutputPass());
    }
    this.plainPasses = this.composer?.passes ?? [];

    this.middle = new THREE.Vector3(first.meta.focus[0] - S / 2, 0, S / 2 - first.meta.focus[1]);
    this.setSky(new Date());
    this.resize();
    addEventListener("resize", () => this.resize());
    const clock = new THREE.Timer();
    this.loop = () => {
      clock.update();
      // Nothing moves behind the loading sign: a picture now and then will do.
      if (this.changing && !rush.on) return;
      const now = performance.now(), show = !this.changing && (!rush.on || now - this.shown > 100), dt = clock.getDelta();
      if (show) this.shown = now;
      this.draw(Math.min(0.06, dt), show, dt);
      Pauses.drawn();
    };
  }
  /** Fetch the first ground, then start drawing. */
  async begin(): Promise<void> {
    const { x, z } = this.middle;
    await Promise.all([this.terrain.begin(x, z), this.lookAfar()]); // before any ground is drawn, or its code would be made twice
    air.mist[1] = this.middle.y = this.terrain.heightAt(x, z);
    this.flyHome(true);
    this.renderer.setAnimationLoop(this.loop);
  }
  private readonly loop: () => void;
  private shown = 0;
  /** Stop drawing over and over, for taking pictures on a machine with no graphics card. */
  hold(on: boolean) {
    this.renderer.setAnimationLoop(on ? null : this.loop);
  }
  /** Draw one picture now. */
  still() {
    this.draw(0.03);
  }
  /** Everything the view from here needs has come. */
  get settled(): boolean {
    return this.terrain.settled && this.forest.settled && this.buildings.settled && !this.turns.behind && !(this.airs.cover > 0 && this.terrain.lanes.behind) && !this.banks.behind && !(this.wearing && this.roadside?.behind) && !this.brush.behind && !(this.detailed && this.turf?.behind);
  }
  /** Fetch everything the view from here needs, without drawing. */
  async arrive(): Promise<void> {
    for (let k = 0; k < 600; k++) {
      this.camera.lookAt(this.controls.target);
      this.terrain.update(this.camera);
      this.forest.update(this.camera.position);
      this.buildings.update(this.camera.position);
      this.plant(this.camera.position, 0);
      if (this.settled) {
        // Whoever waits for everything wants its shadows too.
        this.sky.sun.shadow.needsUpdate = true;
        this.film?.again();
        return;
      }
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error("the view never finished loading");
  }

  /** Something didn't load, in words for the person looking. */
  onTrouble: (what: string) => void = () => {};
  private afar: typeof import("./afar.ts") | null = null;
  /** Clear light from far away, and how far back one may go. */
  private async lookAfar(): Promise<void> {
    try {
      this.afar = await import("./afar.ts");
      this.afar.clear(this.terrain, this.light);
    } catch {
      // It only adds to the look: the canyon works without it.
    }
  }

  /** Put up the radio towers. */
  async raiseTowers() {
    try {
      const mesh = (await import("./masts.ts")).towers(this.meta, this.terrain.zero);
      if (mesh) this.scene.add(mesh);
      this.reshade();
    } catch {
      this.onTrouble("The towers on Lewis Peak didn't load.");
    }
  }

  /** Something new stands in the sun, in a square or anywhere. What's so small that nobody would miss its shadow for a moment can wait, up
   * to `least` seconds since shadows were last drawn. `most` is for the film look, which has three pictures of them: the last one it's in. */
  private reshade(where?: Patch, least = 0.15, most?: number) {
    if (this.wearing) this.film!.grown(where, least, most);
    else this.sky.grown(where, least);
  }
  private models: Promise<Models> | null = null;
  private detailed = false;
  /** Detailed plants, homes and ground were turned on or off, by hand or because drawing was too slow. */
  onDetail: (on: boolean) => void = () => {};
  get detail(): boolean {
    return this.detailed;
  }
  /** Fetch the Blender models, for showing in place of the simple shapes. Null if they won't come. */
  async fetchModels(from?: Pictures): Promise<Models | null> {
    try {
      return await (this.models ??= import("./models.ts").then((m) => m.loadModels(this.light, from ?? m.fromSite)));
    } catch (e) {
      console.warn(`the detailed models didn't load: ${(e as Error).message}`);
      this.models = null;
      this.onTrouble("The detailed trees and homes didn't load. Showing simpler ones.");
      return null;
    }
  }
  /** Show the Blender models in place of the simple shapes, fetching them the first time, or go back. */
  async setDetail(on: boolean, from?: Pictures): Promise<void> {
    if (on === this.detailed) return;
    this.detailed = on;
    const models = on ? await this.fetchModels(from) : null;
    if (!on) {
      const like = this.forest.prepare(null);
      like.children.push(...this.brush.simplest, ...this.buildings.simplest); // not add(): the plants belong to the scene
      await this.warm(like, this.wearing ? this.film!.setting() : this.scene);
    }
    if (on && !models) this.detailed = false;
    else if (this.detailed === on) await this.change(() => this.wear(models)); // unless it was changed again meanwhile
    this.onDetail(this.detailed);
  }
  /** Both at once when the page has just opened, so the code for drawing the canyon is only made once more. */
  async finish(detail: boolean, film: boolean): Promise<void> {
    this.detailed = detail;
    this.filming = film;
    const [models, made] = await Promise.all([detail && this.fetchModels(), film && this.fetchFilm()]);
    if (detail && !models) this.detailed = false;
    if (film && !made) this.filming = false;
    if (models) await this.unpackAhead(models);
    await this.change(() => {
      if (models && this.detailed) this.wear(models);
      if (made && this.filming) this.wearFilm({});
    });
    this.onDetail(this.detailed);
    this.onFilm(this.filming);
  }

  /** Hand the models' pictures to the graphics card a few at a time, and get the trees ready, while the simple shapes are still shown. */
  private async unpackAhead(models: Models) {
    const { trees, brush, house, ground } = models;
    const pauses = new Pauses(1);
    for (const t of [...Object.values(trees), brush].flatMap((p) => [p.leaf, p.bumps]).concat(house.surface, ground)) {
      if (pauses.due) await pauses.rest();
      this.renderer.initTexture(t);
    }
    await pauses.rest();
    await this.warm(this.forest.prepare(models), this.wearing ? this.film!.setting() : this.scene);
  }

  /** Above 0 while the code for a new look is being made: the last picture stays up for that moment, and the page goes on. */
  private changing = 0;
  private async change(how: () => void): Promise<void> {
    how();
    this.changing++;
    try {
      await Promise.race([this.warm(), new Promise((ok) => setTimeout(ok, 5000))]);
    } finally {
      this.changing--;
    }
  }
  /** Have the code for drawing something made beside the page, so that its first picture doesn't hold up the rest. */
  async warm(o: THREE.Object3D = this.scene, lit: THREE.Scene = this.scene, to: THREE.WebGLRenderTarget | null = this.composer?.readBuffer ?? null): Promise<void> {
    try {
      const { warm } = await import("./ready.ts");
      await warm(this.renderer, o, lit, this.camera, to);
    } catch (e) {
      console.warn(`couldn't get ready ahead: ${(e as Error).message}`); // then it's done on the way
    }
  }
  /** Get ready to draw what's not been near yet. */
  async prepare(): Promise<void> {
    await this.warm();
    const { firstUse } = await import("./ready.ts");
    firstUse(this.scene, () => {
      this.reshade(undefined, 0, 0);
      this.draw(0);
    });
  }
  private wear(models: Models | null) {
    this.forest.detail(models);
    this.brush.detail(models?.brush ?? null);
    if (models) this.scene.add((this.turf ??= new models.Turf(this.terrain, this.season, () => this.buildings.roads(), (where) => this.buildings.outlines(where), (x, z) => this.cover.shade(x, z), this.light)).group);
    else if (this.turf) this.scene.remove(this.turf.group);
    this.terrain.detail(models && groundDetail(models.ground, this.cover, this.light));
    this.buildings.detail(models, this.sky.uniforms);
    if (models && this.roadside) this.roadside.ground = models.ground;
    this.reshade();
  }

  /** The film look (film.ts). Off, everything is as it was. */
  film: Film | null = null;
  private filming = false;
  roadside: Roadside | null = null;
  /** The film look was turned on or off, by hand or because drawing was too slow. */
  onFilm: (on: boolean) => void = () => {};
  /** On, and here. */
  private get wearing(): boolean {
    return this.filming && !!this.film;
  }
  get filmed(): boolean {
    return this.asked ?? this.filming;
  }
  /** What the film look is about to be, while the code for that is made. */
  private asked: boolean | null = null;
  /** Turn the film look on, whole or without some parts, or off with null. */
  async setFilm(parts: Partial<FilmParts> | null): Promise<void> {
    const on = (this.asked = !!parts);
    this.onFilm(on);
    if (on && !(await this.fetchFilm())) {
      this.asked = null;
      return this.onFilm(this.filming); // it didn't come
    }
    if (this.film && on !== this.filming) await this.foresee(on);
    if (this.asked !== on) return; // changed again meanwhile
    this.asked = null;
    this.filming = on;
    if (this.film) await this.change(() => this.wearFilm(parts));
  }
  /** Have the code made for the look that isn't worn, and go on drawing the one that is. */
  private async foresee(on: boolean) {
    const like = new THREE.Group();
    like.children = this.scene.children.filter((o) => !(o as THREE.Light).isLight).concat(on ? this.roadside!.group : []); // not add(): they belong to the scene
    const to = on ? this.composer?.readBuffer ?? filmed() : this.light ? null : undefined;
    await this.warm(like, this.film!.setting(on), to);
  }
  private async fetchFilm(): Promise<Film | null> {
    try {
      const [{ Film }, { Roadside }, { warmQuads }] = await Promise.all([import("./film.ts"), import("./roadside.ts"), import("./ready.ts")]);
      if (this.film) return this.film;
      const film = new Film(this.renderer, this.scene, this.camera, this.sky, this.light), { steps, last } = film.materials;
      await Promise.all([warmQuads(this.renderer, steps, false), warmQuads(this.renderer, last, true)]);
      if (this.film) return this.film; // someone else was as quick
      this.roadside = new Roadside(this.terrain, () => this.buildings.roads(), this.light);
      this.roadside.onGrown = () => film.grown(undefined, 0.35, 0);
      void this.models?.then((m) => (this.roadside!.ground = m.ground), () => {});
      return (this.film = film);
    } catch (e) {
      console.warn(`the film look didn't load: ${(e as Error).message}`);
      this.onTrouble("The film look didn't load. Showing the plain one.");
      return null;
    }
  }
  /** Put it on or take it off, now that it's here. */
  private wearFilm(parts: Partial<FilmParts> | null) {
    const film = this.film!, roadside = this.roadside!;
    if (parts) film.parts = { ...film.all, ...parts };
    if (this.filming) {
      this.composer ??= new EffectComposer(this.renderer, filmed());
      this.composer.passes = [film];
      for (const t of [this.composer.writeBuffer, ...this.plainPasses.flatMap((p) => (p instanceof UnrealBloomPass ? glows(p) : []))]) t.dispose(); // the plain look's own, as big as the screen or half: made again when they're needed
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
    this.setSky(this.hour);
  }
  private hour = new Date();
  private sun = { elevation: 0, azimuth: 0 };
  /** The air as it's drawn now. */
  private airs: Airs = { cloud: 0, gloom: 0, sight: 49000, mist: 0, east: 0, south: 0, rain: 0, snow: 0, wet: 0, cover: 0, laden: 0 };
  /** The moment to show: where the sun is, and the time of year. */
  setSky(date: Date) {
    this.hour = date;
    this.sun = sunPosition(date, this.meta.center.lat, this.meta.center.lon);
    // Grass is green in May and June; oak and maple turn from mid September and are bare from late October to May.
    const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400e3, rise = THREE.MathUtils.smoothstep;
    this.season.uSpring.value = rise(day, 105, 135) * (1 - rise(day, 165, 188));
    this.season.uFall.value = rise(day, 252, 275) * (1 - rise(day, 292, 305));
    this.season.uBare.value = Math.max(1 - rise(day, 118, 142), rise(day, 290, 308));
    this.relight(true);
  }
  /** The moment it is in the picture, ms. */
  get date(): number {
    return this.hour.getTime();
  }
  private painted = { cloud: -1, gloom: -1 };
  /** Light everything for the sun and the clouds. */
  private relight(moved: boolean) {
    const { elevation, azimuth } = this.sun, { cloud, gloom } = this.airs;
    this.painted = { cloud, gloom };
    this.sky.set(elevation, azimuth, cloud, gloom);
    if (this.wearing) this.film!.setSun(elevation, azimuth, cloud, gloom, moved);
  }
  /** The weather to show. Cheap enough for every picture: only a change in the clouds costs anything. */
  setAir(a: Airs) {
    this.airs = a;
    const u = this.terrain.uniforms, { painted } = this;
    u.uSnow.value = a.cover;
    u.uLaden.value = a.laden;
    u.uWet.value = a.wet;
    this.sky.fog.density = 1.98 / a.sight;
    this.falling.set(a);
    if (this.film) this.film.sight = a.sight;
    if (Math.abs(a.cloud - painted.cloud) + Math.abs(a.gloom - painted.gloom) > 0.02) this.relight(false);
  }
  /** A flash of lightning, 0 to 1. */
  flash = 0;
  private blow(dt: number) {
    const { east, south, mist, cloud, cover } = this.airs, { clouds, gale } = air, blowing = Math.hypot(east, south);
    // Clouds go faster than the wind at the ground, by about twice.
    clouds[0] = (clouds[0] + 2 * east * dt) % 400000;
    clouds[1] = (clouds[1] + 2 * south * dt) % 400000;
    clouds[2] = cloud;
    air.mist[0] = mist;
    gale[0] = east;
    gale[1] = south;
    gale[2] += dt * (0.7 + 0.09 * blowing);
    // Snow gives back about 80% of the light and a deck of clouds 60%, which would nearly double it. By eye, less in the plain look.
    this.sky.drift(this.flash, 1 + (this.wearing ? 1.5 : 0.45) * cover * THREE.MathUtils.smoothstep(cloud, 0.55, 1));
    if (this.film) this.film.flash = this.flash;
    this.falling.step(dt, this.sky, this.flash);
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

  /** How much the lens takes in, top to bottom, in degrees. */
  get lensAngle(): number {
    return lens(innerWidth / innerHeight);
  }
  /** Dots of the picture along one of the page's, at full sharpness. */
  private get dots(): number {
    return Math.min(devicePixelRatio, 2, Math.sqrt(DOTS / (innerWidth * innerHeight)));
  }
  private resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(this.dots * this.sharp);
    this.renderer.setSize(w, h);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = this.lensAngle;
    this.camera.updateProjectionMatrix();
    this.falling.resize(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  /** Trade sharpness for smoothness on slow machines: a step down after a second or so below 25 frames a second, or below 48 on a screen
   * with dots to spare. In
   * the end the simple shapes take the place of the detailed ones. Sharpness comes back once it keeps up; the rest is a button away. */
  private pacing(dt: number) {
    if (this.asked !== null) return; // it's about to be quicker
    // Down to 1.2 dots of the screen for each of the picture's own, softness hardly shows.
    const turn = this.pace.turn(dt, this.dots * (this.sharp - 0.17) >= 1.2);
    if (turn > 0 && this.sharp < 1) {
      this.sharp = Math.min(1, this.sharp + 0.17);
      this.resize();
    }
    if (turn >= 0) return;
    if (this.wearing && this.sharp < 0.7) {
      // The plain look first, before the picture gets blurry.
      this.sharp = 1;
      void this.setFilm(null);
      this.onTrouble("Switched off the film look to keep things smooth.");
      return;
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
    const up = p.y - this.terrain.heightAt(p.x, p.z), { roadside } = this, verge = !!roadside && this.wearing && this.film!.parts.roadside && this.detailed;
    if (roadside && !verge) roadside.group.visible = false;
    // In this order: plants go by the roads and crowns in the cover.
    this.turns.run([
      () => { if (this.airs.cover > 0) this.terrain.lanes.update(p, up, this.buildings.roads()); },
      () => { if (this.banks.update(p, this.airs.cover, () => this.buildings.roads())) this.reshade(); },
      () => { if (up < COVERED) this.cover.update(p); },
      () => this.brush.update(p),
      () => { if (this.detailed) this.turf?.update(this.camera, up); },
      () => { if (verge) roadside!.update(p, dt * (0.4 + 0.12 * Math.hypot(this.airs.east, this.airs.south))); },
    ]);
  }
  /** What the film look needs to know each frame. */
  private brief(p: THREE.Vector3) {
    const film = this.film!, up = p.y - this.terrain.heightAt(p.x, p.z), near = THREE.MathUtils.clamp(up * 0.15, 0.6, 3);
    if (Math.abs(near - this.camera.near) > 0.1 * near) {
      this.camera.near = near; // grass right beside a low camera
      this.camera.updateProjectionMatrix();
    }
    film.up = up;
  }

  /** Move the camera on by dt seconds: flying, by hand, or by itself. */
  steer(dt: number) {
    if (this.flight?.step(dt, this.terrain, this.eyeUp, this.camera.position, this.controls.target)) this.flight = null;
    this.touch.step();
    this.mouse.step(dt);
    this.controls.update(dt);
    this.drift.tick(dt);
    const p = this.camera.position;
    if (this.afar) this.controls.furthest = this.afar.furthest(this.terrain, this.camera);
    p.y = Math.max(p.y, this.terrain.heightAt(p.x, p.z) + this.eyeUp);
    this.camera.lookAt(this.controls.target);
  }
  /** @param dt seconds to move on by  @param show whether to draw it too  @param took how long ago the last one was */
  private draw(dt: number, show = true, took = dt) {
    // One long stop isn't slowness, but a few in a row are.
    if (document.body.dataset.sharp && !document.hidden && !this.held) this.pacing(Math.min(0.25, took));
    this.onFrame(dt);
    this.time.value += dt;
    this.blow(dt);
    this.steer(dt);
    this.onStood(dt);
    const p = this.camera.position;
    this.terrain.update(this.camera);
    this.forest.update(p);
    this.buildings.update(p);
    this.plant(p, dt);
    if (!show) return;
    if (this.wearing) this.brief(p);
    if (!this.wearing || !this.film!.parts.shadows) this.sky.follow(p, this.controls.target, dt);
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }
}
