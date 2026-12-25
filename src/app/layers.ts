// The list of layers, in the step for looking closer: what to show on the map, and how strongly. Most rows fade something that's always drawn; roads, homes and
// the hours a fire burned are drawn only when they're asked for. Choices are kept in the browser.
import { DEMO } from "../map/files.ts";
import type { HomeDots, RoadLines } from "../scene/landmarks.ts";
import { HOURS } from "../scene/terrain.ts";
import { clock, fill, h } from "./dom.ts";
import { FUEL_GROUPS, drawGround } from "./overlay.ts";
import type { App } from "./state.ts";
import type { Trace } from "./trace.ts";

const KEY = "canyon.layers";
interface Row {
  id: string;
  name: string;
  /** Shown at first, and how strongly, 0..1. Rows without a strength are only on or off. */
  on: boolean;
  fade?: number;
  /** Show it this strongly. 0 is off. */
  set: (v: number) => void;
  /** Hide the row when it has nothing to show. */
  when?: () => boolean;
  key?: () => HTMLElement;
}
type Choice = { on: boolean; fade: number };

/** Colours for homes: standing, hardened, no way out, burning or lost. */
const HOMES: { name: string; colour: [number, number, number] }[] = [
  { name: "Standing", colour: [244, 239, 230] }, { name: "Hardened", colour: [110, 170, 235] }, { name: "No road out", colour: [214, 122, 240] }, { name: "Burning or lost", colour: [255, 92, 66] },
];
const swatches = (list: { name: string; color: readonly number[] }[]) => h("div", { className: "swatches" }, ...list.map((g) => h("span", {}, h("i", { style: `background:rgb(${g.color})` }), g.name)));

/** Seconds per colour, so that six cover the fire so far. */
export const perColour = (t: number) => [10, 15, 30, 60, 120, 180, 240].map((m) => m * 60).find((s) => s * HOURS.length >= t) ?? 14400;

export interface Layers {
  el: HTMLElement;
  tick(): void;
  isOn(id: string): boolean;
  turn(id: string, on: boolean): void;
  /** Draw what was chosen, or go back to the plain canyon while nothing is simulated. */
  live(on: boolean): void;
}

export function layers(app: App, trace: Trace): Layers {
  const { view, session } = app, show = view.terrain.uniforms.uShow.value, hours = h("div", { className: "hours" });
  let live = false, roads: RoadLines | null = null, homes: HomeDots | null = null, roadsNow = 0, homesNow = 0, fuelDraws = 0;
  const marks = () => import("../scene/landmarks.ts");
  const ground = () => {
    // A slider sends many of these: draw at most once a frame.
    cancelAnimationFrame(fuelDraws);
    fuelDraws = requestAnimationFrame(() => { if (live) drawGround(app); });
  };
  const rows: [string, Row[]][] = [["The fire", [
    { id: "path", name: "Path, with times", on: false, fade: 1, set: (v) => (trace.path = v) },
    { id: "hours", name: "When it burned", on: false, fade: 0.9, set: (v) => (show.z = v), key: () => hours },
    { id: "burned", name: "Burned ground", on: true, fade: 1, set: (v) => (show.y = v) },
    { id: "smoke", name: "Smoke", on: true, fade: 1, set: (v) => (view.smokeFade = v) },
    { id: "line", name: "Firefighters' line", on: true, fade: 1, set: (v) => (trace.line = v) },
    { id: "real", name: "Where the real fire ended", on: true, set: (v) => (view.edgeShown = v > 0), when: () => app.past !== null },
  ]], ["The land", [
    { id: "wind", name: "Wind", on: false, fade: 1, set: (v) => (view.windFade = v) },
    { id: "fuel", name: "Fuel map", on: false, fade: 0.75, set: (v) => {
      app.fuelShown = v > 0;
      if (v) app.fades.fuel = v;
      ground();
    }, key: () => swatches(FUEL_GROUPS) },
    { id: "homes", name: "Homes", on: false, fade: 1, set: (v) => {
      homesNow = v;
      if (homes) homes.fade = v;
      else if (v) void marks().then((m) => {
        homes ??= new m.HomeDots(view);
        homes.fade = homesNow;
        dotted = "";
      }, failed);
    }, key: () => swatches(HOMES.map((q) => ({ name: q.name, color: q.colour }))) },
    { id: "roads", name: "Roads", on: false, fade: 0.9, set: (v) => {
      roadsNow = v;
      if (roads) roads.fade = v;
      else if (v) void marks().then((m) => {
        roads ??= new m.RoadLines(view);
        roads.fade = roadsNow;
      }, failed);
    } },
    { id: "plan", name: "Your protection plan", on: true, fade: 1, set: (v) => {
      app.fades.plan = v;
      ground();
    }, when: () => !app.planEmpty },
    { id: "pins", name: DEMO ? "Pins" : "Pins and tags", on: true, set: (v) => (view.markers.visible = v > 0) },
    { id: "plants", name: "Trees and brush", on: true, set: (v) => (view.plantsShown = v > 0) },
    { id: "photo", name: "Aerial photo", on: true, fade: 1, set: (v) => (show.x = v) },
  ]]];
  const all = rows.flatMap(([, r]) => r), failed = () => app.notice("That layer didn't load. Check your connection and try again.");
  let dotted = "", standing: App["land"]["structures"] | null = null, lived: number[] = [];

  const chosen = new Map<string, Choice>(all.map((r) => [r.id, { on: r.on, fade: r.fade ?? 1 }]));
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Partial<Choice>>;
    for (const r of all) {
      const k = kept[r.id];
      if (r.id !== "real" && r.id !== "path" && typeof k?.on === "boolean" && typeof k.fade === "number" && k.fade > 0 && k.fade <= 1) chosen.set(r.id, { on: k.on, fade: r.fade ? k.fade : 1 });
    }
  } catch { /* nothing kept, or not allowed to look */ }
  const keep = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(chosen)));
    } catch { /* it's only a preference */ }
  };

  /** How strongly each is drawn now. Only what differs is set, so nothing is drawn or fetched for the layers left alone. */
  const drawn = new Map(all.map((r) => [r.id, r.on ? r.fade ?? 1 : 0]));
  const put = (r: Row, v: number) => {
    if (drawn.get(r.id) === v && r.id !== "real") return;
    drawn.set(r.id, v);
    r.set(v);
  };
  const sync: (() => void)[] = [];
  const draw = (r: Row) => {
    const c = chosen.get(r.id)!, box = h("input", { type: "checkbox", id: `layer-${r.id}` }), many = h("output", {}), key = r.key?.();
    const slide = r.fade === undefined ? null : h("input", { type: "range", min: "5", max: "100", step: "5", ariaLabel: `${r.name}: how strong` });
    const now = () => {
      box.checked = c.on;
      if (slide) {
        slide.value = String(Math.round(c.fade * 100));
        slide.hidden = many.hidden = !c.on;
        many.textContent = `${slide.value}%`;
      }
      if (key) key.hidden = !c.on;
    };
    box.onchange = () => {
      c.on = box.checked;
      put(r, c.on ? c.fade : 0);
      now();
      keep();
    };
    if (slide) slide.oninput = () => {
      c.fade = Number(slide.value) / 100;
      put(r, c.fade);
      now();
      keep();
    };
    const el = h("div", { className: "layer" }, h("label", {}, box, h("span", {}, r.name)), slide, many, key);
    sync.push(() => {
      el.hidden = r.when ? !r.when() : false;
      if (r.id === "real") c.on = view.edgeShown; // the replay has a switch for it too
      now();
    });
    return el;
  };
  const el = h("details", { id: "layers", ontoggle: () => { if (el.open) sync.forEach((f) => f()); } }, h("summary", {}, "Layers on the map"), h("div", { className: "layers" },
    ...rows.flatMap(([title, list]) => [h("h3", {}, title), ...list.map(draw)]),
    h("button", { id: "layers-normal", onclick: () => {
      for (const r of all) {
        Object.assign(chosen.get(r.id)!, { on: r.on, fade: r.fade ?? 1 });
        put(r, r.on ? r.fade ?? 1 : 0);
      }
      sync.forEach((f) => f());
      keep();
    } }, "Back to normal")));

  const turn = (id: string, on: boolean) => {
    const r = all.find((q) => q.id === id)!, c = chosen.get(id)!;
    c.on = on;
    put(r, on ? c.fade : 0);
    sync.forEach((f) => f());
  };

  let sharpened = false, since = 0;
  view.onGround = () => (sharpened = true);
  let hoursSay = "";
  return {
    el,
    isOn: (id) => chosen.get(id)!.on,
    turn,
    live(on) {
      live = on;
      for (const r of all) if (r.id !== "real") {
        const c = on ? chosen.get(r.id)! : { on: r.on, fade: r.fade ?? 1 };
        put(r, c.on ? c.fade : 0);
      }
    },
    tick() {
      if (sharpened && performance.now() - since > 1500) {
        since = performance.now();
        sharpened = false;
        trace.again();
        if (roadsNow) roads?.again();
        standing = null;
        dotted = "";
      }
      show.w = perColour(session.ahead);
      if (el.open && show.z > 0) {
        const n = HOURS.length, say = `${session.spec.start}|${show.w}|${session.ahead > 0}`;
        if (say !== hoursSay) {
          hoursSay = say;
          const time = (k: number) => clock(session.spec.start + k * show.w * 1000);
          fill(hours, h("div", { className: "ramp" }, ...HOURS.map((c) => h("i", { style: `background:rgb(${c})` }))), h("div", { className: "ends" }, h("span", {}, time(0)), h("span", {}, time(n / 2)), h("span", {}, time(n))));
        }
      }
      if (homes && homesNow) {
        const f = session.frame, at = Math.floor(session.now / 60), key = `${at}|${f?.run}|${f?.t}|${app.plan.hardened.size}|${app.usePlan}|${app.land.structures.length}`;
        if (key !== dotted) {
          dotted = key;
          if (standing !== app.land.structures) {
            standing = app.land.structures;
            lived = standing.flatMap((s, k) => (s.kind === "home" && k < view.buildings.count ? [k] : []));
            homes.place(lived.map((k) => [view.buildings.center(k)[0], view.buildings.center(k)[1]]));
          }
          homes.paint(lived.map((k) => HOMES[f && f.structLit[k] <= session.now ? 3 : !DEMO && f && f.cutOffAt[k] <= session.now ? 2 : app.usePlan && app.plan.hardened.has(k) ? 1 : 0].colour));
        }
      }
    },
  };
}
