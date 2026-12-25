// Heavy rain: how big a storm, what its water does, and the steps its controls come in (simulations.ts). All of it is fetched when
// somebody asks for it.
import atlasFile from "../../data/atlas14.json";
import { dataUrl, loadWindow, type FirstLook } from "../map/load.ts";
import { windowAt } from "../map/window.ts";
import { atlasStorm, depth, listed, type Atlas14, type Bound } from "../sim/rain/atlas14.ts";
import type { Result } from "../sim/rain/flood.ts";
import { NO_PLAN, type FloodPlan } from "../sim/rain/protect.ts";
import type { Wetness } from "../sim/rain/soak.ts";
import { YEARS, expected } from "../sim/rain/usgs.ts";
import { feet, fill, h, lasted, plural } from "./dom.ts";
import { RainScene } from "./rain.ts";
import type { Running, Stage, Step } from "./simulations.ts";

const atlas = atlasFile as Atlas14;
/** Stops of the two sliders: NOAA's own, and some between. */
const RARE = [1, 2, 3, 5, 7, 10, 15, 25, 35, 50, 75, 100, 150, 200, 350, 500, 700, 1000];
const LONG = [15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480, 600, 720, 960, 1200, 1440];
/** Longer than this, floods come out too big, m: see the README. */
const TOO_LONG = 360, LONG_ONES = "Floods from storms this long come out too big here, by two to four times.";
/** When it starts to rain: a summer afternoon, as most cloudbursts here do. */
const DAY = Date.parse("2026-08-18T15:00-06:00");
const CFS = 35.3147, CANYON_KM2 = 7.16;

const WET: [Wetness, string, string][] = [
  ["dry", "Dry", "As on most summer days. Floods come closest to what the USGS expects"],
  ["usual", "Damp", "After some rain. Floods are several times bigger"],
  ["soaked", "Soaked", "After days of rain, or as snow melts. Floods are many times bigger"],
];
const PLANS: [string, string, Partial<FloodPlan>][] = [
  ["none", "As it is", {}],
  ["raised", "Raise the roads a foot", { raised: true }],
  ["ponds", "Six small holding ponds", { ponds: 6 }],
  ["pipes", "Bigger pipes under the roads", { culverts: 48 }],
  ["all", "All three", { raised: true, ponds: 6, culverts: 48 }],
];

const inches = (mm: number) => (mm / 25.4 < 1 ? (mm / 25.4).toFixed(2) : (mm / 25.4).toFixed(1));
const long = (mins: number) => (mins < 60 ? `${mins} minutes` : mins % 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : plural(mins / 60, "hour"));
const cfs = (flow: number) => `${Math.round(flow * CFS).toLocaleString()} cubic feet a second`;
const fact = (k: string, v: string) => [h("dt", {}, k), h("dd", {}, v)];

/** With what a check needs to look inside. */
export interface Storm extends Running {
  readonly scene: RainScene | null;
}

export async function storm(stage: Stage): Promise<Storm> {
  const { first: { meta }, view } = stage;
  /** What's set. */
  let years = 100, mins = 60, wet: Wetness = "dry", plan = "none", clogged = false, amount: Bound = "inches";
  let scene: RainScene | null = null, first: FirstLook, before: FirstLook, begun = false, playing = false, speed = 300;
  /** Times it was opened or closed, and storms so far. */
  let opened = 0, storms = 0;

  const around = () => {
    const { x, z } = view.controls.target, half = meta.size_m / 2;
    return windowAt(meta, x + half, half - z);
  };
  first = await loadWindow(meta, around());

  // ---------------------------------------------------------------- the storm
  const planOf = (id: string): FloodPlan => {
    const p = { ...NO_PLAN, ...PLANS.find((q) => q[0] === id)![2] };
    // Pipes that clog carry nothing, whatever their size.
    return clogged ? { ...p, culverts: 0 } : p;
  };
  const go = () => {
    begun = playing = true;
    storms++;
    speed = mins > TOO_LONG ? 900 : 300;
    void scene!.start({ storm: atlasStorm(atlas, years, mins, amount), wet }, planOf(plan), Object.fromEntries(PLANS.map(([id]) => [id, planOf(id)])));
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
  const much = h("b", {}), range = h("p", { className: "small" }), warning = h("p", { className: "warn", hidden: true }, LONG_ONES), tooLong = h("p", { className: "warn", hidden: true }, LONG_ONES);
  const onto = h("p", { className: "small" });
  const measure = () => {
    much.textContent = `${inches(depth(atlas, years, mins, 0, amount))} in`;
    range.textContent = `NOAA's figure for the canyon's mouth. It could be anything from ${inches(depth(atlas, years, mins, 0, "low"))} to ${inches(depth(atlas, years, mins, 0, "high"))}.${listed(atlas, years, mins) ? "" : " Filled in between the lengths and rarities NOAA gives."}`;
    warning.hidden = tooLong.hidden = mins <= TOO_LONG;
    onto.textContent = wet === "dry" ? "It falls on dry ground, all over the part you're looking at. You can change the ground next." : `It falls on ${wet === "soaked" ? "soaked" : "damp"} ground, as you set it.`;
  };
  const place = h("section", { className: "place" }, h("h3", {}, "How big a storm?"),
    slide("rare", "How rare", RARE, years, (v) => (v === 1 ? "Once a year" : `Once in ${v.toLocaleString()} years`), (v) => { years = v; measure(); }),
    slide("long", "How long it rains", LONG, mins, long, (v) => { mins = v; measure(); }),
    h("div", { className: "big" }, h("div", {}, much, "of rain")), range, warning,
    h("button", { id: "rain", className: "primary", onclick: go }, "Let it rain"),
    onto);
  measure();

  // ---------------------------------------------------------------- what it's doing
  const fell = h("b", {}), stuck = h("b", {}), stuckBox = h("div", {}, stuck, "homes with no way out"), roads = h("p", { className: "small" }), creek = h("p", {});
  const see = h("button", { id: "see", onclick: () => {
    const f = scene?.frame, i = f?.shut[Math.floor(f.shut.length / 2)], { n } = infoOf();
    if (i === undefined) return;
    const cell = meta.grid.cell_m, [x, z] = [first.window.x + ((i % n) + 0.5) * cell - meta.size_m / 2, meta.size_m / 2 - (first.window.y + (first.window.tall ?? meta.size_m) - (Math.floor(i / n) + 0.5) * cell)];
    view.lookAt(x, z, 260);
    stage.clear();
  } }, "Show me a flooded road");
  const infoOf = () => ({ n: (first.window.wide ?? meta.size_m) / meta.grid.cell_m });
  const watch = h("section", {}, h("div", { className: "big" }, h("div", {}, fell, "of rain so far"), stuckBox), creek, roads, tooLong,
    h("div", { className: "row" }, see, h("button", { id: "again", onclick: over }, "Another storm")),
    h("p", { className: "small", id: "rough" }, "Flood sizes are rough. A real one could be half as big, or several times bigger. Don't use this to decide what's safe."));

  // ---------------------------------------------------------------- the steps
  const choose = <T extends string>(name: string, label: string, list: [T, string, string][], now: () => T, set: (id: T) => void) => {
    const all = list.map(([id, title, small]) => {
      const box = h("input", { type: "radio", name, id: `${name}-${id}`, value: id, onchange: () => set(id) }), what = h("small", {}, small);
      return { id, box, what, row: h("label", { className: "choice" }, box, h("span", {}, title, what)) };
    });
    return { all, el: h("div", { className: "choose", role: "radiogroup", ariaLabel: label }, ...all.map((c) => c.row)), sync: () => all.forEach((c) => (c.box.checked = c.id === now())) };
  };
  const ground = choose("wet", "How wet the ground is", WET, () => wet, (w) => { wet = w; measure(); go(); });
  const plans = choose("plan", "What to do about it", PLANS.map(([id, title]): [string, string, string] => [id, title, ""]), () => plan, (id) => {
    plan = id;
    scene!.plan(planOf(id));
  });
  const outcome = (r: Result) => (r.cutOff ? `${plural(r.cutOff, "home")} cut off, for up to ${lasted(r.longest * 60)}` : "Nobody cut off");
  const away = h("p", { className: "small", hidden: true }, "The ponds are only for Tollgate Canyon itself, which isn't in this view.");
  const answer = h("div", { className: "answer" }), best = h("strong", {}), why = h("p", {});
  answer.append(best, why);
  let compared = "";
  const compare = () => {
    const { tried } = scene!, key = `${storms}|${tried.size}`;
    if (key === compared) return;
    compared = key;
    away.hidden = scene!.canyon;
    for (const c of plans.all) c.what.textContent = tried.has(c.id) ? outcome(tried.get(c.id)!) : "Working it out…";
    const as = tried.get("none"), one = PLANS.slice(1, 4).filter(([id]) => tried.has(id)), all = tried.size === PLANS.length;
    answer.hidden = !all;
    if (!all || !as) return;
    const by = (id: string) => tried.get(id)!, score = (r: Result) => r.cutOff * 1e4 + r.longest, [id, title] = one.reduce((a, b) => (score(by(b[0])) < score(by(a[0])) ? b : a));
    const helps = score(by(id)) < score(as);
    best.textContent = !as.cutOff ? "Nobody is cut off in this storm" : helps ? `Best single step: ${title.toLowerCase()}` : "None of these helps in this storm";
    why.textContent = !as.cutOff ? "Try a rarer storm, or wetter ground." : helps ? (by(id).cutOff < as.cutOff ? `${plural(by(id).cutOff, "home")} cut off instead of ${as.cutOff}. All three together: ${by("all").cutOff}.` : `As many homes are cut off, for up to ${lasted(by(id).longest * 60)} instead of ${lasted(as.longest * 60)}.`) : "The water is too high for them.";
  };
  const clog = h("input", { type: "checkbox", id: "clogged", onchange: () => { clogged = clog.checked; go(); } });
  const range3 = h("select", { id: "amount", onchange: () => { amount = range3.value as Bound; measure(); go(); } }, ...([["inches", "NOAA's best estimate"], ["low", "The low end of its range"], ["high", "The high end of its range"]] as const).map(([v, t]) => h("option", { value: v }, t)));
  const facts = h("dl", { className: "facts" });
  let known: Result | null | undefined;
  const steps: Step[] = [
    { id: "ground", title: "Ground", next: "change how wet the ground is", el: h("section", {}, ground.el), shown: ground.sync },
    { id: "protect", title: "Protect", next: "keep people from being cut off", shown: plans.sync, tick: compare,
      el: h("section", {}, answer, plans.el, away, h("p", { className: "small" }, "Nobody lists the pipes under these roads. They're taken to be 24 inches across, and 48 when bigger. Each pond holds an acre of water a foot deep, in a side gully above the canyon's road.")) },
    { id: "closer", title: "Look closer", next: "look closer",
      el: h("section", {}, facts, h("label", { className: "check" }, clog, h("span", {}, "What if the pipes clog?", h("small", {}, "Branches and mud often block them in a real flood"))), h("label", { className: "field" }, "How much rain", range3)),
      tick() {
        const r = scene!.result;
        if (r === known) return;
        known = r;
        const e = YEARS.includes(years) ? expected(CANYON_KM2, years) : null;
        fill(facts, ...(r ? [
          ...(r.peak ? fact("Canyon creek at its highest", cfs(r.peak)) : []),
          ...(r.peak && e ? fact(`USGS expects, once in ${years} years`, `${Math.round(e.low * CFS)} to ${Math.round(e.high * CFS)}`) : []),
          ...fact("Roads under 6 inches or more", r.roadSix ? feet(r.roadSix) : "None"), ...fact("Roads under a foot or more", r.roadFoot ? feet(r.roadFoot) : "None"),
          ...(r.first >= 0 ? fact("First home cut off after", lasted(r.first)) : []), ...fact("Homes the creeks reach", String(r.reached)),
        ] : [h("dt", {}, "Still working it out…")]));
      } },
  ];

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
  /** Rain from the top down, the canyon's creek from the bottom up. */
  const chart = () => {
    const { frames, end, now } = scene!, w = art.clientWidth, H = art.clientHeight, key = `${w}|${frames.length}|${Math.round((now / end) * w)}|${opened}|${scene!.result?.peak}`;
    if (key === drawn || !w || !end) return;
    drawn = key;
    const dpr = Math.min(2, devicePixelRatio), g = art.getContext("2d")!;
    art.width = w * dpr;
    art.height = H * dpr;
    g.scale(dpr, dpr);
    const wettest = Math.max(1, ...frames.map((f) => f.rate)), highest = Math.max(0.3, ...frames.map((f) => f.creek)), x = (t: number) => (t / end) * w;
    g.fillStyle = "#6fb4ffb0";
    for (const f of frames) g.fillRect(x(f.t), 0, Math.max(1, x(frames[1]?.t ?? 0) - 0.5), (f.rate / wettest) * H * 0.45);
    g.beginPath();
    g.moveTo(0, H);
    for (const f of frames) g.lineTo(x(f.t), H - 2 - (f.creek / highest) * H * 0.7);
    g.lineTo(x(frames[frames.length - 1]?.t ?? 0), H);
    g.fillStyle = "#b07f4e99";
    g.fill();
    g.fillStyle = "#fff";
    g.fillRect(x(now) - 1, 0, 2, H);
  };

  // ---------------------------------------------------------------- every picture
  let skyAt = "", said = "";
  const sky = () => {
    const f = scene?.frame, raining = begun && !!f && scene!.now < mins * 60, soaked = begun && !!f && f.fallen > 1, key = `${begun}|${raining}|${soaked}|${Math.floor((scene?.now ?? 0) / 900)}`;
    if (key === skyAt) return;
    skyAt = key;
    const tempC = 18, cloud = !begun ? 0.75 : raining ? 1 : 0.6;
    view.setTime(new Date(DAY + (scene?.now ?? 0) * 1000), cloud);
    view.setWeather({ windSpeed: 3, windGust: 7, windFromDeg: 230, tempC, rh: 90, solar: 200, rain: soaked ? 4 : raining ? 1 : 0, snowDepth: 0, liveHerb: 60, liveWoody: 90 });
  };
  const tell = () => {
    const f = scene?.frame;
    if (!f) return;
    const key = `${inches(f.fallen)}|${f.cutOff}|${f.shut.length}|${Math.round(f.creek * CFS)}`;
    if (key === said) return;
    said = key;
    fell.textContent = `${inches(f.fallen)} in`;
    stuck.textContent = String(f.cutOff);
    stuckBox.classList.toggle("bad", f.cutOff > 0);
    creek.textContent = f.creek ? `Canyon creek: ${cfs(f.creek)}` : "";
    roads.textContent = f.shut.length ? `Roads under water in red${f.cutOff ? ", homes with no way out in purple" : ""}.` : "No road is under water.";
    see.hidden = !f.shut.length;
  };

  return {
    get scene() {
      return scene;
    },
    place, watch, steps, bar, over: [], now: "Storm",
    hands: { tap() {} },
    hint: () => "",
    started: () => begun,
    headline() {
      const f = scene?.frame;
      return f ? `${inches(f.fallen)} in of rain, ${plural(f.cutOff, "home")} cut off` : "Getting the storm ready…";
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
        known = undefined;
        compared = "";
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
      const text = lasted(scene.now), under = scene.now < mins * 60 ? "Raining" : "Rain's over";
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
