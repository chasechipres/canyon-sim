// Heavy rain: how big a storm, chosen before it starts, then what its water does (simulations.ts). All of it is fetched when somebody
// asks for it. The ground starts out dry, as on most summer days: that's closest to the floods the USGS expects here.
import atlasFile from "../../data/atlas14.json";
import { dataUrl, loadWindow, type FirstLook } from "../map/load.ts";
import { windowAt } from "../map/window.ts";
import { NESTED, atlasStorm, depth, listed, type Atlas14 } from "../sim/rain/atlas14.ts";
import type { FloodFrame } from "../sim/rain/flood.ts";
import { feet, h, lasted, plural } from "./dom.ts";
import { RainScene } from "./rain.ts";
import type { Running, Stage } from "./simulations.ts";

const atlas = atlasFile as Atlas14;
/** Stops of the two sliders: NOAA's own, and some between. */
const RARE = [1, 2, 3, 5, 7, 10, 15, 25, 35, 50, 75, 100, 150, 200, 350, 500, 700, 1000];
const LONG = [15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480, 600, 720, 960, 1200, 1440];
/** The light: a summer afternoon, when most cloudbursts here come. It stays that way through a long storm too, to see by. */
const DAY = Date.parse("2026-08-18T15:00-06:00");
const inches = (mm: number) => (mm / 25.4 < 1 ? (mm / 25.4).toFixed(2) : (mm / 25.4).toFixed(1));
const long = (mins: number) => (mins < 60 ? `${mins} minutes` : mins % 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : plural(mins / 60, "hour"));

/** With what a check needs to look inside. */
export interface Storm extends Running {
  readonly scene: RainScene | null;
}

export async function storm(stage: Stage): Promise<Storm> {
  const { first: { meta }, view } = stage;
  /** What's set. */
  let years = 100, mins = 60;
  let scene: RainScene | null = null, first: FirstLook, before: FirstLook, begun = false, playing = false, speed = 300;
  /** Times it was opened or closed. */
  let opened = 0;

  const around = () => {
    const { x, z } = view.controls.target, half = meta.size_m / 2;
    return windowAt(meta, x + half, half - z);
  };
  first = await loadWindow(meta, around());

  // ---------------------------------------------------------------- the storm
  const go = () => {
    begun = playing = true;
    speed = mins > NESTED ? 900 : 300;
    void scene!.start({ storm: atlasStorm(atlas, years, mins), wet: "dry" });
    skyAt = "";
    stage.changed();
  };
  const over = () => {
    begun = playing = false;
    scene?.stop();
    skyAt = "";
    stage.changed();
  };

  // ---------------------------------------------------------------- how big a storm
  const slide = (id: string, label: string, stops: number[], now: number, text: (v: number) => string, set: (v: number) => void) => {
    const out = h("output"), box = h("input", { type: "range", id, min: "0", max: String(stops.length - 1), step: "1", value: String(stops.indexOf(now)), oninput: () => show(true) });
    const show = (tell: boolean) => {
      const v = stops[Number(box.value)];
      out.textContent = text(v);
      box.setAttribute("aria-valuetext", text(v));
      if (tell) set(v);
    };
    show(false);
    return h("label", { className: "slide" }, label, out, box);
  };
  const much = h("strong", { id: "much" }), range = h("p", { className: "small" });
  const measure = () => {
    much.textContent = `${inches(depth(atlas, years, mins))} inches of rain`;
    range.textContent = `NOAA's figure for the canyon's mouth. It could be anything from ${inches(depth(atlas, years, mins, 0, "low"))} to ${inches(depth(atlas, years, mins, 0, "high"))}.${listed(atlas, years, mins) ? "" : " Filled in between the lengths and rarities NOAA gives."}${mins > NESTED ? " It's spread out like the summer storms NOAA measured, with most of it early on." : ""}`;
  };
  const place = h("section", { className: "place" }, h("h3", {}, "How big a storm?"),
    slide("rare", "How rare", RARE, years, (v) => (v === 1 ? "Once a year" : `Once in ${v.toLocaleString()} years`), (v) => { years = v; measure(); }),
    slide("long", "How long it rains", LONG, mins, long, (v) => { mins = v; measure(); }),
    h("div", { className: "now" }, much), h("button", { id: "rain", className: "primary", onclick: go }, "Start the storm"), range);
  measure();

  // ---------------------------------------------------------------- what it's doing
  const fell = h("b", {}), under = h("b", {}), underBox = h("div", {}, under, "of road under water"), roads = h("p", { className: "small" }), end = h("p", {});
  const see = h("button", { id: "see", onclick: () => {
    const f = scene?.frame, { target } = view.controls;
    if (!f?.shut.length) return;
    // The one nearest to where they're looking.
    const [x, z] = Array.from(f.shut, (i) => scene!.spotOf(i)).reduce((a, b) => (Math.hypot(b[0] - target.x, b[1] - target.z) < Math.hypot(a[0] - target.x, a[1] - target.z) ? b : a));
    // Steeply down, to see between the trees along the creek.
    const aim = target.clone().set(x, view.terrain.heightAt(x, z), z), back = view.camera.position.clone().sub(target).setY(0).setLength(70);
    view.flyTo(aim.clone().add(back).setY(aim.y + 150), aim);
    stage.clear();
  } }, "Show me a flooded road");
  const far = (m: number) => (m > 1609 ? `${(m / 1609).toFixed(1)} mi` : feet(m)), road = (f: FloodFrame) => far(f.shut.length * meta.grid.cell_m);
  const watch = h("section", {}, h("div", { className: "big", style: "grid-template-columns: auto 1fr; gap: 24px" }, h("div", {}, fell, "of rain so far"), underBox), end, roads,
    h("div", { className: "row" }, see, h("button", { id: "again", onclick: over }, "Another storm")),
    h("p", { className: "small", id: "rough" }, "Flood sizes are rough. A real one could be half as big, or several times bigger. Don't use this to decide what's safe."));

  // ---------------------------------------------------------------- the clock
  const art = h("canvas", { "aria-hidden": "true" }), when = h("div", { className: "when" }), told = h("b", {}), more = h("span", {});
  when.append(told, more);
  const play = h("button", { id: "play", className: "primary", onclick: () => toggle() });
  const pace = h("select", { id: "speed", ariaLabel: "Speed", onchange: () => { speed = Number(pace.value); } }, ...([[60, "1 min/s"], [300, "5 min/s"], [900, "15 min/s"]] as const).map(([v, t]) => h("option", { value: String(v) }, t)));
  const at = h("input", { type: "range", id: "time", min: "0", max: "3600", step: "60", value: "0", ariaLabel: "Time since it began to rain", oninput: () => { playing = false; scene!.now = Number(at.value); } });
  const bar = h("div", { className: "timeline", hidden: true }, play, when, h("div", { className: "track" }, art, at), pace);
  const toggle = () => {
    if (!begun) return;
    playing = !playing;
    if (playing && scene!.now >= scene!.end) scene!.now = 0;
  };
  let drawn = "";
  /** Rain from the top down, road under water from the bottom up. */
  const chart = () => {
    const { frames, end, now } = scene!, w = art.clientWidth, H = art.clientHeight, key = `${w}|${frames.length}|${Math.round((now / end) * w)}|${opened}|${!!scene!.result}`;
    if (key === drawn || !w || !end) return;
    drawn = key;
    const dpr = Math.min(2, devicePixelRatio), g = art.getContext("2d")!;
    art.width = w * dpr;
    art.height = H * dpr;
    g.scale(dpr, dpr);
    const wettest = Math.max(1, ...frames.map((f) => f.rate)), most = Math.max(1, ...frames.map((f) => f.shut.length)), x = (t: number) => (t / end) * w;
    g.fillStyle = "#6fb4ffb0";
    for (const f of frames) g.fillRect(x(f.t), 0, Math.max(1, x(frames[1]?.t ?? 0) - 0.5), (f.rate / wettest) * H * 0.45);
    g.beginPath();
    g.moveTo(0, H);
    for (const f of frames) g.lineTo(x(f.t), H - 2 - (f.shut.length / most) * H * 0.7);
    g.lineTo(x(frames[frames.length - 1]?.t ?? 0), H);
    g.fillStyle = "#e5533fb0";
    g.fill();
    g.fillStyle = "#fff";
    g.fillRect(x(now) - 1, 0, 2, H);
  };

  // ---------------------------------------------------------------- every picture
  let skyAt = "", said = "";
  const sky = () => {
    const f = scene?.frame, raining = begun && !!f && f.rate > 0.2, soaked = begun && !!f && f.fallen > 1, key = `${begun}|${raining}|${soaked}`;
    if (key === skyAt) return;
    skyAt = key;
    view.setTime(new Date(DAY), !begun ? 0.75 : raining ? 1 : 0.6);
    view.setWeather({ windSpeed: 3, windGust: 7, windFromDeg: 230, tempC: 18, rh: 90, solar: 200, rain: soaked ? 4 : raining ? 1 : 0, snowDepth: 0, liveHerb: 60, liveWoody: 90 });
  };
  const tell = () => {
    const f = scene?.frame, result = scene?.result;
    if (!f) return;
    const key = `${inches(f.fallen)}|${f.shut.length}|${!!result}`;
    if (key === said) return;
    said = key;
    fell.textContent = `${inches(f.fallen)} in`;
    under.textContent = road(f);
    underBox.classList.toggle("bad", f.shut.length > 0);
    end.textContent = !result ? "" : result.road ? `In all, this storm floods ${far(result.road)} of road, some of it for ${lasted(result.longest * 60)}.${result.homes ? ` Its water reaches ${plural(result.homes, "home")}.` : ""}` : "This storm floods no roads.";
    roads.textContent = f.shut.length ? "The red signs are where a road is under 6 inches of water or more. Moving water that deep can knock someone over." : "";
    see.hidden = !f.shut.length;
  };

  return {
    get scene() {
      return scene;
    },
    place, watch, steps: [], bar, over: [], now: "Storm",
    hands: { tap() {} },
    hint: () => "",
    started: () => begun,
    headline() {
      const f = scene?.frame;
      return f ? `${inches(f.fallen)} in of rain, ${road(f)} of road under water` : "Getting the storm ready…";
    },
    key(e) {
      if (e.key !== " ") return;
      e.preventDefault();
      toggle();
    },
    begin() {
      before = view.window;
      const mine = ++opened, start = (it: FirstLook) => {
        if (mine !== opened) return;
        first = it;
        view.setWindow(first);
        scene = new RainScene(view, first, dataUrl(""));
        scene.onFailed = (why) => stage.say(`The storm hit a problem: ${why}. Reload the page to start again.`, 15);
        said = skyAt = drawn = "";
      };
      const to = around();
      if (to.x === first.window.x && to.y === first.window.y) start(first);
      else {
        const rain = place.querySelector<HTMLButtonElement>("#rain")!;
        rain.disabled = true;
        loadWindow(meta, to).then(start, () => start(first)).finally(() => (rain.disabled = false));
      }
    },
    tick(dt) {
      if (!scene) return;
      if (begun && playing) {
        scene.now += dt * speed;
        if (scene.end && scene.result && scene.now >= scene.end) {
          scene.now = scene.end;
          playing = false;
        }
      }
      scene.draw(dt);
      sky();
      tell();
      bar.hidden = !begun;
      if (!begun) return;
      play.textContent = playing ? "Pause" : "Play";
      play.toggleAttribute("data-on", playing);
      if (document.activeElement !== pace) pace.value = String(speed);
      at.max = String(scene.end || 3600);
      at.value = String(scene.now);
      const text = lasted(scene.now), under = !scene.frame || scene.frame.rate > 0.2 ? "Raining" : "Rain's over";
      if (told.textContent !== text) at.setAttribute("aria-valuetext", (told.textContent = text));
      if (more.textContent !== under) more.textContent = under;
      chart();
    },
    close() {
      opened++;
      begun = playing = false;
      scene?.dispose();
      scene = null;
      view.setWindow(before);
    },
  };
}
