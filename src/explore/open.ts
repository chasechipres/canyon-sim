// Exploring: a car to drive on the canyon's roads, and the animals that live here. This much comes with the page, so its two buttons
// are always there however slow the rest is. It fetches the car when someone gets in and the animals when the camera comes down near the ground.
//   exploring(...) puts two buttons in the row it's given. Call .tick(dt) every picture.
import { h } from "../app/dom.ts";
import type { Place } from "../app/pins.ts";
import type { Meta } from "../map/decode.ts";
import type { Pictures } from "../scene/models.ts";
import type { View } from "../scene/view.ts";
import type { Drive } from "./drive.ts";
import type { Finder } from "./finder.ts";
import type { Wild } from "./wild.ts";

/** What the car and the animals need of the page. */
export interface Land {
  meta: Meta;
  view: View;
  /** The day it is, for coats, antlers and who is where. */
  readonly date: number;
  /** Metres east and north of the region's corner, from a place in the picture and back. */
  place(x: number, z: number): [number, number];
  world(e: number, n: number): [number, number];
  say(text: string, seconds?: number): void;
}

/** Animals are fetched once the camera is this low, m above the ground: lower than where you arrive. */
const LOW = 250;
/** Looking this close to a pin, m, is still being there. */
const NEAR = 400;

export class Exploring {
  drive: Drive | null = null;
  wild: Wild | null = null;
  private coming: { drive?: Promise<Drive>; wild?: Promise<Wild> } = {};
  private again = 0;
  /** The pin they flew to, while they're still looking at it. */
  private pin: Place | null = null;
  private finder: Promise<Finder> | null = null;
  private readonly out: HTMLButtonElement;
  private readonly see: HTMLButtonElement;

  /** @param still stops the slow sway of the first look */
  constructor(private readonly land: Land, private readonly row: HTMLElement, private readonly still: () => void, private readonly from?: Pictures) {
    this.out = h("button", { id: "drive", onclick: () => void this.getIn() }, "Drive");
    this.see = h("button", { id: "animals", "aria-expanded": "false", onclick: () => void this.look() }, "Find animals");
    row.append(this.out, this.see);
  }

  private async pictures(): Promise<Pictures> {
    return this.from ?? (await import("../scene/models.ts")).fromSite;
  }
  /** They've picked a pin: a drive starts there. */
  at(pin: Place | null) {
    this.pin = pin;
    this.out.textContent = pin ? "Drive from here" : "Drive";
  }
  private async getIn() {
    const { pin } = this;
    this.out.disabled = true;
    if (this.finder) void this.finder.then((f) => f.show(false));
    this.still();
    try {
      this.drive ??= await (this.coming.drive ??= Promise.all([import("./drive.ts"), this.pictures()]).then(([m, from]) => m.Drive.load(this.land, from)));
      if (!(await this.drive.begin(pin))) this.land.say("The road didn't load. Try again.");
    } catch (e) {
      console.warn(`the car didn't load: ${(e as Error).message}`);
      this.coming.drive = undefined;
      this.land.say("The car didn't load. Try again.");
    }
    this.at(null);
    this.out.disabled = false;
  }
  private animals(): Promise<Wild> {
    return (this.coming.wild ??= Promise.all([import("./wild.ts"), this.pictures()]).then(([m, from]) => (this.wild = new m.Wild(this.land, from))));
  }
  private failed = (e: Error) => {
    console.warn(`the animals didn't load: ${e.message}`);
    this.coming.wild = undefined;
    this.again = performance.now() + 20000;
  };
  /** Open or close the list of animals. */
  private async look() {
    this.still();
    try {
      this.finder ??= import("./finder.ts").then((m) => new m.Finder(this.land, () => this.animals().catch((e: Error) => { this.failed(e); throw e; }), this.row, this.see, () => true));
      (await this.finder).show();
    } catch (e) {
      console.warn(`the list of animals didn't load: ${(e as Error).message}`);
      this.finder = null;
      this.land.say("The animals didn't load. Try again.");
    }
  }

  tick(dt: number) {
    const { land, land: { view }, drive, wild } = this, p = view.camera.position;
    drive?.tick(dt, wild);
    if (this.pin && !view.flying) {
      const [x, z] = land.world(...this.pin.at), aim = view.controls.target;
      if (Math.hypot(aim.x - x, aim.z - z) > NEAR) this.at(null);
    }
    if (wild) wild.tick(dt, drive?.threat ?? null);
    else if (!this.coming.wild && document.body.dataset.sharp && performance.now() > this.again && p.y - view.terrain.heightAt(p.x, p.z) < LOW) void this.animals().catch(this.failed);
  }
}
/** `from` is for scripts that read the models from disk. */
export function exploring(view: View, meta: Meta, say: Land["say"], row: HTMLElement, still: () => void, from?: Pictures): Exploring {
  const half = meta.size_m / 2;
  return new Exploring({ meta, view, say, get date() { return view.date; }, place: (x, z) => [x + half, half - z], world: (e, n) => [e - half, half - n] }, row, still, from);
}
