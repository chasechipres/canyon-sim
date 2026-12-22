// The Fire tab: what's burning, what it has cost, and the same fire with and without your plan.
import { acreText, acres, clock, feet, fill, h, mph } from "./dom.ts";
import type { App } from "./state.ts";

export function firePanel(app: App): { el: HTMLElement; tick: () => void } {
  const s = app.session;
  const big = h("div", { className: "big" }), more = h("dl", { className: "facts" }), log = h("ol", { className: "log" });
  const intro = h("p", {}, "Tap anywhere in the canyon to start a fire. Tap again to start another.");
  const planBox = h("input", { type: "checkbox", id: "use-plan", onchange: () => { app.usePlan = planBox.checked; app.runPlan(); } });
  const planRow = h("label", { className: "check" }, planBox, h("span", {}, "With my protection plan", h("small", {}, "Turn off to see the same fire without it")));
  const embers = h("input", { type: "checkbox", id: "embers", checked: true, onchange: () => s.change({ embers: embers.checked }) });
  const actions = h("div", { className: "row" },
    h("button", { id: "luck", onclick: () => { s.change({ seed: s.spec.seed + 1 }); app.notice("Same fire start, different gusts and embers"); } }, "Different luck"),
    h("button", { id: "clear", onclick: () => { s.clear(); app.setTool("fire"); } }, "Put it out"));
  const warning = h("p", { className: "warn", hidden: true });
  const el = h("section", {}, intro, big, more, warning, planRow, h("label", { className: "check" }, embers, h("span", {}, "Embers", h("small", {}, "They light new fires ahead and most homes that burn"))), actions, log);

  let shownEvents = -1, shownAt = -1;
  return {
    el,
    tick() {
      const st = s.stats, on = s.spec.starts.length > 0 && st !== null;
      intro.hidden = on;
      for (const x of [big, more, actions, log]) x.hidden = !on;
      planRow.hidden = app.planEmpty;
      planBox.checked = app.usePlan;
      if (!on || !st) return;
      const at = Math.floor(s.now / 60);
      if (at !== shownAt || s.catchingUp) {
        shownAt = at;
        fill(big,
          h("div", {}, h("b", {}, acres(st.burnedHa)), acreText(st.burnedHa).endsWith("acre") ? " acre burned" : " acres burned"),
          h("div", { className: st.homesLost ? "bad" : "" }, h("b", {}, String(st.homesLost)), ` of ${st.homes} homes lost`),
          h("div", { className: st.homesCutOff ? "cut" : "" }, h("b", {}, String(st.homesCutOff)), " with no road out"));
        const fact = (k: string, v: string) => [h("dt", {}, k), h("dd", {}, v)];
        fill(more, ...fact("Fastest spread", st.fastest > 0.05 ? mph(st.fastest) === "0 mph" ? "under 1 mph" : mph(st.fastest) : "barely moving"), ...fact("Tallest flames", feet(st.tallest)), ...fact("Burned in treetops", acreText(st.crownHa)), ...fact("Fires lit by embers", st.spotFires.toLocaleString()));
        warning.hidden = !st.leftMap;
        warning.textContent = "The fire has reached the edge of the map. The real one would be bigger.";
      }
      const events = s.events.filter((e) => e.t <= s.now);
      if (events.length !== shownEvents) {
        shownEvents = events.length;
        fill(log, ...events.slice(-40).reverse().map((e) =>
          h("li", { className: e.kind }, h("time", {}, clock(s.spec.start + e.t * 1000)),
            e.col === undefined || e.row === undefined ? h("span", {}, e.text)
              : h("button", { className: "link", onclick: () => { const { cell, size } = app.land.info; app.view.lookAt((e.col! + 0.5) * cell - size / 2, (e.row! + 0.5) * cell - size / 2, 500); } }, e.text))));
      }
    },
  };
}
