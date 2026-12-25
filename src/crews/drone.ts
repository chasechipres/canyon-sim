// The drone: a camera that circles the fire by itself, in plain colours or as a heat picture, with the hottest places marked.
// It's a way of looking, not part of the firefighters' response, and it changes nothing about the fire.
import * as THREE from "three";
import { feet, h } from "../app/dom.ts";
import type { App } from "../app/state.ts";
import { SETTINGS } from "../sim/settings.ts";
import type { Chase } from "./chase.ts";
import { Heat } from "./heat.ts";
import { burningHomes, hottest, type HotSpot } from "./hotspots.ts";

/** Hot places marked, seconds between looks for them, and metres a second round the fire. */
const MOST = 5, EVERY = 0.4, SPEED = 14;

export class Drone {
  readonly marks = h("div", { className: "marks hots" });
  private readonly heat = new Heat();
  private readonly aim = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private far = 600;
  /** Someone set the distance by hand. */
  private byHand = false;
  /** The hot place it circles, or the whole fire. */
  private close: HotSpot | null = null;
  private wait = 0;
  private spots: { spot: HotSpot; at: THREE.Vector3; el: HTMLButtonElement }[] = [];
  on = false;
  hot = true;

  constructor(private readonly app: App, private readonly chase: Chase) {}

  begin() {
    const { view } = this.app;
    this.on = true;
    this.close = null;
    this.byHand = false;
    this.wait = 0;
    this.look();
    this.aim.copy(this.to);
    const d = view.controls.target.clone().sub(view.camera.position);
    this.chase.near = 60;
    this.chase.begin(Math.atan2(-d.z, d.x), 0.72, this.far);
    this.chase.onHand = () => (this.byHand = true);
    this.setHot(this.hot);
  }
  end() {
    this.on = false;
    this.app.view.lens = null;
    this.chase.onHand = () => {};
    this.marks.replaceChildren();
    this.spots = [];
  }
  setHot(on: boolean) {
    this.hot = on;
    this.app.view.lens = on ? this.heat.draw : null;
  }
  whole() {
    this.close = null;
    this.byHand = false;
    this.wait = 0;
  }
  get closeUp(): boolean {
    return !!this.close;
  }
  /** Height above the ground, m. */
  get up(): number {
    const { camera: { position: p }, terrain } = this.app.view;
    return p.y - terrain.heightAt(p.x, p.z);
  }
  get hottest(): HotSpot | null {
    return this.spots[0]?.spot ?? null;
  }

  /** See what's burning now, and where. */
  private look() {
    const { app } = this, { session, view } = app, f = session.frame;
    if (!f) return;
    const { spots, around } = hottest(f, session.now, MOST), ground = (x: number, z: number) => new THREE.Vector3(x, view.terrain.heightAt(x, z), z);
    // A place keeps its button while the fire stays near it, so they don't hop about.
    const old = this.spots;
    this.spots = spots.map((spot, k) => {
      const at = ground(...app.cellWorld(spot.col, spot.row)), near = old.findIndex((o) => Math.hypot(o.at.x - at.x, o.at.z - at.z) < 160), was = near < 0 ? null : old.splice(near, 1)[0];
      const el = was?.el ?? h("button", { className: "hot" });
      el.replaceChildren(h("b", {}, String(k + 1)), `${feet(spot.tall)} flames`);
      el.onclick = () => {
        this.close = spot;
        this.byHand = false;
        this.wait = 0;
      };
      if (!was) this.marks.append(el);
      return { spot, at: was ? was.at.lerp(at, 0.6) : at, el };
    });
    old.forEach((o) => o.el.remove());
    if (this.close) {
      // Follow the hottest place near the one that was chosen, as the fire moves on.
      const c = this.close, near = spots.filter((s) => Math.hypot(s.col - c.col, s.row - c.row) < 40).sort((a, b) => Math.hypot(a.col - c.col, a.row - c.row) - Math.hypot(b.col - c.col, b.row - c.row))[0];
      if (near) this.close = near;
      this.to.copy(ground(...app.cellWorld(this.close.col, this.close.row)));
      if (!this.byHand) this.far = 230;
    } else if (around) {
      const [x0, z0] = app.cellWorld(around.c0, around.r0), [x1, z1] = app.cellWorld(around.c1, around.r1), tall = innerHeight > innerWidth ? 1.5 : 1;
      this.to.copy(ground((x0 + x1) / 2, (z0 + z1) / 2));
      if (!this.byHand) this.far = Math.min(4200, 260 + 0.95 * tall * Math.hypot(x1 - x0, z1 - z0));
    } else if (!this.to.lengthSq() && session.spec.starts[0]) this.to.copy(ground(...app.cellWorld(session.spec.starts[0].col, session.spec.starts[0].row)));
    const list = burningHomes(f, session.now, 60 * (app.numbers.homeBurns ?? SETTINGS.homeBurns.value)).filter((b) => b.k < view.buildings.count).sort((a, b) => b.hot - a.hot);
    this.heat.homes.forEach((v, k) => {
      const b = list[k], c = b && view.buildings.center(b.k), area = b ? app.first.features.buildings[b.k].area : 0;
      if (c) v.set(c[0], c[1], Math.sqrt(area) / 2, b.hot);
      else v.set(0, 0, 0, 0);
    });
  }

  tick(dt: number) {
    if (!this.on) return;
    if ((this.wait -= dt) <= 0) {
      this.wait = EVERY;
      this.look();
    }
    const { chase } = this, { view } = this.app;
    this.aim.lerp(this.to, 1 - Math.exp(-dt * 1.6));
    if (!this.byHand) chase.far += (this.far - chase.far) * (1 - Math.exp(-dt * 1.2));
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) chase.yaw += (SPEED * dt) / Math.max(120, Math.cos(chase.pitch) * chase.far);
    chase.hold(this.aim, 0, dt);
    view.camera.updateMatrixWorld();
    const taken: [number, number][] = [];
    for (const s of this.spots) {
      const at = view.project(s.at), room = at && at[0] > 0 && at[1] > 0 && at[0] < innerWidth && at[1] < innerHeight && taken.every(([x, y]) => Math.abs(x - at[0]) > 96 || Math.abs(y - at[1]) > 30);
      s.el.hidden = !room;
      if (!room) continue;
      taken.push(at);
      s.el.style.transform = `translate(${Math.round(at[0])}px, ${Math.round(at[1])}px)`;
    }
  }
}
