import "./style.css";
import { FILES, Gate } from "./app/arriving.ts";
import { h } from "./app/dom.ts";
import { explore } from "./app/explore.ts";
import { filmSwitch } from "./app/filmSwitch.ts";
import { gone, lately } from "./app/lost.ts";
import { Pins } from "./app/pins.ts";
import { shell, type Shell } from "./app/shell.ts";
import { Skies } from "./app/skies.ts";
import { exploring } from "./explore/open.ts";
import type { Meta } from "./map/decode.ts";
import { loadFirst } from "./map/load.ts";
import { rush } from "./scene/share.ts";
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
  const say = document.getElementById("loading-what")!;
  // Nothing can be moved or pressed until moving is smooth. What went wrong meanwhile is said then, or else how to move.
  let view: View, page: Shell, fetched = false, trouble = "";
  /** Everything is here: from now on it moves and is drawn as it will be. The sign stays until that's seen to be smooth. */
  const settle = () => {
    if (rush.on) calm.begin();
    rush.on = false;
  };
  const gate = new Gate(() => {
    const here = fetched && (!rush.on || view.settled);
    if (here) settle();
    return { here };
  }, (late) => {
    settle();
    view.held = false;
    if (trouble) page.say(trouble, 8);
    else if (view.soft) page.say("This browser isn't using a graphics card, so the canyon is simpler and moves slowly. Turning on hardware acceleration in its settings may help.", 20);
    else if (late) page.say("Some of the canyon is still loading, so it may not move smoothly yet.", 8);
    else if (!matchMedia("(pointer: coarse)").matches) page.say("Drag to move, scroll to zoom. Hold the right button and drag to look around.", 10);
    else if (!recall(HANDS)) page.say("Drag to move. Pinch to zoom, twist to turn, slide two fingers up or down to tilt.", 12);
  });
  rush.on = true;
  let first;
  try {
    first = await loadFirst();
  } catch (e) {
    say.textContent = `Couldn't load the map: ${(e as Error).message}. Check your connection and reload the page.`;
    return;
  }
  const asked = new URLSearchParams(location.search).get("quality");
  const light = asked === "low" || (asked !== "high" && (Math.min(innerWidth, innerHeight) < 700 || (navigator.hardwareConcurrency ?? 8) <= 2));
  try {
    view = new View(document.getElementById("view")!, first, light, !asked);
  } catch {
    say.textContent = lately() ? "The graphics stopped. Wait a minute, then reload the page." : "This browser can't draw 3D graphics (WebGL). Try another browser, or turn on hardware acceleration.";
    return;
  }
  view.canvas.addEventListener("webglcontextlost", () => gone());
  view.held = !gate.open;
  // Trees, homes and ground made in Blender. On unless asked for otherwise here, in the address, or by a small phone.
  const LOOK = "canyon.detail", wants = new URLSearchParams(location.search).get("detail") ?? recall(LOOK);
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const rich = wants ? wants !== "simple" : !(nav.connection?.saveData || view.soft || (light && (nav.deviceMemory ?? 8) <= 2));
  gate.all = (view.light ? FILES.light : FILES.full) - (rich ? 0 : FILES.models);
  if (view.soft) gate.patience = 0; // it never gets smooth
  if (rich) void view.fetchModels(); // everything has to come before anyone can move, so all of it at once
  try {
    await view.begin();
  } catch (e) {
    say.textContent = `Couldn't load the ground: ${(e as Error).message}. Check your connection and reload the page.`;
    return;
  }

  // ---------------------------------------------------------------- the View menu
  const detail = h("button", { id: "detail", "aria-pressed": "false", onclick: () => {
    keep(LOOK, view.detail ? "simple" : "fine");
    void view.setDetail(!view.detail);
  } }, "Detailed trees and homes");
  view.onDetail = (on) => detail.setAttribute("aria-pressed", String(on));
  const film = filmSwitch(view), calm = explore(view, first.meta), row = h("div", { className: "row" });
  const skies = new Skies(view, first.meta, (...what) => page.say(...what));
  page = shell(view, skies, [h("button", { id: "home", onclick: () => view.flyHome() }, "Whole canyon"), film.button, detail, about(first.meta)], [row]);
  const out = exploring(view, first.meta, page.say, row, calm.still);
  view.onFrame = (dt) => {
    gate.tick();
    page.tick();
    skies.tick(dt);
    out.tick(dt);
  };
  const pins = new Pins(view, first.meta);
  view.onStood = (dt) => pins.tick(dt);
  pins.onGo = (place) => out.at(place);
  view.onTrouble = (what) => gate.open ? page.say(what) : (trouble = what);
  view.terrain.onFailed = () => { if (!gate.open) trouble ||= "Some of the ground didn't load. Trying again."; };
  view.controls.onTwo = () => keep(HANDS, "yes");

  skies.begin();
  await calm.stand(true);
  gate.show();
  performance.mark("canyon");
  // For the scripts that take pictures and check the site.
  Object.assign(window, { canyon: { view, first, page, skies, explore: out } });
  void view.raiseTowers();
  await view.finish(rich, film.wanted); // after the first look, so it never delays it
  await view.prepare();
  fetched = true;
  document.body.dataset.sharp = "yes";
  await gate.opened;
  if (new URLSearchParams(location.search).has("speed")) await (await import("./speed/page.ts")).begin();
}

function about(meta: Meta): HTMLElement {
  return h("details", { className: "about" }, h("summary", {}, "About"),
    h("p", {}, "Tollgate Canyon is a real place near Park City, Utah. Its land, trees and roofs are measured; walls, windows and plants up close are guesses. The weather is a forecast model's, drawn to look right: check a real forecast before you go."),
    h("p", { className: "small" }, "Weather: Open-Meteo (CC BY 4.0), asked for the canyon and nowhere else."),
    h("p", { className: "small" }, `Map: ${Object.values(meta.sources).map((x) => x.name).join("; ")}.`));
}
void main();
