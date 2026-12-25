// The demo: one fire that lights itself on a red flag evening, for sharing with a link. It's the same app and the same
// simulation. `npm run site` builds it on the whole map, for the live site, and `npm run demo` on a small part of it that
// scripts/demo_map.py makes.
import type { Meta } from "../map/decode.ts";
import type { View } from "../scene/view.ts";
import { compass } from "../sim/weather.ts";
import type { Weather } from "../sim/weather.ts";
import { acreText, h, mph, plural } from "./dom.ts";
import type { App, Conditions } from "./state.ts";

/** A red flag day under two hours before sunset, so the fire burns into dusk. Mountain Daylight Time. */
const weather: Weather = { windSpeed: 9, windGust: 16, windFromDeg: 225, tempC: 31, rh: 9, solar: 260, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 70 };
export const evening: Conditions = { label: "Red flag evening", start: Date.parse("2026-08-20T18:20-06:00"), weather, before: [] };

/** Where it starts, in metres east and north of the region's corner: open brush below the homes, not at one. */
export const START: [number, number] = [2105, 595];
/** Where the camera stands and what it looks at: east, north, metres above the ground. */
const VIEW = { wide: [1450, 150, 330, 2650, 1450, 0], tall: [1300, -300, 560, 2600, 1300, -150] };
/** It holds here, at sunset. Play carries on. */
const HOLD = 100 * 60;

export function demo(app: App, view: View): { button: HTMLElement; tally: HTMLElement; about: HTMLElement; begin: () => Promise<void>; tick: (dt: number) => void } {
  const s = app.session, tally = h("div", { className: "chip tally", role: "status" });
  let held = false, swing = 0, swinging = false;
  s.speed = 60; // slow enough to watch
  const light = async () => {
    const ready = async () => {
      while (!s.ready) await new Promise((ok) => setTimeout(ok, 60));
    };
    held = false;
    s.playing = false;
    await ready();
    if (app.past) {
      await app.leaveReplay();
      await ready();
      app.setConditions(evening);
      void stand(false);
    }
    if (s.spec.starts.length) s.clear();
    // Back from wherever else a fire was lit.
    if (!(await app.reach(...app.world(...START), true))) return;
    await ready();
    s.ignite(...app.cell(...app.world(...START)));
    app.changed();
  };
  const stand = async (now: boolean) => {
    const [e, n, up, te, tn, tup] = innerWidth < innerHeight ? VIEW.tall : VIEW.wide;
    await Promise.all([view.terrain.under(...app.world(e, n)), view.terrain.under(...app.world(te, tn))]);
    const at = (x: number, y: number, z: number) => {
      const [wx, wz] = app.world(x, y);
      return view.camera.position.clone().set(wx, view.terrain.heightAt(wx, wz) + z, wz);
    };
    view.flyTo(at(e, n, up), at(te, tn, tup), now);
  };
  const button = h("button", { id: "again", onclick: () => { if (!app.past) void stand(false); void light(); } }, "Start again");
  const still = () => {
    swinging = false;
    view.controls.autoRotate = false;
  };
  for (const e of ["pointerdown", "wheel"]) view.canvas.addEventListener(e, still, { passive: true });
  addEventListener("keydown", still);
  let shown = "";
  return {
    button, tally, about: about(app.first.meta),
    async begin() {
      await stand(true);
      swinging = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      await light();
      app.notice("Tap anywhere to start another fire");
    },
    tick(dt) {
      if (!held && !app.past && s.now >= HOLD) {
        held = true;
        s.playing = false;
      }
      if (swinging) {
        // A slow look from side to side, until someone takes over.
        swing += dt;
        view.controls.autoRotate = true;
        view.controls.autoRotateSpeed = 0.28 * Math.cos((swing * 2 * Math.PI) / 90);
      }
      const st = s.stats, text = s.spec.starts.length && st ? `${st.leftMap ? "At least " : ""}${acreText(st.burnedHa)} burned, ${plural(st.homesLost, "home")} lost` : "";
      if (text !== shown) tally.textContent = shown = text;
    },
  };
}

function about(meta: Meta): HTMLElement {
  return h("details", { className: "about" }, h("summary", {}, "About this demo"),
    h("p", {}, `A made-up fire on real ground: Tollgate Canyon, Utah, on a hot evening with wind ${mph(weather.windSpeed)} from the ${compass(weather.windFromDeg)}. The land, trees and roofs are measured; walls, windows and plants up close are guesses. It's for learning, not a forecast. In a real fire, follow official orders.`),
    h("p", { className: "small" }, `Map: ${Object.values(meta.sources).map((x) => x.name).join("; ")}.`));
}
