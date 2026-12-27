// The page around the canyon. It has next to nothing on it: the canyon's name and its weather, a few things to do, and a button for
// how it looks.
import type { View } from "../scene/view.ts";
import { h } from "./dom.ts";

export interface Shell {
  /** A line of words over the canyon for a while. */
  say(text: string, seconds?: number): void;
  tick(): void;
  /** Someone has moved the canyon. */
  readonly moved: boolean;
}

/** @param weather what it's like, as a button under the name, and what that opens
 *  @param views what the View menu holds
 *  @param beside quiet things to do, small buttons at the bottom */
export function shell(view: View, weather: { button: HTMLElement; panel: HTMLElement }, views: HTMLElement[], beside: HTMLElement[]): Shell {
  const menu = h("div", { className: "menu", id: "menu" }, ...views);
  const eye = h("button", { id: "view-menu", className: "round", "aria-expanded": "false", "aria-controls": "menu", ariaLabel: "View", title: "View" });
  const title = h("header", { className: "title" }, h("h1", {}, "Tollgate Canyon"), weather.button, weather.panel);
  const corner = h("div", { className: "corner" }, eye, menu), start = h("div", { className: "start" }, h("div", { className: "beside" }, ...beside)), hint = h("div", { className: "hint", role: "status", hidden: true });
  document.getElementById("ui")!.append(title, corner, start, hint);

  // One open at a time.
  const pairs = [[eye, menu], [weather.button, weather.panel]] as const;
  const show = (panel: HTMLElement | null) => pairs.forEach(([b, p]) => {
    p.hidden = p !== panel;
    b.setAttribute("aria-expanded", String(!p.hidden));
  });
  for (const [b, p] of pairs) b.addEventListener("click", () => show(p.hidden ? p : null));
  start.addEventListener("click", () => show(null));
  show(null);

  let until = 0, moved = false;
  const say = (text: string, seconds = 5) => {
    hint.textContent = text;
    hint.hidden = !text;
    until = performance.now() + seconds * 1000;
  };
  view.canvas.addEventListener("pointerdown", () => {
    moved = true;
    view.stopFlight();
    show(null);
    say(""); // they've found out how to move
  });
  addEventListener("keydown", (e: KeyboardEvent) => {
    const open = pairs.find(([, p]) => !p.hidden);
    if (e.key !== "Escape" || !open) return;
    show(null);
    open[0].focus();
  });
  return { say, get moved() { return moved; }, tick: () => { if (!hint.hidden && performance.now() > until) say(""); } };
}
