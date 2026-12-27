// Pins on a few places people look for, over the picture and always the same small size. One goes away while a hill hides its place, or while
// they're with an animal. A tap flies there. They're words on the page and not part of the drawing, so they stay sharp in any light and weather.
import * as THREE from "three";
import type { Meta } from "../map/decode.ts";
import type { View } from "../scene/view.ts";
import { h } from "./dom.ts";

/** Metres east and north of the region's corner, how far off a tap stops, m, by eye, and how high over the ground the pin hangs, m. */
export const PLACES = [
  // The highest ground the lidar has there. The official place (USGS GNIS 1429598) is 9 m away.
  // It hangs over the radio towers, the tallest 61 m: on the ground, its name would hide them from far away.
  { name: "Lewis Peak", at: [3824, 10511.7], far: 1500, up: 65 },
  // On the road's own line (OpenStreetMap, "West Elk Road"), over 100 m from any building.
  { name: "Elk Road", at: [3015.4, 6117.4], far: 700, up: 0 },
  // On Tollgate Canyon Road's own line (OpenStreetMap), by the I-80 ramps and 10 m from where a drive starts (MOUTH in explore/drive.ts).
  { name: "Tollgate Entrance", at: [4689.3, 1630.9], far: 700, up: 0 },
] as const;
/** Seconds between looks at whether a hill is in the way, a pin at a time. */
const LOOK = 0.12;
/** How far a finger may miss, px. */
const MISS = 8;
/** How close to the screen's edge a pin still shows, px. */
const EDGE = 12;

export class Pins {
  private readonly pins;
  private readonly ray = new THREE.Ray();
  private readonly v = new THREE.Vector3();
  private wait = 0;
  private turn = 0;
  private readonly layer: HTMLElement;
  private readonly view: View;

  constructor(view: View, meta: Meta) {
    this.view = view; // not in the arguments: the tests run this file as it is, and Node can't take that shorthand
    const half = meta.size_m / 2;
    this.pins = PLACES.map(({ name: what, at: [e, n], far, up }) => {
      const x = e - half, z = half - n, go = async () => {
        await view.terrain.under(x, z);
        view.lookAt(x, z, far);
      };
      const name = h("span", {}, what);
      return { x, z, up, go, name, seen: false, half: 0, el: h("button", { className: "pin off", ariaLabel: `Fly to ${what}`, onclick: () => void go() }, name) };
    });
    this.layer = h("div", { className: "pins" }, ...this.pins.map((p) => p.el));
    view.canvas.after(this.layer);
    // Fingers and the mouse go through to the canyon, so a drag can start on a pin: its taps come from there too.
    view.controls.onTap = (px, py) => void this.pins.find(({ el, name }) => {
      const r = name.getBoundingClientRect();
      return !el.classList.contains("off") && r.width && px > r.left - MISS && px < r.right + MISS && py > r.top - MISS && py < r.bottom + MISS;
    })?.go();
  }

  /** Every picture, once the camera is where it's drawn from. */
  tick(dt: number) {
    const { view: { camera, terrain, controls }, v, pins } = this;
    this.layer.inert = controls.busy; // in the car they only show the way
    camera.updateMatrixWorld();
    if ((this.wait -= dt) < 0) {
      this.wait = LOOK;
      const p = pins[this.turn++ % pins.length], y = terrain.heightAt(p.x, p.z), { ray } = this;
      // From a little above the ground, so the rise it stands on doesn't count. No height yet: it isn't loaded.
      const far = v.set(p.x, y + 10, p.z).distanceTo(camera.position);
      ray.set(camera.position, v.sub(camera.position).divideScalar(far));
      p.seen = y !== 0 && (terrain.hit(ray)?.distanceTo(ray.origin) ?? far) > 0.96 * far - 10;
    }
    for (const p of pins) {
      const { x, z, up, seen, el, name } = p;
      v.set(x, terrain.heightAt(x, z) + up, z).project(camera);
      const px = ((v.x + 1) / 2) * innerWidth, on = seen && v.z < 1 && px > EDGE && px < innerWidth - EDGE && Math.abs(v.y) < 1;
      el.classList.toggle("off", !on);
      if (!on) continue;
      el.style.transform = `translate(${px.toFixed(1)}px, ${(((1 - v.y) / 2) * innerHeight).toFixed(1)}px) translate(-50%, -100%)`;
      // Beside the edge of the screen the name moves over to stay whole.
      const room = (p.half ||= el.offsetWidth / 2) + 6;
      name.style.translate = `${(Math.max(room, Math.min(innerWidth - room, px)) - px).toFixed(1)}px`;
    }
  }
}
