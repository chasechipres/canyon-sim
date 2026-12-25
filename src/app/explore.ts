// The canyon with nothing happening to it: where the first look is from, the light, and a slow sway until someone takes over.
import type { Meta } from "../map/decode.ts";
import { clearSky, sunPosition } from "../sim/weather.ts";
import type { Weather } from "../sim/weather.ts";
import { EVENING } from "../weather/presets.ts";
import type { View } from "../scene/view.ts";

/** A spot to start something for people who'd rather not pick one, in metres east and north of the region's corner: open
 * brush below the homes, not at one. The first look is at the hillside above it. */
export const START: [number, number] = [2105, 595];
/** Where the camera stands and what it looks at: east, north, metres above the ground. */
const VIEW = { wide: [1450, 150, 330, 2650, 1450, 0], tall: [1300, -300, 560, 2600, 1300, -150] };

export function explore(view: View, meta: Meta): { stand: (now: boolean) => Promise<void>; begin: () => Promise<void>; tick: (dt: number) => void; light: () => void; still: () => void } {
  let swing = 0, swinging = false;
  const half = meta.size_m / 2, world = (e: number, n: number): [number, number] => [e - half, half - n];
  const still = () => {
    swinging = false;
    view.controls.autoRotate = false;
  };
  for (const e of ["pointerdown", "wheel"]) view.canvas.addEventListener(e, still, { passive: true });
  addEventListener("keydown", still);
  const stand = async (now: boolean) => {
    const [e, n, up, te, tn, tup] = innerWidth < innerHeight ? VIEW.tall : VIEW.wide;
    await Promise.all([view.terrain.under(...world(e, n)), view.terrain.under(...world(te, tn))]);
    const at = (x: number, y: number, z: number) => {
      const [wx, wz] = world(x, y);
      return view.camera.position.clone().set(wx, view.terrain.heightAt(wx, wz) + z, wz);
    };
    view.flyTo(at(e, n, up), at(te, tn, tup), now);
  };
  const light = () => {
    const at = Date.parse(EVENING.date);
    view.setTime(new Date(at), cloudOf(meta, EVENING.weather, at));
    view.setWeather(EVENING.weather);
  };
  return {
    stand, light, still,
    async begin() {
      light();
      await stand(true);
      swinging = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    },
    tick(dt) {
      if (!swinging) return;
      swing += dt;
      view.controls.autoRotate = true;
      view.controls.autoRotateSpeed = 0.28 * Math.cos((swing * 2 * Math.PI) / 90);
    },
  };
}

/** How cloudy it looks, from how much of a clear day's sunshine gets through. */
export function cloudOf(meta: Meta, w: Weather, at: number): number {
  const { elevation } = sunPosition(new Date(at), meta.center.lat, meta.center.lon);
  const clear = clearSky(elevation);
  return clear < 60 ? Math.min(1, w.rain * 2) : Math.max(0, Math.min(1, 1.15 - w.solar / clear));
}
