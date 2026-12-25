// The Weather tab: live, forecast, any past day, ready-made days, or your own.
import type { Weather } from "../sim/weather.ts";
import { clearSky, compass, sunPosition } from "../sim/weather.ts";
import { fetchForecast, fetchPastDay, fetchStation, fetchWarnings, weatherAt, type Hour } from "../weather/feeds.ts";
import type { liveWinds } from "../weather/live.ts";
import { PAST_DAYS, PRESETS } from "../weather/presets.ts";
import { DEMO } from "../map/files.ts";
import { homeOf, middle } from "../map/window.ts";
import { canyonTime, clock, dayOf, degF, fill, h, mph } from "./dom.ts";
import { hourConditions, presetConditions, type App } from "./state.ts";

const FINE = "From NOAA's weather model, a new run every hour. About 6 MB.";

export function weatherPanel(app: App): { el: HTMLElement; tick: () => void } {
  // Weather is for the middle of the fire window, never for where someone tapped.
  let place = homeOf(app.first.window), { lat, lon } = middle(app.first.meta, place);
  app.on(() => {
    if (homeOf(app.first.window) === place) return; // the same one, grown or not
    place = homeOf(app.first.window);
    ({ lat, lon } = middle(app.first.meta, place));
    forecast = model = null;
    if (isLive()) void live(Number(ahead.value)); // the live weather there, and its winds
  });
  const now = h("div", { className: "now" }), alerts = h("div", {}), station = h("p", { className: "small" });
  const status = h("p", { className: "small", role: "status" });
  let forecast: Hour[] | null = null, busy = 0, gotAt = 0;
  // The 3 km wind is an extra: if it can't be had, the fire uses one wind for the whole map, and says so.
  let model: Promise<Awaited<ReturnType<typeof liveWinds>>> | null = null;
  const fine = h("input", { type: "checkbox", id: "fine-wind", checked: true, onchange: () => { if (isLive()) void live(Number(ahead.value)); } });
  const fineSays = h("small", {}, FINE);
  const isLive = () => app.conditions.label === "Right now" || app.conditions.label.startsWith("Forecast");

  const get = async (what: string, f: () => Promise<void>) => {
    const mine = ++busy;
    status.textContent = `Getting ${what}…`;
    try {
      await f();
      if (mine === busy) status.textContent = "";
    } catch (e) {
      if (mine === busy) status.textContent = `Couldn't get ${what}: ${(e as Error).message}. Pick a ready-made day below, or try again.`;
    }
  };

  const live = (hoursAhead: number) => get("the weather", async () => {
    const was = app.conditions;
    if (Date.now() - gotAt > 3600e3) {
      forecast = model = null;
      gotAt = Date.now();
    }
    forecast ??= await fetchForecast(lat, lon);
    const start = Math.floor((Date.now() + hoursAhead * 3600e3) / 60e3) * 60e3;
    let hours = forecast, winds;
    fineSays.textContent = FINE;
    if (fine.checked) {
      try {
        const { liveWinds, withModelWind } = await reader();
        const m = await (model ??= liveWinds(app.first.meta, app.first.window));
        const last = m.winds.times[m.winds.times.length - 1];
        if (start < last) {
          hours = withModelWind(forecast, m.run, lat, lon);
          winds = m.winds;
        }
        fineSays.textContent = start < last ? `From NOAA's ${clock(m.run.made.getTime())} run, good until ${clock(last)}. One wind for the whole map after that.` : `NOAA's fine wind only reaches ${clock(last)}, so this start uses one wind for the whole map.`;
      } catch (e) {
        model = null;
        fineSays.textContent = `Couldn't get it (${(e as Error).message}), so there's one wind for the whole map.`;
      }
    }
    if (app.conditions !== was) return; // another day was picked meanwhile
    app.setConditions(hourConditions(hoursAhead ? `Forecast, ${dayOf(start)}` : "Right now", start, hours, winds));
    if (weatherAt(forecast, new Date(start)).snowDepth > 0.02) app.notice("There's snow on the ground, so fire won't spread");
    // Extras: the fire doesn't depend on them, so a failure here is quiet.
    fetchWarnings(lat, lon).then((w) => fill(alerts, ...[...new Set(w)].map((x) => h("p", { className: "alert" }, `In force now: ${x}`))), () => {});
    fetchStation(lat, lon).then((s) => {
      if (!s || s.windSpeed === null) return;
      station.textContent = `Measured at ${s.name}, ${clock(s.time.getTime())}: ${mph(s.windSpeed)}${s.windFromDeg === null ? "" : ` from ${compass(s.windFromDeg)}`}${s.windGust ? `, gusts ${mph(s.windGust)}` : ""}${s.tempC === null ? "" : `, ${degF(s.tempC)}`}${s.rh === null ? "" : `, ${Math.round(s.rh)}% humidity`}`;
    }, () => {});
  });

  const ahead = h("select", { id: "ahead", ariaLabel: "Start the fire", onchange: () => live(Number(ahead.value)) },
    ...[0, 3, 6, 12, 18, 24, 36, 48].map((x) => h("option", { value: String(x) }, x ? `In ${x} hours` : "Right now")));
  const yesterday = new Date(Date.now() - 6 * 86400e3).toISOString().slice(0, 10);
  const day = h("input", { type: "date", id: "day", min: "1940-02-01", max: yesterday, value: PAST_DAYS[0].day, ariaLabel: "Past day" });
  const hour = h("select", { id: "hour", ariaLabel: "Start time" }, ...Array.from({ length: 24 }, (_, x) => h("option", { value: String(x), selected: x === 14 }, `${x % 12 || 12} ${x < 12 ? "AM" : "PM"}`)));
  const past = () => {
    if (!day.value) return;
    void get("that day's weather", async () => {
      const start = canyonTime(day.value, Number(hour.value)), hours = await fetchPastDay(lat, lon, day.value);
      app.setConditions(hourConditions(dayOf(start), start, hours));
    });
  };
  const ready = h("select", { id: "preset", ariaLabel: "Ready-made day", onchange: () => { if (ready.value) app.setConditions(presetConditions(ready.value)); } },
    h("option", { value: "" }, "Choose a day"), ...PRESETS.map((p) => h("option", { value: p.id, selected: p.label === app.conditions.label }, p.label)));

  // Your own weather: sliders start from what's set now.
  const own = h("details", {}, h("summary", {}, "Set your own"));
  const slider = (label: string, min: number, max: number, step: number, read: (w: Weather) => number, show: (v: number) => string, put: (w: Weather, v: number) => void) => {
    const out = h("output", {}), input = h("input", { type: "range", min: String(min), max: String(max), step: String(step), ariaLabel: label });
    const row = h("label", { className: "slide" }, h("span", {}, label), out, input);
    input.oninput = () => (out.textContent = show(Number(input.value)));
    input.onchange = () => {
      const w = { ...current() };
      put(w, Number(input.value));
      w.windGust = Math.max(w.windGust, w.windSpeed);
      app.setConditions({ label: "Your own weather", start: app.conditions.start, weather: w, before: [] });
    };
    return { row, sync: (w: Weather) => { if (document.activeElement !== input) input.value = String(read(w)); out.textContent = show(read(w)); } };
  };
  const current = (): Weather => {
    const { weather, start } = app.conditions;
    return Array.isArray(weather) ? weatherAt(weather, new Date(start + app.session.now * 1000)) : weather;
  };
  const sliders = [
    slider("Wind", 0, 25, 0.5, (w) => w.windSpeed, mph, (w, v) => { w.windGust = Math.max(v, w.windGust + v - w.windSpeed); w.windSpeed = v; }),
    slider("Gusts", 0, 40, 0.5, (w) => w.windGust, mph, (w, v) => (w.windGust = v)),
    slider("Wind from", 0, 350, 10, (w) => w.windFromDeg, (v) => compass(v), (w, v) => (w.windFromDeg = v)),
    slider("Temperature", -10, 43, 1, (w) => w.tempC, degF, (w, v) => (w.tempC = v)),
    slider("Humidity", 3, 100, 1, (w) => w.rh, (v) => `${Math.round(v)}%`, (w, v) => (w.rh = v)),
    slider("Leaf moisture", 60, 200, 5, (w) => w.liveWoody, (v) => (v < 90 ? "Very dry" : v < 120 ? "Dry" : v < 160 ? "Moist" : "Spring green"), (w, v) => { w.liveWoody = v; w.liveHerb = Math.max(30, v * 1.4 - 80); }),
  ];
  own.append(...sliders.map((s) => s.row));

  // The demo has no live or past weather: it asks nothing of anyone.
  const el = DEMO ? h("section", {}, now, h("h3", {}, "Ready-made"), ready, own) : h("section", {}, now, alerts, station, status,
    h("h3", {}, "Live"), h("div", { className: "row" }, h("button", { id: "live", onclick: () => live(Number(ahead.value)) }, "Get live weather"), ahead),
    h("label", { className: "check" }, fine, h("span", {}, "A different wind every 3 km", fineSays)),
    h("h3", {}, "A past day"), h("div", { className: "row" }, day, hour, h("button", { id: "past", onclick: past }, "Load")),
    h("p", { className: "small" }, ...PAST_DAYS.map((p) => h("button", { className: "link", onclick: () => { day.value = p.day; past(); } }, p.label))),
    h("h3", {}, "Ready-made"), ready, own,
    h("p", { className: "small" }, "From Open-Meteo, the National Weather Service and NOAA's 3 km weather model. At most the middle of the map is sent to them, never where you tap or what you tag."));

  let shown = "";
  return {
    el,
    tick() {
      const w = current(), key = `${app.conditions.label}${Math.floor(app.session.now / 600)}${JSON.stringify(w).length}${w.windSpeed}${w.windFromDeg}${w.rh}${w.tempC}`;
      if (key === shown) return;
      shown = key;
      if (!PRESETS.some((p) => p.label === app.conditions.label)) ready.value = "";
      const at = app.conditions.start + app.session.now * 1000;
      fill(now, h("strong", {}, app.conditions.label), h("div", {}, `${dayOf(at)}, ${clock(at)}`),
        h("div", { className: "wind" }, h("i", { className: "arrow", style: `transform: rotate(${w.windFromDeg + 180}deg)`, "aria-hidden": "true" }, "↑"), `${mph(w.windSpeed)} from ${compass(w.windFromDeg)}, gusts ${mph(w.windGust)}`),
        h("div", {}, `${degF(w.tempC)}, ${Math.round(w.rh)}% humidity${w.rain > 0.05 ? (w.tempC < 1 ? ", snowing" : ", rain") : ""}${w.snowDepth > 0.02 ? ", snow on the ground" : ""}`));
      sliders.forEach((s) => s.sync(w));
    },
  };
}

/** What reads NOAA's model. Fetched with the first live weather, so the first view needn't wait for it. */
const reader = async () => ({ ...(await import("../weather/live.ts")), ...(await import("../weather/hrrr.ts")) });

/** How cloudy it looks, from how much of a clear day's sunshine gets through. */
export function cloudOf(app: App, w: Weather, at: number): number {
  const { elevation } = sunPosition(new Date(at), app.first.meta.center.lat, app.first.meta.center.lon);
  const clear = clearSky(elevation);
  return clear < 60 ? Math.min(1, w.rain * 2) : Math.max(0, Math.min(1, 1.15 - w.solar / clear));
}
