// The wildfire's replay of a real past fire: the way in, and how the simulated fire compares with the real one so far.
import type { Meta } from "../map/decode.ts";
import type { PastFire } from "../map/pastFire.ts";
import { acreText, dayOf, fill, h, plural } from "./dom.ts";
import type { App } from "./state.ts";

/** Real fires on the map. `where` is a start, in metres from the region's corner. `early` is how many minutes before it was
 * reported it's lit here, to be as big by then as it was said to be; scripts/replay.ts works that out the same way. */
export const PAST_FIRES = [{ id: "parleys-canyon-2021", name: "2021 Parleys Canyon Fire", where: [-11606, -2043] as [number, number], early: 5 }];
export type PastPick = (typeof PAST_FIRES)[number];

/** The ones this map covers: the small demo's has none. */
export const replaysOn = (m: Meta): PastPick[] =>
  PAST_FIRES.filter(({ where: [x, y] }) => x > m.whole[0] && y > m.whole[1] && x < m.whole[2] && y < m.whole[3]);

/** Share of the real fire's heat given off by t seconds after it was reported, at the satellite's last look. */
export const shareAt = (p: Pick<PastFire, "growth">, t: number) => p.growth.reduce((a, g) => (g.t <= t ? g.share : a), 0);

/** The way in, for before anything burns, and the comparison, for while it does. */
export function replayBox(app: App): { pick: HTMLElement; box: HTMLElement; tick: () => void } {
  const s = app.session, offers = replaysOn(app.first.meta);
  const pick = h("div", { className: "replays", hidden: !offers.length }, h("p", { className: "small" }, "Or run a real one again:"), ...offers.map((f) => h("button", { className: "replay", id: `replay-${f.id}`, onclick: () => void app.openReplay(f) }, `The ${f.name}`)));
  const title = h("strong", {}), facts = h("dl", { className: "facts" });
  const line = h("input", { type: "checkbox", id: "real-edge", checked: true, onchange: () => { app.view.edgeShown = line.checked; } });
  const box = h("div", { className: "past", hidden: true }, title, facts,
    h("label", { className: "check" }, line, h("span", {}, h("i", { className: "edge", "aria-hidden": "true" }), "Where the real fire ended", h("small", {}, "From satellite pictures before and after"))),
    h("p", { className: "small", role: "note" }, "That day's weather and starts, on the plants from before the fire. The picture shows the ground as it is now."),
    h("div", { className: "row" }, h("button", { id: "replay-again", onclick: () => app.startReplay() }, "Start again"), h("button", { id: "replay-leave", onclick: () => void app.leaveReplay() }, "Leave the replay")));
  const mine = box.querySelector("[role=note]")!, SAYS = mine.textContent;
  let titled: object | null = null, shown = "";
  return {
    pick, box,
    tick() {
      const { past } = app;
      box.hidden = !past;
      if (!past) return;
      line.checked = app.view.edgeShown; // the line comes in a moment after the rest
      const { info } = app.land;
      const { real } = app.here!;
      if (titled !== past) {
        titled = past;
        title.textContent = `${past.name}, ${dayOf(past.start)}`;
      }
      const f = s.frame, key = `${Math.floor(s.now / 60)}|${f?.t}|${s.spec.starts.length}|${Object.keys(app.numbers).length}`;
      if (key === shown) return;
      shown = key;
      const changed = Object.keys(app.numbers).length;
      mine.textContent = changed ? `${SAYS} It uses the ${plural(changed, "number")} you changed under Fine-tune.` : SAYS;
      let size = 0, both = 0, sim = 0;
      for (const v of real) size += v;
      if (f && s.spec.starts.length) for (let k = 0; k < f.lit.length; k++) {
        if (f.lit[k] > s.now) continue;
        sim++;
        both += real[(f.box.r + ((k / f.box.w) | 0)) * info.n + f.box.c + (k % f.box.w)];
      }
      const ha = (cells: number) => (cells * info.cell ** 2) / 1e4, fact = (k: string, v: string) => [h("dt", {}, k), h("dd", {}, v)];
      fill(facts, ...fact("The real fire, in the end", acreText(ha(size))), ...fact("This one so far", sim ? acreText(ha(sim)) : "none yet"),
        ...(sim ? [...fact("Of the real burn, also burned here", `${Math.round((100 * both) / size)}%`), ...fact("Burned here but not really", sim > both ? acreText(ha(sim - both)) : "none")] : []),
        ...fact("Real fire's heat given off by now", `${Math.round(100 * shareAt(past, s.now + (s.spec.start - past.start) / 1000))}%`));
    },
  };
}
