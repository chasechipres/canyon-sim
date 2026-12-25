// The Fire tab: what's burning, what it has cost, and the same fire with and without your plan.
import { acreText, acres, clock, feet, fill, h, mph } from "./dom.ts";
import { RESPONSES } from "../sim/response.ts";
import { SETTINGS, type Settings } from "../sim/settings.ts";
import { replayBox } from "./replay.ts";
import type { App } from "./state.ts";

export function firePanel(app: App, watch: HTMLElement): { el: HTMLElement; tick: () => void } {
  const s = app.session;
  const big = h("div", { className: "big" }), more = h("dl", { className: "facts" }), log = h("ol", { className: "log" });
  const intro = h("p", {}, "Tap anywhere in the canyon to start a fire. Tap again to start another.");
  const planBox = h("input", { type: "checkbox", id: "use-plan", onchange: () => { app.usePlan = planBox.checked; app.runPlan(); } });
  const planRow = h("label", { className: "check" }, planBox, h("span", {}, "With my protection plan", h("small", {}, "Turn off to see the same fire without it")));
  const embers = h("input", { type: "checkbox", id: "embers", checked: true, onchange: () => s.change({ embers: embers.checked }) });
  const set = (k: keyof Settings) => app.numbers[k] ?? SETTINGS[k].value, KEYS = Object.keys(RESPONSES[0].sends) as (keyof (typeof RESPONSES)[0]["sends"])[];
  const onRecord = h("option", { value: "record" }, "The ones that came");
  const crews = h("select", { id: "crews", ariaLabel: "Firefighters", onchange: () => {
    const next = { ...app.numbers }, r = RESPONSES.find((x) => x.id === crews.value);
    if (crews.value === "record") return app.setRecord(true);
    if (!r) return;
    app.record = false;
    for (const k of KEYS) {
      if (r.sends[k] === SETTINGS[k].value) delete next[k];
      else next[k] = r.sends[k];
    }
    app.setNumbers(next);
  } }, ...RESPONSES.map((r) => h("option", { value: r.id }, r.label)), h("option", { value: "own", disabled: true }, "Your own"), onRecord);
  const crewsSay = h("small", {});
  const syncCrews = () => {
    onRecord.hidden = onRecord.disabled = !app.past;
    if (app.past && app.record) {
      crews.value = "record";
      crewsSay.textContent = "The engines, crews, bulldozers and aircraft the fire's own reports counted, hour by hour. Pick another to see what they changed.";
      return;
    }
    crews.value = RESPONSES.find((r) => KEYS.every((k) => r.sends[k] === set(k)))?.id ?? "own";
    const some = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 || one === "aircraft" ? "" : "s"}`] : []);
    const who = [...some(set("engines"), "engine"), ...some(set("handCrews"), "hand crew"), ...some(set("dozers"), "bulldozer"), ...some(set("aircraft"), "aircraft")];
    crewsSay.textContent = who.length ? `${who.join(", ")}. First ones after ${set("firstCrews")} minutes. Change any of it in Settings.` : "Nobody comes. The fire burns until it runs out or the weather turns.";
  };
  app.on(syncCrews);
  syncCrews();
  const syncPlan = () => {
    planRow.hidden = app.planEmpty;
  };
  app.on(syncPlan);
  syncPlan();
  const actions = h("div", { className: "row" },
    h("button", { id: "luck", onclick: () => { s.change({ seed: s.spec.seed + 1 }); app.notice("Same fire start, different gusts and embers"); } }, "Different luck"),
    h("button", { id: "clear", onclick: () => { s.clear(); app.setTool("fire"); } }, "Put it out"));
  const warning = h("p", { className: "warn", hidden: true });
  const replays = replayBox(app);
  const el = h("section", {}, intro, replays.el, big, more, warning, planRow, h("label", { className: "check" }, embers, h("span", {}, "Embers", h("small", {}, "They light new fires ahead and most homes that burn"))), h("label", { className: "pick" }, h("span", {}, "Firefighters", crewsSay), crews), watch, actions, log);

  let shownEvents = -1, shownAt = -1;
  return {
    el,
    tick() {
      replays.tick();
      const st = s.stats, on = s.spec.starts.length > 0 && st !== null;
      intro.hidden = on;
      for (const x of [big, more, actions, log]) x.hidden = !on;
      planBox.checked = app.usePlan;
      if (!on || !st) return;
      const at = Math.floor(s.now / 60);
      if (at !== shownAt || s.catchingUp) {
        shownAt = at;
        fill(big,
          h("div", {}, h("b", {}, acres(st.burnedHa)), acreText(st.burnedHa).endsWith("acre") ? " acre burned" : " acres burned"),
          h("div", { className: st.homesLost ? "bad" : "" }, h("b", {}, String(st.homesLost)), ` of ${app.homes.toLocaleString()} homes lost`),
          h("div", { className: st.homesCutOff ? "cut" : "" }, h("b", {}, String(st.homesCutOff)), " with no road out"));
        const fact = (k: string, v: string) => [h("dt", {}, k), h("dd", {}, v)];
        fill(more, ...fact("Fastest spread", st.fastest > 0.05 ? mph(st.fastest) === "0 mph" ? "under 1 mph" : mph(st.fastest) : "barely moving"), ...fact("Tallest flames", feet(st.tallest)), ...fact("Burned in treetops", acreText(st.crownHa)), ...fact("Fires lit by embers", st.spotFires.toLocaleString()), ...(st.line ? [...fact("Fire line built", st.line < 800 ? feet(st.line) : `${(st.line / 1609.34).toFixed(1)} miles`), ...fact("Edge held by crews", `${Math.round(100 * st.contained)}%`)] : []));
        warning.hidden = !st.leftMap;
        warning.textContent = "The fire has reached the edge of the map and stops there. The real one would keep going, so all of this is at least that much.";
      }
      const events = s.events.filter((e) => e.t <= s.now);
      if (events.length !== shownEvents) {
        shownEvents = events.length;
        fill(log, ...events.slice(-40).reverse().map((e) =>
          h("li", { className: e.kind }, h("time", {}, clock(s.spec.start + e.t * 1000)),
            e.col === undefined || e.row === undefined ? h("span", {}, e.text)
              : h("button", { className: "link", onclick: () => app.view.lookAt(...app.cellWorld(e.col!, e.row!), 500) }, e.text))));
      }
    },
  };
}
