// The Settings tab: every number behind the fire, where each comes from, and a slider to change it.
import { SETTINGS, stepOf, type Setting, type SettingName } from "../sim/settings.ts";
import { fill, h, plural } from "./dom.ts";
import type { App } from "./state.ts";

const BASIS: Record<Setting["basis"], string> = { published: "Published.", fitted: "Set on real fires.", estimate: "This project's estimate." };

/** How a value reads: "0.8x", "60%", "6 h". Zero moisture means the weather decides. */
export function shown(name: SettingName, v: number): string {
  const { unit } = SETTINGS[name], n = String(+v.toFixed(2));
  if ((name === "herbMoisture" || name === "shrubMoisture") && v === 0) return "Set by the season";
  return unit === "x" || unit === "%" ? n + unit : unit ? `${n} ${unit}` : n;
}

export function settingsPanel(app: App): { el: HTMLElement; tick: () => void } {
  const names = Object.keys(SETTINGS) as SettingName[];
  const count = h("p", { className: "small", role: "status" });
  const reset = h("button", { id: "reset-settings", onclick: () => app.setNumbers({}) }, "Back to normal");
  const groups = [...new Set(names.map((k) => SETTINGS[k].group))].map((group, g) => {
    const mine = names.filter((k) => SETTINGS[k].group === group), title = h("summary", {});
    const rows = mine.map((name) => {
      const s: Setting = SETTINGS[name], out = h("output", {});
      const input = h("input", { type: "range", id: `set-${name}`, min: String(s.min), max: String(s.max), step: String(stepOf(s)), ariaLabel: s.label });
      const undo = h("button", { className: "link", onclick: () => change(name, s.value) }, `Normal is ${shown(name, s.value)}`);
      input.oninput = () => (out.textContent = shown(name, Number(input.value)));
      input.onchange = () => change(name, Number(input.value));
      return {
        name, row: h("div", { className: "setting" }, h("label", { className: "slide" }, h("span", {}, s.label.replace(/ \(0: .*\)/, "")), out, input), h("small", {}, `${BASIS[s.basis]} ${s.from}. `, undo)),
        sync: () => {
          const v = app.numbers[name] ?? s.value;
          if (document.activeElement !== input) input.value = String(v);
          out.textContent = shown(name, v);
          out.classList.toggle("changed", v !== s.value);
          undo.hidden = v === s.value;
        },
      };
    });
    return {
      el: h("details", { open: g === 0 }, title, ...rows.map((r) => r.row)),
      sync: () => {
        const changed = mine.filter((k) => app.numbers[k] !== undefined).length;
        title.textContent = changed ? `${group} (${changed} changed)` : group;
        rows.forEach((r) => r.sync());
      },
    };
  });
  const change = (name: SettingName, v: number) => {
    const next = { ...app.numbers };
    if (v === SETTINGS[name].value) delete next[name];
    else next[name] = v;
    app.setNumbers(next);
  };
  const sync = () => {
    const n = Object.keys(app.numbers).length;
    fill(count, n ? `${plural(n, "number")} changed. ` : `All ${names.length} at their normal values.`);
    reset.hidden = !n;
    groups.forEach((g) => g.sync());
  };
  app.on(sync);
  sync();
  return {
    el: h("section", {}, h("p", {}, "The numbers behind the fire. Change one and the same fire runs again with the same luck."), h("div", { className: "row" }, count, reset), ...groups.map((g) => g.el)),
    tick() {},
  };
}
