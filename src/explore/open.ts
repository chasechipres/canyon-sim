// Exploring with nothing being simulated: a car to drive on the canyon's roads, and the animals that live here. This much comes with the
// page, so its two buttons are always there however slow the rest is. It fetches the car when someone gets in and the animals when the camera comes down near the ground.
//   exploring(...) puts two buttons in the row it's given. Call .tick(dt) every picture while exploring, and .away() when a
//   simulation opens: the car and the animals go, and come back with the next tick.
import { h } from "../app/dom.ts";
import type { Meta } from "../map/decode.ts";
import type { Pictures } from "../scene/models.ts";
import type { View } from "../scene/view.ts";
import { EVENING } from "../weather/presets.ts";
import type { Drive } from "./drive.ts";
import type { Wild } from "./wild.ts";

/** What the car and the animals need of the page. */
export interface Land {
  meta: Meta;
  view: View;
  /** The day it is, for coats, antlers and who is where. */
  date: number;
  /** Metres east and north of the region's corner, from a place in the picture and back. */
  place(x: number, z: number): [number, number];
  world(e: number, n: number): [number, number];
  say(text: string, seconds?: number): void;
}

/** Animals are fetched once the camera is this low, m above the ground: lower than where you arrive. */
const LOW = 250;

export class Exploring {
  drive: Drive | null = null;
  wild: Wild | null = null;
  private free = true;
  private coming: { drive?: Promise<Drive>; wild?: Promise<Wild> } = {};
  private again = 0;
  private readonly out: HTMLButtonElement;

  /** @param still stops the slow sway of the first look */
  constructor(private readonly land: Land, row: HTMLElement, private readonly still: () => void, private readonly from?: Pictures) {
    this.out = h("button", { id: "drive", onclick: () => void this.getIn() }, "Drive");
    row.append(this.out, h("button", { id: "animals", onclick: () => void this.findOne() }, "Find animals"));
  }

  private async pictures(): Promise<Pictures> {
    return this.from ?? (await import("../scene/models.ts")).fromSite;
  }
  private async getIn() {
    this.out.disabled = true;
    this.still();
    try {
      this.drive ??= await (this.coming.drive ??= Promise.all([import("./drive.ts"), this.pictures()]).then(([m, from]) => m.Drive.load(this.land, from)));
      if (this.free && !(await this.drive.begin(() => this.free))) this.land.say("There's no road near here. Move closer to one and try again.");
    } catch (e) {
      console.warn(`the car didn't load: ${(e as Error).message}`);
      this.coming.drive = undefined;
      this.land.say("The car didn't load. Try again.");
    }
    this.out.disabled = false;
  }
  private animals(): Promise<Wild> {
    return (this.coming.wild ??= Promise.all([import("./wild.ts"), this.pictures()]).then(([m, from]) => m.Wild.load(this.land, from)).then((w) => (this.wild = w)));
  }
  private failed = (e: Error) => {
    console.warn(`the animals didn't load: ${e.message}`);
    this.coming.wild = undefined;
    this.again = performance.now() + 20000;
  };
  private async findOne() {
    const { land } = this;
    this.still();
    try {
      const herd = await (await this.animals()).find();
      if (!herd || !this.free) return void (herd || land.say("No animals would live around here. Try further up the canyon."));
      const { NAMES } = await import("./wild.ts"), n = herd.animals.length, name = NAMES[herd.group.kind], { view } = land;
      await view.terrain.under(...herd.home);
      if (!this.free) return;
      const { from, to } = this.wild!.stand(herd), eye = view.camera.position;
      view.flyTo(eye.clone().set(...from), eye.clone().set(...to), matchMedia("(prefers-reduced-motion: reduce)").matches);
      land.say(`${n === 1 ? `A ${name[1]}` : `${name[0]}, ${n} together`}. A likely place, not a sighting.`, 8);
    } catch (e) {
      this.failed(e as Error);
      land.say("The animals didn't load. Try again.");
    }
  }

  tick(dt: number) {
    const { land: { view }, drive, wild } = this, p = view.camera.position;
    this.free = true;
    drive?.tick(dt);
    if (wild) wild.tick(dt, drive?.threat ?? null);
    else if (!this.coming.wild && document.body.dataset.sharp && performance.now() > this.again && p.y - view.terrain.heightAt(p.x, p.z) < LOW) void this.animals().catch(this.failed);
  }
  /** Something is being simulated: nobody is about. */
  away() {
    this.free = false;
    this.drive?.end(true);
    if (this.wild) this.wild.beasts.group.visible = false;
  }
}
/** `from` is for scripts that read the models from disk. */
export function exploring(view: View, meta: Meta, say: Land["say"], row: HTMLElement, still: () => void, from?: Pictures): Exploring {
  const half = meta.size_m / 2;
  return new Exploring({ meta, view, say, date: Date.parse(EVENING.date), place: (x, z) => [x + half, half - z], world: (e, n) => [e - half, half - n] }, row, still, from);
}
