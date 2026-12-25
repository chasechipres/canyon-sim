// Watching the firefighters and flying the drone: the small card with what you're looking at, and the camera that follows it.
// main.ts fetches this the first time it's wanted, so it adds nothing to the first view.
import "./watch.css";
import * as THREE from "three";
import { clock, feet, fill, h, mph, plural } from "../app/dom.ts";
import type { App } from "../app/state.ts";
import { RESPONSES } from "../sim/response.ts";
import { SETTINGS } from "../sim/settings.ts";
import { Chase } from "./chase.ts";
import { Drone } from "./drone.ts";
import { landFor, placeFor, type Place } from "./land.ts";
import { Marks, icon } from "./marks.ts";
import { CRAFT, Roster, flies, latest, stands, type Craft, type Unit } from "./roster.ts";
import { Stage, builtBy, type Pose } from "./stage.ts";

type Mode = "closed" | "crews" | "follow" | "drone";
const ORDER = Object.keys(CRAFT) as Craft[];
/** Fire seconds a second that suit each: a plane is gone in a blink at the usual speed. */
const SLOW = { air: 10, ground: 60 };
/** Metres behind, and the angle down, at first. */
const STAND: Record<Craft, [number, number]> = { engine: [42, 0.55], crew: [40, 0.55], dozer: [36, 0.55], helicopter: [75, 0.26], tanker: [115, 0.2] };
/** Lowest an aircraft is ever drawn, m above the ground, except over water. */
const LOWEST = 14;
const BIG = RESPONSES[RESPONSES.length - 1];

export class Watch {
  private readonly stage: Stage;
  private readonly marks: Marks;
  private readonly chase: Chase;
  private readonly drone: Drone;
  private readonly card = h("section", { className: "watch", hidden: true, ariaLabel: "What you're watching" });
  private place: Place | null = null;
  private asking: object | null = null;
  private roster: Roster | null = null;
  private heard: readonly unknown[] | null = null;
  private frameRun = -1;
  private readonly poses = new Map<Unit, Pose>();
  private mode: Mode = "closed";
  private unit: Unit | null = null;
  /** The name of the one being followed, to find it again when the fire is run again. */
  private name = "";
  private spin = 0;
  private yaw = 0;
  private readonly aim = new THREE.Vector3();
  private shown = "";
  private live: Record<string, HTMLElement> = {};
  /** The speed to go back to. */
  private usual: { was: number; set: number } | null = null;
  private skipTo: { was: number } | null = null;

  constructor(private readonly app: App) {
    const { view } = app;
    this.stage = new Stage(view.terrain);
    view.add(this.stage.group);
    this.chase = new Chase(view);
    this.drone = new Drone(app, this.chase);
    this.marks = new Marks((units) => this.pick(units));
    const ui = document.getElementById("ui")!;
    ui.prepend(this.marks.el, this.drone.marks);
    ui.append(this.card);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.mode !== "closed") this.close();
    });
    app.on(() => (this.shown = ""));
  }

  // ---------------------------------------------------------------- what to watch
  open(what: "crews" | "drone") {
    if (what === "drone") {
      if (this.mode === "drone") return this.close();
      this.unit = null;
      this.mode = "drone";
      this.slow(SLOW.ground);
      this.drone.begin();
    } else {
      if (this.mode === "crews" || this.mode === "follow") return this.close();
      this.leave();
      this.mode = "crews";
    }
    this.shown = "";
  }
  private leave() {
    if (this.drone.on) this.drone.end();
    this.unit = null;
    this.chase.end();
    this.quick();
  }
  close() {
    this.leave();
    this.mode = "closed";
    this.shown = "";
  }
  private pick(units: Unit[]) {
    // Tapping a pile again and again goes through it.
    const k = this.unit ? units.indexOf(this.unit) : -1;
    this.follow(units[(k + 1) % units.length]);
  }
  private follow(u: Unit) {
    if (this.drone.on) this.drone.end();
    this.mode = "follow";
    this.unit = u;
    this.name = u.name;
    this.shown = "";
    const [far, pitch] = STAND[u.craft], at = this.poses.get(u);
    this.yaw = at?.yaw ?? 0;
    this.chase.near = 26;
    // Behind an aircraft. The others are seen with the fire beyond them.
    const back = innerWidth < innerHeight ? far * 1.2 : far;
    this.chase.begin(flies(u.craft) || !at ? 0 : this.clear(at, pitch, back), pitch, back);
    this.slow(flies(u.craft) ? SLOW.air : SLOW.ground);
  }
  /** Which way to look at someone on the ground: toward the fire, or as near to that as no house or hill is in the way. */
  private clear(at: Pose, pitch: number, far: number): number {
    const [x, z] = this.fireAt(), { buildings, terrain } = this.app.view, list = this.app.first.features.buildings, toward = Math.atan2(at.z - z, x - at.x);
    for (const turn of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3, 3.1]) {
      let open = true;
      for (let d = 4; d < far * Math.cos(pitch) && open; d += 3) {
        const px = at.x - Math.cos(toward + turn) * d, pz = at.z + Math.sin(toward + turn) * d, up = at.y + 2 + d * Math.tan(pitch) - terrain.heightAt(px, pz), k = buildings.pick(px, pz);
        open = up > (k < 0 ? 1 : (list[k].ridge ?? list[k].height) + 2);
      }
      if (open) return toward + turn;
    }
    return toward;
  }
  private slow(to: number) {
    const { session: s } = this.app;
    this.skipTo = null;
    if (s.speed <= to) return;
    this.usual ??= { was: s.speed, set: to };
    this.usual.set = s.speed = to;
    if (to === SLOW.air) this.app.notice("Slowed to 10 seconds a second, so you can follow it");
  }
  private quick() {
    const { session: s } = this.app;
    if (this.usual && s.speed === this.usual.set) s.speed = this.usual.was; // unless they've picked another since
    this.usual = null;
  }

  private send() {
    this.app.record = false;
    this.app.setNumbers({ ...this.app.numbers, ...BIG.sends });
    this.app.notice("A big response is on its way. The same fire runs again, now with them in it.", 8);
  }
  /** Run on until the first ones are there. */
  private skip() {
    const { session: s } = this.app;
    this.skipTo = { was: s.speed };
    s.speed = 3600;
    s.playing = true;
  }

  // ---------------------------------------------------------------- every frame
  tick(dt: number) {
    const { app } = this, { session: s } = app;
    this.spin += dt;
    if (!s.spec.starts.length && this.mode !== "closed") this.close();
    if (app.first.window !== this.place?.window && this.asking !== app.first.window) {
      const w = (this.asking = app.first.window);
      placeFor(app).then((p) => {
        if (app.first.window === w) this.place = p;
      }, () => app.notice("Couldn't work out where the firefighters are: part of the map didn't load."));
    }
    this.listen();
    if (this.skipTo && this.roster?.units.length) {
      s.speed = this.skipTo.was;
      this.skipTo = null;
    }
    const { roster } = this;
    this.stage.tall.value = app.view.canvas.height;
    if (roster) this.stage.draw(roster, s.now, this.spin, this.poses, (u) => this.where(u));
    this.stage.group.visible = !!roster;
    if (this.drone.on) this.drone.tick(dt);
    else if (this.unit) this.keepUp(dt);
    this.mark();
    this.say();
  }
  /** Start over when the fire is run again, and take in what's new. */
  private listen() {
    const { session: s } = this.app, run = s.frame?.run ?? -1;
    if (this.place && this.place.window !== this.app.first.window && this.roster) return; // the new place is on its way
    if (!this.place || !s.spec.starts.length) {
      this.roster = null;
      return;
    }
    if (s.shifts !== this.heard || run !== this.frameRun || !this.roster) {
      this.heard = s.shifts;
      this.frameRun = run;
      this.stage.clear();
      this.roster = new Roster(landFor(this.app, this.place));
    }
    this.roster.hear(s.shifts);
    if (this.unit && !this.roster.units.includes(this.unit)) {
      const same = this.roster.units.find((u) => u.name === this.name);
      if (same) this.unit = same;
      else {
        this.leave();
        this.mode = "crews";
        this.shown = "";
      }
    }
  }

  private where(u: Unit): Pose | null {
    const { session: s, view } = this.app, t = s.now;
    if (t < u.from || t > u.until) return null;
    if (!u.flight) {
      const a = stands(u, t);
      return { x: a.x, z: a.z, y: view.terrain.heightAt(a.x, a.z), yaw: Math.atan2(-a.dz, a.dx), speed: a.pace, up: 0 };
    }
    let a = u.flight.at(t);
    if (!a || !this.place) return null;
    if (s.playing && s.speed > SLOW.ground && u !== this.unit) {
      // Hours a minute would turn flights into flicker. Until the clock slows down, they circle over the fire at their own pace.
      const n = this.roster!.units.indexOf(u), r = 700 + 90 * (n % 7), v = 60, w = v / r, k = w * this.spin + n * 2.4, [x, z] = this.fireAt();
      a = { x: x + r * Math.cos(k), z: z + r * Math.sin(k), up: 260 + 35 * (n % 5), vx: -v * Math.sin(k), vz: v * Math.cos(k), vu: 0 };
    }
    const ground = view.terrain.heightAt(a.x, a.z), y = Math.max(this.place.calm(a.x, a.z) + a.up, ground + LOWEST), speed = Math.hypot(a.vx, a.vz);
    const last = this.poses.get(u);
    return { x: a.x, z: a.z, y, yaw: speed > 1 ? Math.atan2(-a.vz, a.vx) : (last?.yaw ?? 0), speed, up: y - ground };
  }
  /** About the middle of what has burned. */
  private fireAt(): [number, number] {
    const b = this.app.session.frame?.box;
    return b?.w ? this.app.cellWorld(b.c + b.w / 2, b.r + b.h / 2) : [0, 0];
  }

  private keepUp(dt: number) {
    const u = this.unit!, at = this.poses.get(u), { view } = this.app;
    if (at) {
      this.aim.set(at.x, at.y + (flies(u.craft) ? 1 : 2), at.z);
      const turn = Math.atan2(Math.sin(at.yaw - this.yaw), Math.cos(at.yaw - this.yaw));
      this.yaw += turn * (1 - Math.exp(-dt * 2.5));
    } else {
      const [x, z] = this.fireAt(); // off the map: look at the fire meanwhile
      this.aim.lerp(new THREE.Vector3(x, view.terrain.heightAt(x, z) + 300, z), 1 - Math.exp(-dt));
    }
    this.chase.hold(this.aim, flies(u.craft) ? this.yaw : 0, dt);
    view.camera.updateMatrixWorld();
  }

  private readonly screen = new Map<Unit, [number, number]>();
  private readonly point = new THREE.Vector3();
  private mark() {
    this.screen.clear();
    if (!this.drone.on) for (const [u, at] of this.poses) {
      const p = this.app.view.project(this.point.set(at.x, at.y + (flies(u.craft) ? 6 : 5), at.z));
      if (p) this.screen.set(u, p);
    }
    this.marks.draw(this.screen, this.unit);
  }

  // ---------------------------------------------------------------- the card
  /** Build the card when what it's about changes, then only fill in the numbers. */
  private say() {
    const { card, mode, unit, roster } = this, { session: s } = this.app, there = this.there();
    document.body.toggleAttribute("data-watch", mode !== "closed");
    for (const [id, on] of [["watch-crews", mode === "crews" || mode === "follow"], ["watch-drone", mode === "drone"]] as const) document.getElementById(id)?.setAttribute("aria-pressed", String(on));
    card.hidden = mode === "closed";
    if (card.hidden) return;
    const sent = !!s.shifts.length || !!s.spec.crews || ["engines", "handCrews", "dozers", "aircraft"].some((k) => (this.app.numbers[k as "engines"] ?? 0) > 0);
    const key = mode === "crews" ? `crews ${sent} ${roster?.units.length ? "there" : ""} ${ORDER.map((c) => there.filter((u) => u.craft === c).length)}` : mode === "follow" ? `follow ${unit!.name} ${there.length}` : `drone ${this.drone.hot} ${this.drone.closeUp}`;
    if (key !== this.shown) {
      this.shown = key;
      this.live = {};
      fill(card, ...(mode === "crews" ? this.list(sent, there) : mode === "follow" ? this.about(unit!, there) : this.droneCard()));
    }
    const put = (k: string, v: string) => {
      const el = this.live[k];
      if (el && el.textContent !== v) el.textContent = v;
    };
    if (mode === "follow") {
      const u = unit!, at = this.poses.get(u), t = s.now;
      put("doing", t < u.from ? "Not here yet" : t > u.until ? "Gone home" : (latest(u.doing, t)?.text ?? ""));
      put("built", feet(builtBy(u, t)));
      put("speed", at ? (at.speed < 0.2 ? "Stopped" : mph(at.speed)) : "–");
      put("up", at ? feet(at.up) : "–");
      put("load", u.full.some((f) => t >= f.from && t < f.to) ? "Full" : "Empty");
      put("drops", String(u.drops.filter((d) => d.t <= t).length));
    } else if (mode === "drone") {
      put("up", feet(this.drone.up));
      put("hot", this.drone.hottest ? feet(this.drone.hottest.tall) : "None now");
    }
  }
  private there(): Unit[] {
    const t = this.app.session.now;
    return (this.roster?.units ?? []).filter((u) => t >= u.from && t <= u.until);
  }
  private head(title: string, craft?: Craft, ...more: (Node | null)[]) {
    return h("div", { className: "head" }, craft ? icon(craft) : null, h("h2", {}, title), ...more, h("button", { className: "x", ariaLabel: "Stop watching", onclick: () => this.close() }, "×"));
  }
  private fact(key: string, label: string) {
    const v = (this.live[key] = h("dd"));
    return [h("dt", {}, label), v];
  }

  private list(sent: boolean, there: Unit[]): Node[] {
    const { session: s } = this.app;
    if (!sent) return [this.head("Firefighters"),
      h("p", {}, "Nobody has been sent to this fire. Send a big first response? The same fire runs again, and burns differently with them there."),
      h("div", { className: "row" }, h("button", { id: "watch-send", className: "primary", onclick: () => this.send() }, "Send them"), h("small", {}, "12 engines, 2 hand crews, 2 bulldozers and 8 aircraft. You can change that on the Fire tab."))];
    if (!there.length) {
      const first = this.roster?.units[0]?.from, wait = this.app.numbers.firstCrews ?? SETTINGS.firstCrews.value;
      return [this.head("Firefighters"), h("p", {}, first !== undefined ? `The first arrive at ${clock(s.spec.start + first * 1000)}.` : s.spec.crews ? "They haven't arrived yet." : `The first arrive about ${plural(wait, "minute")} after the fire starts.`),
        h("div", { className: "row" }, h("button", { id: "watch-skip", onclick: () => this.skip() }, "Skip to then"))];
    }
    const rows = ORDER.map((c) => there.filter((u) => u.craft === c)).filter((l) => l.length).map((l) => h("button", { className: "kind", "data-craft": l[0].craft, onclick: () => this.pick(l) }, icon(l[0].craft), h("span", {}, l.length > 1 ? CRAFT[l[0].craft].many : CRAFT[l[0].craft].one), h("b", {}, String(l.length))));
    return [this.head("Firefighters"), h("div", { className: "kinds-here" }, ...rows), h("small", {}, "Tap one to follow it, here or on the map. Who's there, when, and the line they build come from the simulation. Their exact places, routes and flights are a guess.")];
  }

  private about(u: Unit, there: Unit[]): Node[] {
    const all = ORDER.flatMap((c) => there.filter((q) => q.craft === c)), step = (by: number) => () => {
      if (all.length) this.follow(all[(Math.max(0, all.indexOf(u)) + by + all.length) % all.length]);
    };
    const go = (label: string, text: string, by: number) => h("button", { className: "x", ariaLabel: label, onclick: step(by) }, text), air = flies(u.craft);
    const doing = (this.live.doing = h("p", { className: "doing", role: "status" }));
    return [this.head(u.name, u.craft, go("The one before", "‹", -1), go("The next one", "›", 1)), doing,
      h("dl", { className: "facts" }, ...this.fact("speed", "Speed"), ...(air ? [...this.fact("up", "Above the ground"), ...this.fact("load", u.craft === "tanker" ? "Retardant" : "Water"), ...this.fact("drops", "Drops so far")] : []), ...this.fact("built", air ? "Edge held by its drops" : "Line built")),
      h("small", {}, air ? "Its flights are a guess. The edge held by drops comes from the simulation." : "Its exact place is a guess. The line comes from the simulation.")];
  }

  private droneCard(): Node[] {
    const { drone } = this, pick = (hot: boolean, label: string) => h("button", { "aria-pressed": String(drone.hot === hot), onclick: () => drone.setHot(hot) }, label);
    return [this.head("Drone"), h("div", { className: "row" }, pick(true, "Heat"), pick(false, "Plain"), drone.closeUp ? h("button", { onclick: () => drone.whole() }, "Whole fire") : null),
      ...(drone.hot ? [h("div", { className: "scale" }, h("i"), h("span", {}, "Coals"), h("span", {}, "Flames"), h("span", {}, "Strongest"))] : []),
      h("dl", { className: "facts" }, ...this.fact("hot", "Tallest flames"), ...this.fact("up", "Height")),
      h("small", {}, `${drone.closeUp ? "Drag to swing round, pinch or scroll to go closer." : "The hottest places are numbered. Tap one to go closer."} ${drone.hot ? "Colours show the simulated flames and coals, not a measured temperature." : ""}`)];
  }
}
