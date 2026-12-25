// The fuller smoke and flames as a layer over the app's own picture: a second canvas on top, drawn with WebGPU while
// something burns. The view loads this only where the browser has WebGPU, and goes back to its simple smoke without it.
import type { Building } from "../map/decode.ts";
import type { Frame, WindField } from "../sim/messages.ts";
import { Land, type Stage } from "./land.ts";
import { QUALITY, Smoke3D, type Quality } from "./smoke3d.ts";
import { Source, type Where } from "./source.ts";

/** Seconds of air per second of watching, playing and paused: slow enough to follow by eye. */
const PACE = { playing: 24, paused: 5 };
/** Seconds of air per step, and the longer ones that fill the sky after a jump in time. */
const STEP = 2, STRIDE = 4;
/** On a phone, a longer step, done a third at a time so no one picture waits for all of it. */
const THIN_STEP = 3;
/** Seconds of air a jump runs unseen, at most, and how many strides a frame. */
const CATCH_UP = 340, STRIDES = 4;
/** Fire seconds between checks that the box still suits the fire. */
const LOOK_AGAIN = 60;
/** Smoke goes on rising from the embers this long after the last flame, fire seconds. */
const EMBERS = 3600;
/** The softest the smoke may be drawn, as a share of full size. */
const SOFTEST = 0.27;

export async function startLayer(stage: Stage, phone: boolean, gone: (why: string) => void, quality: Quality = QUALITY[phone ? "phone" : "computer"]): Promise<Layer> {
  const card = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }) ?? await navigator.gpu.requestAdapter();
  if (!card) throw new Error("the browser found no graphics card it can use");
  if (card.info?.isFallbackAdapter) throw new Error("there is no graphics card, only a slow stand-in");
  const device = await card.requestDevice(), format = navigator.gpu.getPreferredCanvasFormat();
  const smoke = await Smoke3D.make(device, quality, format);
  const canvas = document.createElement("canvas"), screen = canvas.getContext("webgpu");
  if (!screen) throw new Error("the browser gave no place to draw it");
  screen.configure({ device, format, alphaMode: quality.thin ? "premultiplied" : "opaque" });
  const layer = new Layer(stage, smoke, device, canvas, screen);
  let bad = 0;
  device.addEventListener("uncapturederror", (e) => {
    console.warn(`smoke: ${e.error.message}`);
    if (!bad++) gone(e.error.message);
  });
  void device.lost.then((l) => l.reason === "destroyed" || gone(l.message));
  return layer;
}

export class Layer {
  private readonly land: Land;
  private wind: WindField | null = null;
  private frame: Frame | null = null;
  private source: Source | null = null;
  private list: Building[] = [];
  private at: Where | null = null;
  private lookedAt = NaN;
  private lookedOn = 0;
  /** The moment last shown. */
  private last = NaN;
  private lastFlame = NaN;
  private covered = false;
  private catchUp = 0;
  private owed = 0;
  /** Which third of a step comes next. */
  private part: 0 | 1 | 2 = 0;
  private flicker = 0;
  private blown = true;
  private regroundIn = 0;

  constructor(private readonly stage: Stage, private readonly smoke: Smoke3D, private readonly device: GPUDevice, private readonly canvas: HTMLCanvasElement, private readonly screen: GPUCanvasContext) {
    this.land = new Land(stage);
    canvas.className = "smoke";
    canvas.hidden = true;
    stage.renderer.domElement.after(canvas);
  }

  /** The fire window moved: these are its buildings, and nothing burns there yet. */
  setWindow(list: Building[], at: Omit<Where, "cell">) {
    this.widen(list, at);
    this.frame = this.source = null;
    this.lastFlame = NaN;
    this.covered = false;
  }
  /** It grew: the same fire, with its buildings and cells counted anew from the next frame on. */
  widen(list: Building[], at: Omit<Where, "cell">) {
    this.list = list;
    this.at = { ...at, cell: this.stage.cell };
  }
  setFrame(f: Frame) {
    this.frame = f;
  }
  setWind(w: WindField) {
    this.wind = w;
    this.blown = false;
  }
  /** Finer ground arrived: stand the flames on it soon. */
  sharper() {
    this.regroundIn ||= 1.5;
  }

  private home(k: number) {
    const b = this.list[k], { terrain, buildings } = this.stage;
    if (!b || k >= buildings.count) return null; // tagged sheds have no model
    const [x, z] = buildings.center(k);
    return { x, z, roof: Math.max(2, b.floor - terrain.zero + (b.ridge ?? b.height) - terrain.heightAt(x, z)), wide: Math.sqrt(b.area) / 2 };
  }

  /** Whether there's smoke to draw at this moment of the fire. If not, the view draws the land by itself. */
  wants(now: number): boolean {
    const { frame: f, wind: w } = this;
    if (!f || !w) return this.show(false);
    const was = this.source, same = was?.run === f.run && was.at === this.at;
    if (!same || (now > was.t - 30 && f.t > was.t)) {
      const until = was?.t ?? 0;
      if (was?.run !== f.run) this.lastFlame = NaN; // another fire, or the same one under another plan
      if (same) was.extend(f, (k) => this.home(k));
      else this.source = new Source(f, this.at!, (k) => this.home(k));
      if (this.covered) this.smoke.feed(this.source!);
      if (!same || now > until) this.lookedAt = NaN;
    }
    const jumped = this.covered && (now < this.smoke.at - 1 || now > this.last + 900), clock = performance.now();
    this.last = now;
    if (jumped) this.lastFlame = NaN;
    if (jumped || !(Math.abs(now - this.lookedAt) < LOOK_AGAIN || clock - this.lookedOn < 200)) {
      this.lookedAt = now;
      this.lookedOn = clock;
      const source = this.source!, e = source.extent(now);
      if (e) {
        this.lastFlame = now;
        if (jumped || !this.covered || !this.smoke.suits(e)) {
          if (jumped) this.covered = false;
          this.smoke.cover(e, this.land.place(w), this.covered);
          this.part = 0; // a step that was under way was in the old box
          this.blown = true;
          if (!this.covered) {
            this.smoke.start(source, now);
            this.catchUp = Math.min(CATCH_UP, now - source.began);
            this.owed = 0;
            this.covered = true;
          }
        }
      }
    }
    return this.show(this.covered && now - this.lastFlame < EMBERS);
  }
  /** Show or hide the canvas. */
  show(on: boolean): boolean {
    if (this.canvas.hidden === on) this.canvas.hidden = !on;
    return on;
  }

  /** Draw the land and the smoke. Only after wants() said yes. */
  draw(dt: number, now: number, playing: boolean) {
    const { stage, land, smoke } = this, from = stage.renderer.domElement, { width, height } = from, light = land.light();
    const { thin } = smoke.quality, [w, h] = thin ? smoke.small(width, height) : [width, height];
    if (this.canvas.width !== w || this.canvas.height !== h) Object.assign(this.canvas, { width: w, height: h });
    const to = smoke.pictures(width, height);
    if (thin) land.handOver(w, h, (both) => smoke.land(both));
    else {
      const copy = (texture: GPUTexture) => this.device.queue.copyExternalImageToTexture({ source: from }, { texture }, [width, height]);
      land.picture(dt, () => copy(to.colour));
      copy(to.depth);
    }

    if (!this.blown) {
      smoke.blow(land.place(this.wind!));
      this.blown = true;
    }
    if (this.regroundIn > 0 && (this.regroundIn -= dt) <= 0) smoke.reground();
    if (this.catchUp > 0) for (let k = 0; k < STRIDES && this.catchUp > 0; k++, this.catchUp -= STRIDE) smoke.step(STRIDE, now, light);
    else {
      this.owed += dt * (playing ? PACE.playing : PACE.paused);
      if (thin) {
        // One third a picture, and two when it's behind.
        for (let k = 0; k < (this.owed > 1.4 * THIN_STEP ? 2 : 1) && (this.part || this.owed >= THIN_STEP); k++) {
          smoke.step(THIN_STEP, now, light, this.part);
          if (this.part === 2) this.owed = Math.min(THIN_STEP, this.owed - THIN_STEP);
          this.part = ((this.part + 1) % 3) as 0 | 1 | 2;
        }
      } else if (this.owed >= STEP) {
        smoke.step(STEP, now, light);
        this.owed = Math.min(STEP, this.owed - STEP); // a slow machine's smoke drifts slower, not in jerks
      }
      smoke.since = this.owed;
    }
    this.flicker += dt;
    smoke.draw(this.screen.getCurrentTexture().createView(), light, land.eye(), this.flicker);
  }

  /** Share of full size the smoke is drawn at. */
  get scale(): number {
    return this.smoke.scale;
  }
  /** Draw it softer, for a slow machine. False if it's as soft as it goes. */
  ease(): boolean {
    if (this.smoke.scale <= SOFTEST) return false;
    this.smoke.scale = Math.max(SOFTEST, this.smoke.scale * 0.8);
    return true;
  }
  end() {
    this.canvas.remove();
    this.land.end();
    this.smoke.end();
  }
}
