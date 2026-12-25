// A wildfire while it burns: how much has gone, in a few words over the canyon, and who's sent to fight it.
import { RESPONSES } from "../sim/response.ts";
import { acres, acreText, fill, h, plural } from "./dom.ts";
import type { App, Crews } from "./state.ts";

export function tally(app: App): { el: HTMLElement; tick: () => void } {
  const { session: s } = app, el = h("div", {});
  let said = "";
  return {
    el,
    tick() {
      const { past, here } = app, st = s.stats, ha = st?.burnedHa ?? 0, lost = st?.homesLost ?? 0, key = `${acres(ha)}|${lost}|${st?.leftMap}|${past?.name}`;
      if (key === said) return;
      said = key;
      const real = here ? here.real.reduce((a, v) => a + v, 0) * app.land.info.cell ** 2 / 1e4 : 0;
      fill(el, past && h("p", {}, past.name, " again"), h("p", { className: "big" }, h("b", {}, acres(ha)), acreText(ha).endsWith("acre") ? " acre" : " acres"),
        h("p", { className: lost ? "lost" : "" }, lost ? `${plural(lost, "home")} lost` : "No homes lost"),
        past && h("p", { className: "real" }, `Blue line: the real one, ${acreText(real)}`),
        st?.leftMap && h("p", {}, "It has reached the edge of the map, and stops there"));
    },
  };
}

/** Who comes to fight it. `watch` is the way in to seeing them at work (crews/open.ts). */
export function crewsMenu(app: App, watch: HTMLElement): HTMLElement {
  const some = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 || one === "aircraft" ? "" : "s"}`] : []);
  const choice = (id: Crews, label: string, small: string) => {
    const box = h("input", { type: "radio", name: "crews", id: `crews-${id}`, value: id, onchange: () => app.setCrews(id) });
    return { id, box, row: h("label", { className: "choice" }, box, h("span", {}, label, h("small", {}, small))) };
  };
  const NAMES: Record<string, string> = { none: "Nobody", typical: "A usual response", big: "A big response" };
  const all = [
    choice("record", "The ones that came", "What the fire's own reports counted"),
    ...RESPONSES.map(({ id, label, sends: n }) => choice(id, NAMES[id] ?? label, [...some(n.engines, "engine"), ...some(n.handCrews, "hand crew"), ...some(n.dozers, "bulldozer"), ...some(n.aircraft, "aircraft")].join(", ") || "It burns until it runs out")),
  ];
  const sync = () => {
    for (const c of all) c.box.checked = c.id === app.crews;
    all[0].row.hidden = !app.past;
  };
  app.on(sync);
  sync();
  return h("div", {}, h("div", { className: "choose", role: "radiogroup", ariaLabel: "Firefighters" }, ...all.map((c) => c.row)), watch);
}
