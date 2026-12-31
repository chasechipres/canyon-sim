// The browser took the graphics card away: a driver that restarted, too little memory, or a phone that did so to a page left in the
// background. Nothing can be drawn from then on. three.js could go on once it's given back, but not with what was drawn on the card
// itself, like the trees seen from afar. So the page opens again, but not over and over if that doesn't help.
import { h } from "./dom.ts";

const LAST = "canyon.lost";
/** Lost again within this long, ms, opening it once more won't help: an estimate. */
const SOON = 60_000;
/** Whether it was lost a moment ago. Null where there's no way to tell. */
export function lately(): boolean | null {
  try {
    return Date.now() - Number(sessionStorage.getItem(LAST)) < SOON;
  } catch {
    return null;
  }
}

/** @param more what else may help, after "Reload the page" */
export function gone(...more: (Node | string)[]) {
  const again = lately() !== false;
  try {
    sessionStorage.setItem(LAST, String(Date.now()));
  } catch { /* then it isn't opened again by itself */ }
  if (!again) return location.reload();
  const loading = document.getElementById("loading")!;
  loading.classList.remove("done", "over", "off");
  document.getElementById("ui")!.inert = true; // out of sight and out of reach (style.css)
  loading.replaceChildren(h("p", {}, "The graphics stopped"), h("p", {}, "Reload the page", ...more));
}
