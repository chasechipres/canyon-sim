// A test page: the real map with a switch between today's trees and houses and the Blender ones, and what each costs.
// Open /models.html with `npm run dev`. It isn't linked from the app or built into the site.
import * as THREE from "three";
import { loadFirst } from "../map/load.ts";
import { View } from "../scene/view.ts";
import { fromSite } from "./assets.ts";
import { blenderHouses } from "./house.ts";
import { blenderTrees } from "./trees.ts";

/** Metres east and north of the map's corner and above the ground: where to stand, then what to look at. */
const PLACES: Record<string, number[]> = {
  "Douglas-fir": [3208, 3938, 3, 3212.3, 3950.3, 3.5],
  Aspen: [5384.5, 8900.4, 5, 5367.8, 8920.3, 6],
  Mixed: [1853.8, 6711.8, 6, 1876.3, 6724.8, 8],
  House: [10195, 7240, 10, 10220, 7273, 4],
  "From above": [5500, 9000, 160, 5740, 9420, 8],
};

async function main() {
  const say = document.getElementById("say")!, bar = document.getElementById("bar")!;
  const asked = new URLSearchParams(location.search).get("quality"), light = asked === "low" || (asked !== "high" && Math.min(innerWidth, innerHeight) < 700);
  const first = await loadFirst(), view = new View(document.getElementById("view")!, first, light), S = first.meta.size_m;
  await view.begin();
  view.setTime(new Date(Date.UTC(2026, 7, 20, 21)), 0); // 3 PM on 20 August, clear
  await view.sharpen((t) => (say.textContent = t));
  say.textContent = "Loading the models";
  const inner = view as unknown as { forest: Parameters<typeof blenderTrees>[0]; renderer: THREE.WebGLRenderer; sky: { sun: THREE.DirectionalLight } };
  const [trees, homes] = await Promise.all([blenderTrees(inner.forest, inner.renderer, light, fromSite), blenderHouses(view, first, light, fromSite)]);
  const finer = view.terrain.onSharper;
  view.terrain.onSharper = () => {
    finer();
    homes.again();
  };

  let blender = true, frames = 0, since = performance.now();
  const button = (text: string, press: () => void) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.onclick = press;
    bar.append(b);
    return b;
  };
  const both = [button("Today", () => use(false)), button("Blender", () => use(true))];
  const use = (yes: boolean) => {
    blender = yes;
    trees.show(yes);
    homes.show(yes);
    inner.sky.sun.shadow.needsUpdate = true;
    both.forEach((b, k) => b.setAttribute("aria-pressed", String((k === 1) === yes)));
    [frames, since] = [0, performance.now()];
  };
  const go = ([x, y, up, tx, ty, tup]: number[]) => {
    const at = (e: number, n: number, h: number) => new THREE.Vector3(e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + h, S / 2 - n);
    view.flyTo(at(x, y, up), at(tx, ty, tup), true);
  };
  for (const [name, spot] of Object.entries(PLACES)) button(name, () => go(spot));
  use(true);
  go(PLACES.Mixed);
  view.onFrame = () => {
    homes.update(view.camera.position);
    frames++;
    const t = performance.now() - since;
    if (t < 2000) return;
    const c = trees.count(), h = homes.count();
    say.textContent = `${blender ? "Blender" : "Today"}: ${((frames * 1000) / t).toFixed(frames < 20 ? 1 : 0)} frames a second. ${c.full + c.simple} trees up close, ${(c.triangles / 1000).toFixed(0)}k triangles${blender ? `; ${h.parts} house parts, ${(h.triangles / 1000).toFixed(0)}k` : ""}`;
    [frames, since] = [0, performance.now()];
  };
}
main().catch((e: Error) => (document.getElementById("say")!.textContent = `Couldn't start: ${e.message}`));
