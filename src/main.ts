import "./style.css";
import { h } from "./app/dom.ts";
import { explore } from "./app/explore.ts";
import { filmSwitch } from "./app/filmSwitch.ts";
import { shell } from "./app/shell.ts";
import type { Wildfire } from "./app/wildfire.ts";
import type { Exploring } from "./explore/open.ts";
import type { Meta } from "./map/decode.ts";
import { SPEED } from "./map/files.ts";
import { loadFirst } from "./map/load.ts";
import { View } from "./scene/view.ts";

/** Some browsers and embedded pages refuse storage. */
const recall = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch { /* it's only a preference */ }
};

/** Kept once they've used two fingers, so the hint about them isn't shown again. */
const HANDS = "canyon.hands";

async function main() {
  const loading = document.getElementById("loading")!, say = document.getElementById("loading-what")!;
  let first;
  try {
    first = await loadFirst();
  } catch (e) {
    say.textContent = `Couldn't load the map: ${(e as Error).message}. Check your connection and reload the page.`;
    return;
  }
  const asked = new URLSearchParams(location.search).get("quality");
  const light = asked === "low" || (asked !== "high" && (Math.min(innerWidth, innerHeight) < 700 || (navigator.hardwareConcurrency ?? 8) <= 2));
  let view: View;
  try {
    view = new View(document.getElementById("view")!, first, light);
  } catch {
    say.textContent = "This browser can't draw 3D graphics (WebGL). Try another browser, or turn on hardware acceleration.";
    return;
  }
  try {
    await view.begin();
  } catch (e) {
    say.textContent = `Couldn't load the ground: ${(e as Error).message}. Check your connection and reload the page.`;
    return;
  }

  // ---------------------------------------------------------------- the View menu
  // Trees, homes and ground made in Blender. On unless asked for otherwise here, in the address, or by a small phone.
  const LOOK = "canyon.detail", wants = new URLSearchParams(location.search).get("detail") ?? recall(LOOK);
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const rich = wants ? wants !== "simple" : !(nav.connection?.saveData || (light && (nav.deviceMemory ?? 8) <= 2));
  const detail = h("button", { id: "detail", "aria-pressed": "false", onclick: () => {
    keep(LOOK, view.detail ? "simple" : "fine");
    void view.setDetail(!view.detail);
  } }, "Detailed trees and homes");
  view.onDetail = (on) => detail.setAttribute("aria-pressed", String(on));
  const film = filmSwitch(view), calm = explore(view, first.meta), row = h("div", { className: "row" });
  let out: Exploring | null = null;
  const page = shell(first, view, [h("button", { id: "home", onclick: () => view.flyHome() }, "Whole canyon"), film.button, detail, about(first.meta)], [row], {
    tick: (dt) => out?.tick(dt), still: () => { calm.still(); out?.away(); }, back: calm.light });
  view.onFrame = page.tick;
  view.onTrouble = page.say;
  view.controls.onTwo = () => keep(HANDS, "yes");

  await calm.begin();
  loading.classList.add("done");
  performance.mark("canyon");
  if (!matchMedia("(pointer: coarse)").matches) page.say("Drag to move, scroll to zoom. Hold Shift and drag to turn and tilt.", 10);
  else if (!recall(HANDS)) page.say("Drag to move. Pinch to zoom, twist to turn, slide two fingers up or down to tilt.", 12);
  // For the scripts that take pictures and check the site.
  const fire = () => page.running() as Wildfire | null;
  Object.assign(window, { canyon: { view, first, page, get explore() { return out; }, get app() { return fire()?.app; }, get session() { return fire()?.session; }, get watch() { return fire()?.watching.watch; } } });
  const again = new URLSearchParams(location.search).get("replay");
  if (again) await ((await page.open("wildfire")) as Wildfire | null)?.replay(again);
  await view.sharpen();
  if (rich) await view.setDetail(true); // after everything else, so it never delays the first look
  await film.begin();
  await view.prepare().catch((e) => console.warn(`couldn't get ready ahead: ${e.message}`)); // then it's done on the way
  document.body.dataset.sharp = "yes";
  if (SPEED || new URLSearchParams(location.search).has("speed")) await (await import("./speed/page.ts")).begin();
  out = (await import("./explore/open.ts")).exploring(view, first.meta, page.say, row, calm.still);
}

function about(meta: Meta): HTMLElement {
  return h("details", { className: "about" }, h("summary", {}, "About"),
    h("p", {}, "Tollgate Canyon is a real place near Park City, Utah. Its land, trees and roofs are measured; walls, windows and plants up close are guesses. What you simulate here is for learning, not a forecast. In a real emergency, follow official orders."),
    h("p", { className: "small" }, `Map: ${Object.values(meta.sources).map((x) => x.name).join("; ")}.`));
}
void main();
