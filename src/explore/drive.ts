// Driving: getting in and out, the keys and the thumbs, the camera behind the car, and what's on screen. drive.css has its look.
import "./drive.css";
import * as THREE from "three";
import { fill, h } from "../app/dom.ts";
import { Chase } from "./chase.ts";
import { PLACES, type Place } from "../app/pins.ts";
import { past } from "../map/around.ts";
import { standing } from "../map/masts.ts";
import { loadSquare } from "../map/load.ts";
import type { Pictures } from "../scene/models.ts";
import { Car, SHOULDER, wrap } from "./car.ts";
import { CarLook } from "./carLook.ts";
import type { Herd, Threat } from "./herd.ts";
import type { Land } from "./open.ts";
import { mark } from "./seen.ts";
import { Rough } from "./rough.ts";
import { clearTo, Lookout, pastLeaves, type Crown } from "./sight.ts";
import { surfaceAt } from "./surface.ts";
import { Ways, type On, type Spot } from "./ways.ts";
import type { Wild } from "./wild.ts";

/** Where a drive starts unless they pick another pin. */
const FIRST = PLACES.find((p) => p.name === "Tollgate Entrance")!;
/** Looking this close to the car, m, they get back in where they left it. */
const LEFT = 500;
/** Roads are fetched this far around, m. */
const AROUND = 1700;
/** Camera: how far behind, m, and how far down it looks, radians. */
const BEHIND = 8.6, DOWN = 0.22;
/** Being driven: this share of the fastest a road allows, m/s at most, and slower beside animals. */
const EASY = 0.62, CRUISE = 14, WATCH = 3.5;
/** Motion blur while driving, next to a film camera's half: the roadside should stay clear enough to look at. */
const SHUTTER = 0.2;
const NOTHING = new THREE.Matrix4().multiplyScalar(0);
const KEYS: Record<string, "go" | "back" | "left" | "right"> = { ArrowUp: "go", KeyW: "go", ArrowDown: "back", KeyS: "back", Space: "back", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right" };

export class Drive {
  readonly car: Car;
  readonly ways = new Ways();
  private readonly rough = new Rough(this.ways);
  on = false;
  /** They got out. */
  onEnd: () => void = () => {};
  private readonly chase: Chase;
  private readonly held = new Set<string>();
  private readonly thumb = { steer: 0, go: false, back: false };
  private behind = 0;
  /** How far round the camera stands to see past leaves, and how far it should. */
  private swing = 0;
  private past = 0;
  private handAt = -1e9;
  private time = 0;
  private stuck = 0;
  private parked = false;
  private readonly was = { eyeUp: 4, shutter: 0.5 };
  /** The car drives itself. */
  self = false;
  private readonly lookout = new Lookout();
  /** Being driven: the herd it's on the way to, where on its road that is, when it set off, and those it has been to. */
  private bound: { herd: Herd; on: On; since: number } | null = null;
  private been = new WeakSet<Herd>();
  private planned = -1e9;
  /** The herd they're having a closer look at, while the car waits. */
  private watched: Herd | null = null;
  private wild: Wild | null = null;
  private readonly again = h("button", { id: "to-car", className: "primary", hidden: true, onclick: () => this.unwatch() }, "Back to the car");
  private crowns: Crown[] = [];
  private told = -1e9;
  private owned = false;
  private readonly swap = h("button", { id: "self", onclick: () => this.drives(!this.self) }, "Drive for me");
  /** Start at another pin instead, until they've driven off. */
  private readonly from = h("button", { id: "from", "aria-expanded": "false", onclick: () => this.pick(!!this.starts.hidden) }, "Start elsewhere");
  private readonly starts = h("div", { id: "starts", hidden: true }, ...PLACES.map((p) => h("button", { onclick: () => void this.move(p) }, p.name)));
  private sat = 0;
  private readonly dash = { speed: h("b"), road: h("small") };
  private readonly how = h("p", { className: "how" });
  private readonly back = h("button", { hidden: true, onclick: () => this.right() }, "Back on the road");
  private readonly el: HTMLElement;
  private readonly height = (x: number, z: number) => surfaceAt(this.land.view, x, z);

  static async load(land: Land, from: Pictures): Promise<Drive> {
    const look = await CarLook.load(from, land.view.sky, land.view.terrain.uniforms);
    await land.view.warm(look.group);
    return new Drive(land, look);
  }
  private constructor(private readonly land: Land, private readonly look: CarLook) {
    const { terrain } = land.view;
    this.car = new Car(this.ways, (x, z) => terrain.heightAt(x, z));
    this.car.wet = (x, z) => this.rough.wet(x, z);
    this.car.hit = (x, z, wide) => this.rough.hit(x, z, wide);
    this.car.end = (x, z) => {
      const { by, east, north } = past(...land.place(x, z));
      return { x: -east, z: north, far: -by };
    };
    this.chase = new Chase(land.view);
    this.chase.near = 5.5;
    this.chase.most = 40;
    this.chase.onHand = () => (this.handAt = this.time);
    look.group.visible = false;
    land.view.add(look.group);
    this.el = h("div", { className: "drive", hidden: true }, h("div", { className: "leave" }, this.back, this.from, this.swap, h("button", { id: "get-out", onclick: () => this.end() }, "Get out")), this.starts, this.how, this.again,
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
      if (down) this.unwatch();
      if (down && (what === "go" || what === "back")) this.drives(false);
      down ? this.held.add(e.code) : this.held.delete(e.code);
      this.el.classList.remove("touch");
    } else if (down && e.code === "Escape") this.watched ? this.unwatch() : this.end();
    else if (down && e.code === "KeyR") this.right();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  /** Let the car drive itself, or take over. */
  private drives(on: boolean) {
    if (on === this.self) return;
    if (on && (this.car.on?.over ?? Infinity) > SHOULDER) this.right();
    this.self = this.car.follows = on;
    this.bound = this.car.trip = null;
    this.planned = -1e9;
    this.letGo();
    this.swap.textContent = on ? "I'll drive" : "Drive for me";
    this.el.classList.toggle("self", on);
    this.how.classList.add("gone");
  }
  /** Leave the car standing and go up to them. */
  private watch(o: Herd) {
    const { wild, land: { view } } = this;
    if (!wild || !this.on) return;
    this.letGo();
    this.watched = o;
    this.chase.end(false);
    this.plain();
    const { from, to } = wild.stand(o), eye = view.camera.position;
    view.flyTo(eye.clone().set(...from), eye.clone().set(...to), matchMedia("(prefers-reduced-motion: reduce)").matches);
    this.waiting(true);
  }
  private unwatch() {
    if (!this.watched) return;
    this.watched = null;
    this.waiting(false);
    this.how.classList.add("gone");
    this.told = -1e9;
    this.chase.begin(0, DOWN, this.reach());
  }
  private waiting(on: boolean) {
    this.el.classList.toggle("watching", on);
    this.again.hidden = !on;
    this.swap.hidden = on;
    this.from.hidden ||= on;
    this.pick(false);
  }
  /** The lens as it is without a car. */
  private plain() {
    const { view, view: { camera } } = this.land;
    camera.fov = view.lensAngle;
    camera.near = 3;
    camera.updateProjectionMatrix();
    view.film?.keep.copy(NOTHING);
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
    await Promise.all([...wanted].filter((s) => !this.ways.has(s)).map(async (s) => {
      const file = await loadSquare(s), world = (e: number, n: number) => this.land.world(e, n);
      if (this.ways.has(s)) return; // asked for twice
      this.ways.add(s, file.roads, world);
      this.rough.add({ ...file, buildings: standing(meta, s, file.buildings) }, world);
    }));
  }

  /** Stand the car on the road nearest to a pin. False if they got in or out meanwhile. */
  private async put({ at, drive }: Place): Promise<boolean> {
    const { land, car, on: was } = this, [x, z] = land.world(...(drive?.at ?? at)), { terrain } = land.view;
    await this.roads(x, z);
    await terrain.under(x, z);
    const on = this.ways.near(x, z, 1000);
    if (!on || this.on !== was) return false;
    // Downhill, where the pin doesn't say.
    const [dx, dz] = drive?.to ? [drive.to[0], -drive.to[1]] : this.ways.along(on, [1, 0]), [a, b] = [1, -1].map((k) => this.ways.ahead(on, [k * dx, k * dz], 80)), over = drive?.to || terrain.heightAt(a.x, a.z) <= terrain.heightAt(b.x, b.z) ? 1 : -1;
    car.place(on, [over * dx, over * dz]);
    this.look.settle(car, this.height);
    return true;
  }
  private async move(to: Place) {
    this.pick(false);
    this.from.disabled = true;
    const there = await this.put(to).catch(() => false);
    this.from.disabled = false;
    if (!there) return;
    this.bound = this.car.trip = null;
    this.planned = -1e9;
    this.sit();
  }
  /** Show or hide the list of places to start from. */
  private pick(open: boolean) {
    this.starts.hidden = !open;
    this.from.setAttribute("aria-expanded", String(open));
    if (open) this.how.classList.add("gone");
  }
  /** Go behind the car where it was just put. */
  private sit() {
    this.behind = this.car.yaw;
    this.stuck = 0;
    this.sat = this.car.gone;
    this.pick(false);
    this.crowns = [];
    this.swing = this.past = 0;
    this.chase.room = Infinity;
    this.chase.begin(0, DOWN, this.reach(), true);
  }

  /** Get in at a pin, or else where they left the car if they're looking at it, or else at the bottom of the canyon. */
  async begin(at: Place | null = null): Promise<boolean> {
    if (this.on) return true;
    const { car, land: { view } } = this, aim = view.controls.target;
    if ((at || !this.parked || Math.hypot(car.x - aim.x, car.z - aim.z) > LEFT) && !(await this.put(at ?? FIRST))) return false;
    this.on = this.parked = this.look.group.visible = true;
    this.letGo();
    this.time = 0;
    this.handAt = -1e9;
    this.was.eyeUp = view.eyeUp;
    view.eyeUp = 0.9;
    if (view.film) [this.was.shutter, view.film.shutter] = [view.film.shutter, SHUTTER];
    this.told = -1e9;
    this.owned = false;
    this.been = new WeakSet();
    this.sit();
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
    const { land: { view }, car } = this;
    this.on = false;
    this.look.off();
    this.watched = null;
    this.waiting(false);
    car.speed = 0;
    this.drives(false);
    this.letGo();
    if (view.film) view.film.shutter = this.was.shutter;
    this.el.hidden = true;
    delete document.body.dataset.driving;
    this.chase.end();
    view.eyeUp = this.was.eyeUp;
    this.plain();
    view.lookAt(car.x, car.z, 130);
    this.onEnd();
  }
  /** Back in the lane, facing along it. */
  private right() {
    const { x, z, heading } = this.car, on = this.ways.near(x, z, 200, heading) ?? this.ways.near(x, z, AROUND);
    if (!on) return;
    this.car.place(on, this.car.heading);
    this.look.settle(this.car, this.height);
    this.behind = this.car.yaw;
    this.stuck = 0;
  }

  /** What the animals hear. Nothing of the car while someone is having a closer look: they'd be gone on arriving. */
  get threat(): Threat | null {
    const { x, z, speed } = this.car;
    return this.on && !this.watched ? { x, z, heard: 80 + 3 * Math.abs(speed), feared: 26 + 1.1 * Math.abs(speed) } : null;
  }

  // ---------------------------------------------------------------- every frame
  private asked = 0;
  private felt = 0;
  /** @param wild the animals, once they've come */
  tick(dt: number, wild: Wild | null = null) {
    if (!this.on || !dt) return; // a picture drawn only to get ready takes no time, and the car's springs divide by it
    const { car, chase, look, thumb, held, land: { view } } = this, press = (what: string) => [...held].some((k) => KEYS[k] === what);
    this.time += dt;
    this.wild = wild;
    if (this.watched) {
      car.step(dt, { go: 0, back: car.speed > 0.5 ? 0.7 : 0, steer: 0 });
      look.draw(car, dt, this.height, view.canvas.height);
      return;
    }
    const steer = (press("left") ? 1 : 0) - (press("right") ? 1 : 0) || thumb.steer;
    const beside = this.time < this.told + 22 ? this.lookout.herd : null;
    if (this.self) {
      if (wild && !beside) this.head(wild);
      const want = !beside ? Math.min(CRUISE, EASY * car.top) : Math.hypot(beside.home[0] - car.x, beside.home[1] - car.z) < 105 ? WATCH : 2 * WATCH;
      car.step(dt, { go: car.speed < want ? Math.min(1, 0.35 + want - car.speed) : 0, back: car.speed > want + 1.5 ? 0.45 : 0, steer });
    } else car.step(dt, { go: press("go") || thumb.go ? 1 : 0, back: press("back") || thumb.back ? 1 : 0, steer });
    if (this.time > this.asked + 1 || this.asked > this.time) {
      this.asked = this.time;
      void this.roads(car.x, car.z).catch(() => {}); // asked again in a second
    }
    look.draw(car, dt, this.height, view.canvas.height);
    // The camera swings round behind the car a moment after it turns, and comes back there when nobody is looking around.
    const v = Math.abs(car.speed);
    if (chase.held) this.handAt = this.time; // not while they're still looking
    this.behind = wrap(this.behind + wrap(car.yaw - this.behind) * (1 - Math.exp(-dt * (2.2 + 0.1 * v))));
    if (v > 1.5 && this.time > this.handAt + 1.8 && !(this.self && beside)) {
      const back = 1 - Math.exp(-dt * 2);
      chase.yaw = wrap(chase.yaw) * (1 - back);
      chase.pitch += (DOWN - chase.pitch) * back;
      chase.far += (this.reach() - chase.far) * back;
    }
    if (wild) this.spot(dt, wild);
    if (this.self && beside && this.time > this.handAt + 1.8) {
      // Turn to look at them, as far as a passenger would.
      const to = wrap(Math.atan2(-(beside.home[1] - car.z), beside.home[0] - car.x) - this.behind);
      chase.yaw += (Math.min(1.25, Math.max(-1.25, to * 0.8)) - chase.yaw) * (1 - Math.exp(-dt * 1.6));
    }
    this.keepClear(dt);
    chase.lift += ((this.self ? -0.03 : 0.13) - chase.lift) * Math.min(1, 2 * dt); // no thumbs to keep clear of
    chase.hold(look.seat, this.behind + this.swing, dt);
    const { camera } = view, fov = (innerWidth < innerHeight ? 64 : 50) + 9 * Math.min(1, v / 29), near = view.roadside?.group.parent ? camera.near : 1; // the film look sets its own
    if (Math.abs(camera.fov - fov) > 0.05 || camera.near !== near) {
      camera.fov += (fov - camera.fov) * Math.min(1, 3 * dt);
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    if (view.film) look.box(view.film.keep);
    this.tell(dt, v, !!steer || press("go") || thumb.go || press("back") || thumb.back);
  }
  /** Being driven: go where the nearest animals are that can be seen from a road. */
  private head(wild: Wild) {
    const { car, ways, bound } = this;
    if (bound && (!wild.herds.includes(bound.herd) || (car.on?.bit === bound.on.bit && Math.hypot(car.x - bound.on.x, car.z - bound.on.z) < 25) || this.time > bound.since + 300)) {
      // There, or no longer worth it. If they weren't seen on the way, something hides them.
      this.been.add(bound.herd);
      this.bound = car.trip = null;
    }
    const lost = this.bound && car.on && !car.trip?.has(car.on.bit) && car.on.bit !== this.bound.on.bit;
    if ((this.bound && !lost) || !car.on || this.time < this.planned + 3) return;
    this.planned = this.time;
    this.bound = car.trip = null;
    const off = (o: Herd) => Math.hypot(o.home[0] - car.x, o.home[1] - car.z), some: { herd: Herd; on: On }[] = [];
    for (const herd of wild.herds.filter((o) => !this.been.has(o)).sort((a, b) => off(a) - off(b))) {
      const on = ways.near(...herd.home, 120, undefined, (w) => w.feel !== "paved");
      if (on && !wild.hides(herd, on.x, on.z)) some.push({ herd, on });
      if (some.length === 6) break;
    }
    const found = some.length ? ways.trip(car.on, car.heading, some.map((o) => o.on)) : null;
    if (!found) return;
    this.bound = { ...some[found.to], since: this.time };
    car.trip = found.trip;
  }
  /** Point out animals beside the road. */
  private spot(dt: number, wild: Wild) {
    const { car } = this, saw = this.lookout.look(dt, wild.herds, car.x, car.z, car.heading, (o) => wild.hides(o, car.x, car.z));
    if (!saw) return;
    this.told = this.time;
    this.been.add(saw.herd);
    if (this.bound?.herd === saw.herd) this.bound = this.car.trip = null;
    mark(saw.herd.group.kind);
    // Said once in a drive: nobody has seen these ones.
    fill(this.how, h("span", {}, `${wild.called(saw.herd)} ${saw.side === "ahead" ? "ahead" : `on the ${saw.side}`}`, this.owned ? "" : h("small", {}, "Made up, in a likely place")), h("button", { id: "look", onclick: () => this.watch(saw.herd) }, "Look"));
    this.owned = true;
    this.how.classList.remove("gone");
  }
  /** Swing the camera round a tree that would be between it and the car, or else bring it in. */
  private keepClear(dt: number) {
    const { chase, look: { seat }, car, land: { view } } = this, c = Math.cos(chase.pitch), up = Math.sin(chase.pitch);
    const way = (turn: number): [number, number, number] => { const a = this.behind + chase.yaw + turn; return [-Math.cos(a) * c, up, Math.sin(a) * c]; };
    if (this.time > this.felt + 0.2 || this.felt > this.time) {
      this.felt = this.time;
      this.crowns = [];
      const [hx, hz] = car.heading, soon = 0.7 * car.speed;
      view.forest.crowns(car.x, car.z, chase.far + 2 + Math.abs(soon), (x, z, r, tall, kind) => this.crowns.push({ x, z, r, tall, kind, foot: view.terrain.heightAt(x, z) }));
      this.rough.trees = this.crowns;
      // Not while they're looking round themselves.
      this.past = this.time < this.handAt + 1.8 ? 0 : pastLeaves(this.crowns, [0, 0.5, 1].map((k) => [seat.x + hx * soon * k, seat.y, seat.z + hz * soon * k]), way, this.past);
    }
    this.swing += (this.past - this.swing) * (1 - Math.exp(-dt * 2.5));
    const room = clearTo(this.crowns, [seat.x, seat.y, seat.z], way(this.swing), chase.far);
    const was = Math.min(chase.room, chase.far);
    chase.room = was + (room - was) * (1 - Math.exp(-dt * (room < was ? 7 : 1.2)));
  }
  private shown = "";
  private tell(dt: number, v: number, busy: boolean) {
    const { car } = this, mph = String(Math.round(v * 2.237)), road = car.end(car.x, car.z)!.far < 40 ? "As far as you can go" : (car.on?.over ?? Infinity) > SHOULDER ? "Off the road" : car.on!.way.name, now = `${mph}|${road}`;
    if (now !== this.shown) {
      this.shown = now;
      this.dash.speed.textContent = mph;
      this.dash.road.textContent = road;
    }
    if (this.time > this.told + 14 && (this.time > 6 || (busy && this.time > 3))) this.how.classList.add("gone");
    this.stuck = (car.on?.over ?? Infinity) > (v < 1.5 ? 2 : SHOULDER) ? this.stuck + dt : 0;
    this.back.hidden = this.stuck < 1.5;
    if (!this.from.hidden && car.gone > this.sat + 30) this.pick(false);
    this.from.hidden = car.gone > this.sat + 30;
  }
}
