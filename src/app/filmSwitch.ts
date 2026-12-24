// The switch for the film look (scene/film.ts). It starts on, except on phones, and remembers what was chosen.
import type { View } from "../scene/view.ts";
import { h } from "./dom.ts";

const KEY = "canyon.look";
/** `?look=film` or `?look=plain` in the address wins, then the last choice made here. */
export function filmSwitch(view: View): { button: HTMLElement; begin: () => Promise<void> } {
  let chosen = new URLSearchParams(location.search).get("look");
  try {
    chosen ??= localStorage.getItem(KEY);
  } catch { /* some pages refuse storage */ }
  const button = h("button", { id: "film", "aria-pressed": "false", onclick: () => {
    const on = !view.filmed;
    try {
      localStorage.setItem(KEY, on ? "film" : "plain");
    } catch { /* it's only a preference */ }
    void view.setFilm(on ? {} : null);
  } }, "Film look");
  view.onFilm = (on) => button.setAttribute("aria-pressed", String(on));
  return { button, begin: async () => {
    if (chosen ? chosen === "film" : !view.light) await view.setFilm({});
  } };
}
