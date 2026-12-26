// The weather over the canyon: the real one, as it is there now and as the forecast has it change, or one that someone picks, at an
// hour and a time of year of their choosing. It holds what's falling and lying, and tells the view what to draw every picture.
import type { Meta } from "../map/decode.ts";
import { PACKED } from "../map/files.ts";
import type { View } from "../scene/view.ts";
import { fetchWeather, weatherAt, type Hour } from "../weather/feeds.ts";
import { KINDS, usualCover, type Kind } from "../weather/kinds.ts";
import { between, drawn, inWords, sunPosition, weathered, type Ground, type Weather } from "../weather/weather.ts";
import { canyonTime, clock, degF, h } from "./dom.ts";

/** Ask again after this long, and move the sun along this often, ms. */
const AGAIN = 30 * 60e3, SUN = 60e3;
/** Snow this deep hides the ground, m. */
const DEEP = 0.08;
const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** The day of the year, from 0, and the hour in the canyon. */
function inCanyon(at: number): { year: number; day: number; hour: number } {
  const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return { year: p.year, day: (Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(p.year, 0, 1)) / 86400e3, hour: p.hour + p.minute / 60 };
}
const dayName = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

export class Skies {
  /** What it is, in a few words; and what opens under them. */
  readonly button = h("button", { id: "weather", "aria-expanded": "false", "aria-controls": "skies" }, h("span"));
  readonly panel: HTMLElement;
  /** What was picked, or null for the real weather. */
  kind: Kind | null = null;
  private hours: Hour[] | null = null;
  private asked = -Infinity;
  private asking = false;
  private failed = false;
  private now: Weather | null = null;
  private ground: Ground = { wet: 0, cover: 0, laden: 0 };
  private at = { day: 0, hour: 12, year: 2026 };
  private t = 0;
  private sun = -Infinity;
  private flash = { left: 0, next: 5 };
  private readonly own: HTMLElement;
  private readonly hour: HTMLInputElement;
  private readonly day: HTMLInputElement;
  private readonly said = { hour: h("output"), day: h("output"), source: h("p", { className: "small" }) };
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)");

  constructor(private readonly view: View, private readonly meta: Meta, private readonly say: (text: string, seconds?: number) => void) {
    const choice = (id: string, name: string, kind: Kind | null) => h("label", {}, h("input", { type: "radio", name: "weather", id: `weather-${id}`, checked: kind === null, onchange: () => this.pick(kind) }), h("span", {}, name));
    const slide = (id: string, name: string, max: number, step: number, out: HTMLElement) => {
      const input = h("input", { type: "range", id, min: "0", max: String(max), step: String(step), oninput: () => {
        Object.assign(this.at, { hour: Number(this.hour.value), day: Number(this.day.value) });
        this.settle();
      } });
      return [input, h("label", { className: "slide" }, h("span", {}, name), out, input)] as const;
    };
    const [hour, hours] = slide("hour", "Time of day", 23.75, 0.25, this.said.hour), [day, days] = slide("day", "Time of year", 364, 1, this.said.day);
    Object.assign(this, { hour, day });
    this.hour = hour;
    this.day = day;
    this.own = h("div", { hidden: true, id: "own" }, hours, days);
    this.panel = h("div", { className: "menu", id: "skies", role: "group", ariaLabel: "Weather" },
      h("div", { className: "kinds" }, !PACKED && choice("now", "Right now", null), ...KINDS.map((k) => choice(k.id, k.name, k))), this.own, this.said.source);
  }

  /** Before the first picture: today's sun and a clear sky, then the real weather as soon as it's here. */
  begin() {
    if (PACKED) return this.pick(KINDS[0]);
    this.settle();
    void this.ask();
  }

  private async ask(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    this.asked = Date.now();
    this.words();
    try {
      const first = !this.hours, hours = (this.hours = await fetchWeather(this.meta.center.lat, this.meta.center.lon));
      this.failed = false;
      if (first && !this.kind) {
        // What fell in the past hours is still about.
        const past = (long: number, k: "rain" | "snow") => hours.filter((o) => o.time <= Date.now() && o.time > Date.now() - long * 3600e3).reduce((a, o) => a + o.w[k], 0);
        this.ground = { wet: Math.min(1, past(2, "rain")), cover: this.usual(), laden: Math.min(1, Math.max(0.3 * this.usual(), past(18, "snow") / 5)) };
      }
    } catch (e) {
      console.warn(`the real weather didn't load: ${(e as Error).message}`);
      if (!this.hours && !this.kind) this.say("The real weather didn't load, so this is a clear day. You can pick another from the top left.", 9);
      this.failed = true;
      this.asked = Date.now() - AGAIN + 60e3; // again in a minute
    }
    this.asking = false;
    this.words();
  }

  /** Show a kind of weather, or the real one with null. */
  pick(kind: Kind | null) {
    if (kind && !this.kind) {
      this.at = inCanyon(Date.now());
      this.at.hour = Math.round(this.at.hour * 4) / 4;
      // Whoever picks weather at night would hardly see it: begin in the afternoon.
      const { lat, lon } = this.meta.center;
      if (sunPosition(new Date(), lat, lon).elevation < 0.03) this.at.hour = 15;
    }
    this.kind = kind;
    const box = this.panel.querySelector<HTMLInputElement>(`#weather-${kind?.id ?? "now"}`);
    if (box) box.checked = true;
    this.settle();
    if (!kind && Date.now() - this.asked > AGAIN) void this.ask();
  }
  /** An hour from midnight and a day from New Year, for a kind that was picked. */
  set(hour: number, day = this.at.day) {
    Object.assign(this.at, { hour, day });
    this.settle();
  }

  /** The moment being shown, ms. */
  private get moment(): number {
    if (!this.kind) return Date.now();
    const { year, day, hour } = this.at, date = new Date(Date.UTC(year, 0, 1 + day)).toISOString().slice(0, 10);
    return canyonTime(date, Math.floor(hour)) + (hour % 1) * 3600e3;
  }
  /** What the weather is going toward. */
  private get wanted(): Weather {
    return this.kind?.w ?? (this.hours ? weatherAt(this.hours, Date.now()) : KINDS[0].w);
  }
  /** Snow on the ground without what falls now. */
  private usual(): number {
    return !this.kind && this.hours ? Math.min(1, weatherAt(this.hours, Date.now()).snowDepth / DEEP) : usualCover(new Date(this.moment));
  }
  /** The moment changed: move the sun, and put the ground in its season. */
  private settle() {
    const at = this.moment;
    this.sun = performance.now();
    this.view.setSky(new Date(at));
    const base = this.usual();
    if (!this.kind || this.kind.w.snow < 0.1) this.ground.cover = base;
    this.own.hidden = !this.kind;
    this.hour.value = String(this.at.hour);
    this.day.value = String(this.at.day);
    this.said.hour.textContent = clock(at);
    this.said.day.textContent = dayName.format(Date.UTC(this.at.year, 0, 1 + this.at.day));
    this.words();
  }
  private words() {
    const real = this.hours && weatherAt(this.hours, Date.now());
    this.button.firstElementChild!.textContent = this.kind ? this.kind.name : real ? `${degF(real.tempC)}, ${inWords(real)}` : this.failed ? "Clear" : "Getting the weather…";
    this.said.source.textContent = this.kind ? "Made up, on a day like this one." : this.failed && !real ? "The real weather didn't load. Trying again in a minute." : "The weather in the canyon now, from Open-Meteo's forecast.";
  }

  /** Every picture. */
  tick(dt: number) {
    this.t += dt;
    if (!this.kind) {
      if (Date.now() - this.asked > AGAIN) void this.ask();
      if (performance.now() - this.sun > SUN) this.settle();
    }
    // It changes over a few seconds, not at once.
    const want = this.wanted;
    this.now = this.now && this.t > 0.5 ? between(this.now, want, 1 - Math.exp(-dt / 1.6)) : { ...want };
    this.ground = weathered(this.ground, this.now, this.usual(), dt, !!this.kind);
    this.view.setAir(drawn(this.now, this.t, this.ground));
    this.lightning(dt);
  }
  /** One soft flash at a time, seconds apart, and none for people who'd rather have less motion. */
  private lightning(dt: number) {
    const { flash } = this;
    if (this.now!.thunder > 0.8 && !this.calm.matches && (flash.next -= dt) < 0) Object.assign(flash, { left: 1, next: 8 + 14 * Math.random() });
    flash.left = flash.left < 0.01 ? 0 : flash.left * Math.exp(-dt / 0.22);
    this.view.flash = 0.8 * flash.left;
  }
  /** Go straight to how it will be, for scripts that take pictures. */
  finish() {
    this.now = { ...this.wanted };
    this.ground = weathered(this.ground, this.now, this.usual(), 1e4, !!this.kind);
    this.view.setAir(drawn(this.now, this.t, this.ground));
  }
}
