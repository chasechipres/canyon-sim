// Driving: getting in and out, the keys and the thumbs, the camera behind the car, and what's on screen. drive.css has its look.
import "./drive.css";
import * as THREE from "three";
import { fill, h } from "../app/dom.ts";
import { Chase } from "../crews/chase.ts";
import { loadSquare } from "../map/load.ts";
import type { Pictures } from "../scene/models.ts";
import { Car, wrap } from "./car.ts";
import { CarLook } from "./carLook.ts";
import type { Threat } from "./herd.ts";
import type { Land } from "./open.ts";
import { surfaceAt } from "./surface.ts";
import { Ways, type On, type Spot } from "./ways.ts";

/** Where Tollgate Canyon Road leaves the frontage road, in metres from the region's corner, and which way is up the canyon. */
const MOUTH: Spot = [4690, 1621], UP: Spot = [-1, 0], MAIN = "Tollgate Canyon Road";
/** Roads are fetched this far around, m. */
const AROUND = 1700;
/** Camera: how far behind, m, and how far down it looks, radians. */
const BEHIND = 8.6, DOWN = 0.2;
const NOTHING = new THREE.Matrix4().multiplyScalar(0);
const KEYS: Record<string, "go" | "back" | "left" | "right"> = { ArrowUp: "go", KeyW: "go", ArrowDown: "back", KeyS: "back", Space: "back", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right" };

export class Drive {
  readonly car: Car;
  readonly ways = new Ways();
  on = false;
  /** They got out. */
  onEnd: () => void = () => {};
  private readonly chase: Chase;
  private readonly held = new Set<string>();
  private readonly thumb = { steer: 0, go: false, back: false };
  private behind = 0;
  private handAt = -1e9;
  private time = 0;
  private stuck = 0;
  private parked = false;
  private readonly was = { near: 25, eyeUp: 4, fov: 40 };
  private readonly dash = { speed: h("b"), road: h("small") };
  private readonly how = h("p", { className: "how" });
  private readonly back = h("button", { hidden: true, onclick: () => this.right() }, "Back on the road");
  private readonly el: HTMLElement;
  private readonly height = (x: number, z: number) => surfaceAt(this.land.view, x, z);

  static async load(land: Land, from: Pictures): Promise<Drive> {
    return new Drive(land, await CarLook.load(from, land.view.sky));
  }
  private constructor(private readonly land: Land, private readonly look: CarLook) {
    this.car = new Car(this.ways, (x, z) => land.view.terrain.heightAt(x, z));
    this.chase = new Chase(land.view);
    this.chase.near = 5.5;
    this.chase.most = 40;
    this.chase.onHand = () => (this.handAt = this.time);
    look.group.visible = false;
    land.view.add(look.group);
    this.el = h("div", { className: "drive", hidden: true }, h("div", { className: "leave" }, this.back, h("button", { id: "get-out", onclick: () => this.end() }, "Get out")), this.how,
      h("div", { className: "dash", role: "status", ariaLabel: "Speed and road" }, this.dash.speed, h("span", {}, "mph"), this.dash.road), this.steer(), h("div", { className: "pedals" }, this.pedal("back", "Brake"), this.pedal("go", "Go")));
    document.getElementById("ui")!.append(this.el);
    this.el.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("keydown", (e) => this.key(e, true), true);
    window.addEventListener("keyup", (e) => this.key(e, false), true);
    window.addEventListener("blur", () => this.letGo());
    window.addEventListener("pointerdown", (e) => e.pointerType === "touch" && this.el.classList.add("touch"), true);
    this.el.classList.toggle("touch", matchMedia("(pointer: coarse)").matches);
  }

  // ---------------------------------------------------------------- hands
  private key(e: KeyboardEvent, down: boolean) {
    if (!this.on || e.metaKey || e.ctrlKey || e.altKey) return;
    const what = KEYS[e.code];
    if (what) {
      down ? this.held.add(e.code) : this.held.delete(e.code);
      this.el.classList.remove("touch");
    } else if (down && e.code === "Escape") this.end();
    else if (down && e.code === "KeyR") this.right();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  private letGo() {
    this.held.clear();
    Object.assign(this.thumb, { steer: 0, go: false, back: false });
  }
  private pedal(what: "go" | "back", label: string): HTMLElement {
    const b = h("button", { className: what }, label), set = (on: boolean) => (e: PointerEvent) => {
      e.preventDefault();
      this.thumb[what] = on;
      b.classList.toggle("down", on);
      if (on) try { b.setPointerCapture(e.pointerId); } catch { /* a finger the browser has already let go of */ }
    };
    b.addEventListener("pointerdown", set(true));
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const) b.addEventListener(t, set(false));
    return b;
  }
  /** A thumb slides from wherever it lands. */
  private steer(): HTMLElement {
    const knob = h("i"), pad = h("div", { className: "steer", role: "slider", ariaLabel: "Steer" }, knob);
    let from = 0, id = -1;
    const to = (v: number) => {
      const s = Math.min(1, Math.max(-1, v));
      this.thumb.steer = -Math.sign(s) * Math.abs(s) ** 1.4;
      knob.style.transform = `translateX(${s * 54}px)`;
    };
    pad.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      [from, id] = [e.clientX, e.pointerId];
      try { pad.setPointerCapture(id); } catch { /* as above */ }
    });
    pad.addEventListener("pointermove", (e) => e.pointerId === id && to((e.clientX - from) / 58));
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) pad.addEventListener(t, () => {
      id = -1;
      to(0);
    });
    return pad;
  }

  // ---------------------------------------------------------------- getting in and out
  private async roads(x: number, z: number): Promise<void> {
    const { meta, view } = this.land, q = meta.square_m, wanted = new Set<string>();
    for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) {
      const [e, n] = this.land.place(x + i * AROUND, z + j * AROUND);
      if (view.terrain.covers(x + i * AROUND, z + j * AROUND)) wanted.add(`${Math.floor((e - meta.whole[0]) / q)}-${Math.floor((meta.whole[3] - n) / q)}`);
    }
    await Promise.all([...wanted].filter((s) => !this.ways.has(s)).map(async (s) => this.ways.add(s, (await loadSquare(s)).roads, (e, n) => this.land.world(e, n))));
  }

  /** Get in where they're looking, or at the canyon's mouth from high above. Where they left it, if that's here. */
  async begin(wanted = () => true): Promise<boolean> {
    if (this.on) return true;
    const { land, car } = this, { view } = land, { camera, controls } = view, aim = controls.target, far = camera.position.distanceTo(aim);
    if (!this.parked || Math.hypot(car.x - aim.x, car.z - aim.z) > 500) {
      let on: On | null = null, facing: Spot = [aim.x - camera.position.x, aim.z - camera.position.z];
      if (far < 2600) {
        await this.roads(aim.x, aim.z);
        // From up high they haven't picked out a road: the canyon's own if it's near, or else one with a name.
        if (far > 900) on = this.ways.near(aim.x, aim.z, 1600, undefined, (w) => w.name === MAIN);
        if (far > 300) on ??= this.ways.near(aim.x, aim.z, 1000, undefined, (w) => !!w.name);
        on ??= this.ways.near(aim.x, aim.z, 1000);
      }
      if (!on) {
        const [x, z] = land.world(...MOUTH);
        await this.roads(x, z);
        [on, facing] = [this.ways.near(x, z, 200), [UP[0], -UP[1]]];
      }
      if (!on) return false;
      await view.terrain.under(on.x, on.z);
      car.place(on, facing);
      this.look.settle(car, this.height);
    }
    if (!wanted()) return true; // they've picked something to simulate meanwhile
    this.on = this.parked = this.look.group.visible = true;
    this.letGo();
    this.behind = car.yaw;
    this.stuck = this.time = 0;
    this.handAt = -1e9;
    Object.assign(this.was, { near: controls.minDistance, eyeUp: view.eyeUp, fov: camera.fov });
    controls.minDistance = 1;
    view.eyeUp = 0.9;
    this.chase.begin(0, DOWN, this.reach());
    this.el.hidden = false;
    document.body.dataset.driving = "yes";
    fill(this.how, this.el.classList.contains("touch") ? "Slide your left thumb to steer. Drag the view to look around." : "Arrow keys or W A S D to drive. Drag to look around. Esc to get out.");
    this.how.classList.remove("gone");
    return true;
  }
  private reach(): number {
    return innerWidth < innerHeight ? BEHIND * 1.15 : BEHIND;
  }

  /** Out, looking at the car from a little way off. `away` takes the car off the map too. */
  end(away = false) {
    if (away) this.parked = this.look.group.visible = false;
    if (!this.on) return;
    const { land: { view }, car } = this, { camera, controls } = view;
    this.on = false;
    car.speed = 0;
    this.letGo();
    this.el.hidden = true;
    delete document.body.dataset.driving;
    this.chase.end();
    controls.minDistance = this.was.near;
    view.eyeUp = this.was.eyeUp;
    camera.fov = innerWidth < innerHeight ? 55 : 40; // as view.ts has it
    camera.near = 3;
    camera.updateProjectionMatrix();
    view.film?.keep.copy(NOTHING);
    view.lookAt(car.x, car.z, 130);
    this.onEnd();
  }
  /** Back in the lane, facing along it. */
  private right() {
    const on = this.ways.near(this.car.x, this.car.z, 200, this.car.heading);
    if (!on) return;
    this.car.place(on, this.car.heading);
    this.look.settle(this.car, this.height);
    this.behind = this.car.yaw;
    this.stuck = 0;
  }

  /** What the animals hear. */
  get threat(): Threat | null {
    const { x, z, speed } = this.car;
    return this.on ? { x, z, heard: 80 + 3 * Math.abs(speed), feared: 26 + 1.1 * Math.abs(speed) } : null;
  }

  // ---------------------------------------------------------------- every frame
  private asked = 0;
  tick(dt: number) {
    if (!this.on) return;
    const { car, chase, look, thumb, held, land: { view } } = this, press = (what: string) => [...held].some((k) => KEYS[k] === what);
    this.time += dt;
    const steer = (press("left") ? 1 : 0) - (press("right") ? 1 : 0) || thumb.steer;
    car.step(dt, { go: press("go") || thumb.go ? 1 : 0, back: press("back") || thumb.back ? 1 : 0, steer });
    if (this.time > this.asked + 1 || this.asked > this.time) {
      this.asked = this.time;
      void this.roads(car.x, car.z).catch(() => {}); // asked again in a second
    }
    look.draw(car, dt, this.height, view.canvas.height);
    // The camera swings round behind the car a moment after it turns, and comes back there when nobody is looking around.
    const v = Math.abs(car.speed);
    this.behind = wrap(this.behind + wrap(car.yaw - this.behind) * (1 - Math.exp(-dt * (2.2 + 0.1 * v))));
    if (v > 1.5 && this.time > this.handAt + 1.8) {
      const back = 1 - Math.exp(-dt * 2);
      chase.yaw = wrap(chase.yaw) * (1 - back);
      chase.pitch += (DOWN - chase.pitch) * back;
      chase.far += (this.reach() - chase.far) * back;
    }
    chase.hold(look.seat, this.behind, dt);
    const { camera } = view, fov = (innerWidth < innerHeight ? 64 : 50) + 9 * Math.min(1, v / 29), near = view.roadside?.group.parent ? camera.near : 1; // the film look sets its own
    if (Math.abs(camera.fov - fov) > 0.05 || camera.near !== near) {
      camera.fov += (fov - camera.fov) * Math.min(1, 3 * dt);
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    if (view.film) look.box(view.film.keep);
    this.tell(dt, v, !!steer || press("go") || thumb.go || press("back") || thumb.back);
  }
  private shown = "";
  private tell(dt: number, v: number, busy: boolean) {
    const { car } = this, mph = String(Math.round(v * 2.237)), road = car.on?.way.name ?? "", now = `${mph}|${road}`;
    if (now !== this.shown) {
      this.shown = now;
      this.dash.speed.textContent = mph;
      this.dash.road.textContent = road;
    }
    if (this.time > 6 || (busy && this.time > 3)) this.how.classList.add("gone");
    this.stuck = car.on && car.on.over > 2 && v < 1.5 ? this.stuck + dt : 0;
    this.back.hidden = this.stuck < 1.5;
  }
}
