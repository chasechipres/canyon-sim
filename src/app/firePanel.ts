// What the wildfire's panel holds: where it starts, what it has done so far, and the steps about firefighters, a closer look
// and the fire's numbers. The weather and the protection steps have files of their own.
import { acreText, acres, clock, feet, fill, h, mph, plural } from "./dom.ts";
import { DEMO } from "../map/files.ts";
import { emptyPlan } from "../map/scenario.ts";
import { RESPONSES } from "../sim/response.ts";
import { SETTINGS, type Settings } from "../sim/settings.ts";
import { compass } from "../sim/weather.ts";
import { START } from "./explore.ts";
import { replayBox } from "./replay.ts";
import { settingsPanel } from "./settingsPanel.ts";
import type { App } from "./state.ts";
import { tagsPanel } from "./tagsPanel.ts";

type Part = { el: HTMLElement; tick: () => void };

/** Where does it start? And, once it has, what has it done? */
export function firePanel(app: App): { place: HTMLElement; watch: HTMLElement; headline: () => string; tick: () => void } {
  const s = app.session, replays = replayBox(app);
  const day = h("p", { className: "small" });
  const pick = h("button", { id: "spot", onclick: async () => {
    const [x, z] = app.world(...START);
    if (!(await app.reach(x, z, true))) return;
    s.ignite(...app.cell(x, z));
    app.rest();
  } }, "Pick a spot for me");
  // A plan or numbers changed on an earlier visit would otherwise quietly make this another fire.
  const kept = h("p", { className: "small" });
  const fresh = h("button", { className: "link", id: "fresh", onclick: () => {
    app.setNumbers({});
    app.setPlan(emptyPlan(app.plan.land.length));
  } }, "Start fresh");
  app.on(() => {
    const n = Object.keys(app.numbers).length, what = [...(app.planEmpty ? [] : ["your protection plan"]), ...(n ? [`${plural(n, "number")} you changed`] : [])];
    fill(kept, what.length ? `Still in place: ${what.join(" and ")}. ` : null, what.length ? fresh : null);
  });
  const place = h("section", { className: "place" }, h("h3", {}, "Where does it start?"), h("p", {}, matchMedia("(pointer: coarse)").matches ? "Tap anywhere in the canyon." : "Click anywhere in the canyon."), pick, day, kept, replays.pick);

  const big = h("div", { className: "big" }), cut = h("p", { className: "cut", hidden: true }), warning = h("p", { className: "warn", hidden: true });
  const arrow = h("i", { className: "arrow", "aria-hidden": "true" }, "↑"), wind = h("span", {}), windRow = h("p", { className: "small" }, arrow, wind);
  const another = h("button", { id: "another", onclick: () => app.setTool(app.tool === "fire" ? "none" : "fire") }, "Start another");
  const over = h("button", { id: "clear", onclick: () => { s.clear(); app.rest(); } }, "Start over");
  const actions = h("div", { className: "row" }, another, over);
  const watch = h("section", {}, replays.box, big, cut, warning, windRow, actions);

  let said = "", blown = "";
  return {
    place, watch,
    headline: () => (s.stats ? `${s.stats.leftMap ? "At least " : ""}${acreText(s.stats.burnedHa)} burned, ${plural(s.stats.homesLost, "home")} lost` : ""),
    tick() {
      replays.tick();
      const { label, weather } = app.conditions, w = app.wind?.weather;
      if (!s.spec.starts.length) {
        const text = `${label}${Array.isArray(weather) ? "" : `, wind ${mph(weather.windSpeed)} from ${compass(weather.windFromDeg)}`}. You can change that next.`;
        if (day.textContent !== text) day.textContent = text;
      }
      if (w) {
        const text = `Wind ${mph(w.windSpeed)} from ${compass(w.windFromDeg)}`;
        if (text !== blown) wind.textContent = blown = text;
        // Point the arrow the way the wind blows on screen, whichever way the camera faces.
        const { controls: { target }, camera: { position } } = app.view, facing = Math.atan2(target.x - position.x, -(target.z - position.z));
        arrow.style.transform = `rotate(${w.windFromDeg + 180 - (facing * 180) / Math.PI}deg)`;
      }
      another.setAttribute("aria-pressed", String(app.tool === "fire"));
      actions.hidden = !!app.past;
      const st = s.stats;
      if (!st || !s.spec.starts.length) return;
      const key = `${acres(st.burnedHa)}|${st.homesLost}|${st.homesCutOff}|${st.leftMap}|${app.homes}`;
      if (key === said) return;
      said = key;
      fill(big,
        h("div", {}, h("b", {}, acres(st.burnedHa)), acreText(st.burnedHa).endsWith("acre") ? "acre burned" : "acres burned"),
        h("div", { className: st.homesLost ? "bad" : "" }, h("b", {}, String(st.homesLost)), st.homesLost === 1 ? "home lost" : "homes lost"));
      cut.hidden = !st.homesCutOff;
      cut.textContent = `${plural(st.homesCutOff, "home")} with no road out, in purple`;
      warning.hidden = !st.leftMap;
      warning.textContent = "The fire has reached the edge of the map and stops there. The real one would keep going, so all of this is at least that much.";
    },
  };
}

const fact = (k: string, v: string) => [h("dt", {}, k), h("dd", {}, v)];

/** Who comes to fight it. `watch` is the way in to seeing them at work (crews/open.ts). */
export function crewsPanel(app: App, watch: HTMLElement): Part {
  const KEYS = Object.keys(RESPONSES[0].sends) as (keyof (typeof RESPONSES)[0]["sends"])[];
  const set = (k: keyof Settings) => app.numbers[k] ?? SETTINGS[k].value;
  const some = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 || one === "aircraft" ? "" : "s"}`] : []);
  const who = (n: (k: (typeof KEYS)[number]) => number) => [...some(n("engines"), "engine"), ...some(n("handCrews"), "hand crew"), ...some(n("dozers"), "bulldozer"), ...some(n("aircraft"), "aircraft")].join(", ");
  const send = (id: string) => {
    if (id === "record") return app.setRecord(true);
    const r = RESPONSES.find((x) => x.id === id), next = { ...app.numbers };
    if (!r) return;
    app.record = false;
    for (const k of KEYS) {
      if (r.sends[k] === SETTINGS[k].value) delete next[k];
      else next[k] = r.sends[k];
    }
    app.setNumbers(next);
  };
  const NAMES: Record<string, string> = { none: "Nobody", typical: "A typical response", big: "A big response" };
  const choice = (id: string, label: string, small: string) => {
    const box = h("input", { type: "radio", name: "crews", id: `crews-${id}`, value: id, onchange: () => send(id) }), what = h("small", {}, small);
    return { id, box, what, row: h("label", { className: "choice" }, box, h("span", {}, label, what)) };
  };
  const all = [
    choice("record", "The ones that came", "What the fire's own reports counted, hour by hour"),
    ...RESPONSES.map((r) => choice(r.id, NAMES[r.id] ?? r.label, who((k) => r.sends[k]) || "It burns until it runs out or the weather turns")),
    choice("own", "Your own", ""),
  ];
  const when = h("p", { className: "small" }), facts = h("dl", { className: "facts" });
  const sync = () => {
    const past = !!app.past, now = past && app.record ? "record" : RESPONSES.find((r) => KEYS.every((k) => r.sends[k] === set(k)))?.id ?? "own";
    for (const c of all) {
      c.box.checked = c.id === now;
      c.row.hidden = (c.id === "record" && !past) || (c.id === "own" && now !== "own");
      if (c.id === "own") c.what.textContent = who(set);
    }
    when.textContent = now === "none" || now === "record" ? "" : `The first arrive after ${set("firstCrews")} minutes. How many and how fast is up to you, under Fine-tune.`;
  };
  app.on(sync);
  sync();
  let built = "";
  return {
    el: h("section", {}, h("div", { className: "choose", role: "radiogroup", ariaLabel: "Firefighters" }, ...all.map((c) => c.row)), watch, when, facts),
    tick() {
      const st = app.session.stats, key = st?.line ? `${st.line.toFixed()}|${st.contained.toFixed(2)}` : "";
      if (key === built) return;
      built = key;
      fill(facts, ...(st?.line ? [...fact("Fire line built", st.line < 800 ? feet(st.line) : `${(st.line / 1609.34).toFixed(1)} miles`), ...fact("Edge held by crews", `${Math.round(100 * st.contained)}%`)] : []));
    },
  };
}

/** More about this fire, and things to lay over the canyon. */
export function closerPanel(app: App, ...overlays: HTMLElement[]): Part {
  const s = app.session, facts = h("dl", { className: "facts" }), log = h("ol", { className: "log" });
  const events = h("details", {}, h("summary", {}, "What has happened"), log);
  let shownEvents = "", shownAt = "";
  return {
    el: h("section", {}, facts, ...overlays, events),
    tick() {
      const st = s.stats;
      if (!st) return;
      const at = `${s.run}|${Math.floor(s.now / 60)}|${s.catchingUp}`;
      if (at !== shownAt) {
        shownAt = at;
        fill(facts, ...fact("Fastest spread", st.fastest > 0.05 ? mph(st.fastest) === "0 mph" ? "under 1 mph" : mph(st.fastest) : "barely moving"), ...fact("Tallest flames", feet(st.tallest)), ...fact("Burned in treetops", acreText(st.crownHa)), ...fact("Fires lit by embers", st.spotFires.toLocaleString()));
      }
      // Everything seen so far. Going back leaves what comes after in the list, fainter.
      const past = app.moments.filter((e) => e.t <= s.seen), key = `${s.shownRun}|${past.length}|${Math.floor(s.now / 60)}`;
      if (key === shownEvents) return;
      shownEvents = key;
      fill(log, ...past.slice(-40).reverse().map((e) =>
        h("li", { className: `${e.kind}${e.t > s.now + 1 ? " later" : ""}` }, h("time", {}, clock(s.spec.start + e.t * 1000)),
          h("button", { className: "link", onclick: () => app.showMoment(e) }, e.text))));
    },
  };
}

/** Everything else that can be changed: luck, embers, the numbers behind it, and what the map doesn't know. */
export function finePanel(app: App): Part {
  const s = app.session, settings = settingsPanel(app), tags = DEMO ? null : tagsPanel(app);
  const embers = h("input", { type: "checkbox", id: "embers", checked: true, onchange: () => s.change({ embers: embers.checked }) });
  return {
    el: h("section", {},
      h("button", { id: "luck", onclick: () => { s.change({ seed: s.spec.seed + 1 }); app.notice("Same start, different gusts and embers"); } }, "Same fire, different luck"),
      h("label", { className: "check" }, embers, h("span", {}, "Embers", h("small", {}, "They light new fires ahead and most homes that burn"))),
      h("details", { id: "numbers" }, h("summary", {}, "The numbers behind the fire"), settings.el),
      tags && h("details", { id: "tags" }, h("summary", {}, "What the map doesn't know"), tags.el)),
    tick() {
      settings.tick();
      tags?.tick();
    },
  };
}
