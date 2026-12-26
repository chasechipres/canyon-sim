// Setting up a wildfire: a marker on the ground where it starts, and the weather. Both are already chosen, so all that's left
// is to start it.
import { PACKED } from "../map/files.ts";
import { middle } from "../map/window.ts";
import { compass, type Weather } from "../sim/weather.ts";
import { fetchForecast, weatherAt, type Hour } from "../weather/feeds.ts";
import { PRESETS } from "../weather/presets.ts";
import { changed } from "../weather/week.ts";
import { degF, h, mph } from "./dom.ts";
import { START } from "./explore.ts";
import { replaysOn } from "./replay.ts";
import type { Stage } from "./simulations.ts";
import { hourConditions, presetConditions, type App, type Conditions } from "./state.ts";

const READY = ["evening", "summer", "spring"];

export function fireSetup(app: App, stage: Stage): { el: HTMLElement; mark: HTMLElement; begin: () => void; tick: () => void; put: (x: number, z: number) => void; ready: () => Promise<void> } {
  const { view } = app;

  // ---------------------------------------------------------------- where: a marker that can be dragged, or put anywhere with a tap
  const mark = h("div", { className: "starts-here", hidden: true }, h("span", {}, "Starts here"));
  let hold: [number, number] | null = null, choose = false;
  const put = (x: number, z: number) => {
    app.spot = [x, z];
    choose = false;
  };
  mark.addEventListener("pointerdown", (e) => {
    const box = mark.getBoundingClientRect();
    hold = [e.clientX - (box.left + box.width / 2), e.clientY - box.bottom];
    mark.setPointerCapture(e.pointerId);
  });
  mark.addEventListener("pointermove", (e) => {
    const p = hold && view.pick(e.clientX - hold[0], e.clientY - hold[1]);
    if (p) put(p.x, p.z);
  });
  for (const end of ["pointerup", "pointercancel"] as const) mark.addEventListener(end, () => (hold = null));
  /** The usual spot if it's in view, or else the middle of what they're looking at. If the card covers it, the view moves over. */
  const pick = () => {
    const [left, top, right, bottom] = stage.free(), eye = view.camera.position, [x, z] = app.world(...START), at = view.project(eye.clone().set(x, view.terrain.heightAt(x, z), z));
    const p = view.pick((left + right) / 2, top + (bottom - top) * 0.62), seen = at && at[0] > 0 && at[0] < innerWidth && at[1] > 0 && at[1] < innerHeight && eye.distanceTo(view.controls.target) < 6000;
    if (!seen && p) return put(p.x, p.z);
    put(x, z);
    if (!seen || !p) return view.lookAt(x, z, 2200); // they were looking at the sky, or off the map
    if (at[0] > left + 70 && at[0] < right - 70 && at[1] > top + 50 && at[1] < bottom - 30) return;
    const by = p.clone().set(x - p.x, 0, z - p.z);
    view.flyTo(eye.clone().add(by), view.controls.target.clone().add(by));
  };

  // ---------------------------------------------------------------- the weather
  const say = (w: Weather) => (w.snowDepth > 0.02 ? "Snow on the ground, so fire won't spread" : `${mph(w.windSpeed)} wind, ${degF(w.tempC)}`);
  const choice = (id: string, label: string, small: string, onpick: () => void) => {
    const box = h("input", { type: "radio", name: "weather", id: `weather-${id}`, value: id, onchange: onpick }), what = h("small", {}, small);
    return { id, box, what, row: h("label", { className: "choice" }, box, h("span", {}, label, what)) };
  };
  let hours: Hour[] | null = null, gotAt = 0, gotFor = "", asked = 0;
  const liveRow = choice("live", "Right now", "Live weather", () => void live());
  /** The real weather there, with NOAA's wind for every 3 km when it can be had. */
  const live = async () => {
    const mine = ++asked, { meta, window } = app.first, { lat, lon } = middle(meta, window), place = `${lat},${lon}`;
    liveRow.what.textContent = "Getting it…";
    try {
      if (!hours || place !== gotFor || Date.now() - gotAt > 3600e3) {
        hours = await fetchForecast(lat, lon);
        gotAt = Date.now();
        gotFor = place;
      }
      const start = Math.floor(Date.now() / 60e3) * 60e3, extra = await modelWinds(hours, lat, lon).catch(() => null);
      if (mine !== asked) return;
      app.setConditions(hourConditions("live", start, extra?.hours ?? hours, extra?.winds));
      liveRow.what.textContent = say(weatherAt(extra?.hours ?? hours, new Date(start)));
    } catch (e) {
      if (mine !== asked) return;
      liveRow.what.textContent = "Couldn't get it. Tap to try again";
      app.setConditions(presetConditions(READY[0]));
      console.warn(`live weather: ${(e as Error).message}`);
    }
  };
  const modelWinds = async (from: Hour[], lat: number, lon: number) => {
    const [{ liveWinds }, { withModelWind }] = await Promise.all([import("../weather/live.ts"), import("../weather/hrrr.ts")]);
    const { run, winds } = await liveWinds(app.first.meta, app.first.window);
    return { winds, hours: withModelWind(from, run, lat, lon) };
  };
  /** The weather when the fire starts. It comes and goes with the days after that. */
  const first = ({ weather, start }: Conditions): Weather => (Array.isArray(weather) ? weatherAt(weather, new Date(start)) : weather);
  const all = [
    ...READY.map((id) => PRESETS.find((p) => p.id === id)!).map(({ id, label }) => {
      const c = presetConditions(id);
      return choice(id, label, say(first(c)), () => { asked++; app.setConditions(c); });
    }),
    ...(PACKED ? [] : [liveRow]),
  ];

  // Their own wind and dryness: the days that were chosen, that much windier or drier all the way through.
  let base = app.conditions, dried = false;
  const now = () => first(app.conditions);
  const slider = (id: string, label: string, min: number, max: number, step: number, read: (w: Weather) => number, show: (v: number) => string, change: (w: Weather, v: number) => Partial<Weather>) => {
    const out = h("output", {}), input = h("input", { type: "range", id, min: String(min), max: String(max), step: String(step), ariaLabel: label });
    input.oninput = () => {
      if (app.conditions.id !== "own") [base, dried] = [app.conditions, false];
      const w = now(), was = first(base), to = change(w, Number(input.value)), want = { ...w, ...to };
      asked++;
      dried ||= "rain" in to;
      const days = (hours: Hour[]) => changed(hours, was, want).map((x) => (dried ? { ...x, w: { ...x.w, rain: 0, snowDepth: 0 } } : x));
      app.setConditions({ id: "own", start: base.start, weather: Array.isArray(base.weather) ? days(base.weather) : want, before: days(base.before) });
    };
    return { row: h("label", { className: "slide" }, h("span", {}, label), out, input), sync: (w: Weather) => {
      if (document.activeElement !== input) input.value = String(read(w));
      out.textContent = show(read(w));
    } };
  };
  const DRY = ["Damp", "Mild", "Dry", "Very dry", "Bone dry"];
  /** 0 to 100, from the air's humidity. Leaves and grass go with it. */
  const dryness = (w: Weather) => Math.max(0, Math.min(100, Math.round((55 - w.rh) * 2)));
  const own = [
    slider("own-wind", "Wind", 0, 25, 0.5, (w) => w.windSpeed, mph, (w, v) => ({ windSpeed: v, windGust: v * Math.max(1.3, Math.min(2, w.windGust / Math.max(1, w.windSpeed))) })),
    slider("own-from", "Wind from", 0, 350, 10, (w) => w.windFromDeg, compass, (_, v) => ({ windFromDeg: v })),
    slider("own-dry", "Dryness", 0, 100, 5, dryness, (v) => DRY[Math.min(4, Math.floor(v / 20))], (_, v) => ({ rh: 55 - v / 2, liveWoody: 160 - v, liveHerb: Math.max(30, 150 - 1.4 * v), rain: 0, snowDepth: 0 })),
  ];
  const mine = h("details", { id: "own-weather" }, h("summary", {}, "Set your own"), ...own.map((s) => s.row));

  const again = replaysOn(app.first.meta).map((f) => h("button", { className: "link", id: `replay-${f.id}`, onclick: () => void app.openReplay(f) }, `Or replay the ${f.name}`));
  const el = h("div", { className: "group" },
    h("p", {}, matchMedia("(pointer: coarse)").matches ? "Tap the canyon to choose where it starts." : "Click the canyon to choose where it starts."),
    h("div", { className: "weathers", role: "radiogroup", ariaLabel: "Weather" }, ...all.map((c) => c.row)), mine, ...again);
  const sync = () => {
    for (const c of all) c.box.checked = c.id === app.conditions.id;
    own.forEach((s) => s.sync(now()));
  };
  app.on(sync);
  sync();
  return {
    el, mark, put,
    begin: () => (choose = true),
    tick() {
      if (choose) pick();
      const [x, z] = app.spot, at = view.project(view.camera.position.clone().set(x, view.terrain.heightAt(x, z), z));
      mark.hidden = !at;
      if (at) mark.style.transform = `translate(${at[0].toFixed(1)}px, ${at[1].toFixed(1)}px)`;
    },
    // The live wind goes with the ground: get it again if the fire starts somewhere else.
    ready: async () => { if (app.conditions.id === "live" && !app.conditions.winds) await live(); },
  };
}
