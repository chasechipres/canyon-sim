// Where the first look at the canyon is from. The view sways slowly until someone takes over (scene/drift.ts).
import type { Meta } from "../map/decode.ts";
import { OPENING } from "../scene/opening.ts";
import type { View } from "../scene/view.ts";

export function explore(view: View, meta: Meta): { stand: (now: boolean) => Promise<void>; begin: () => void; still: () => void } {
  const half = meta.size_m / 2, world = (e: number, n: number): [number, number] => [e - half, half - n];
  const stand = async (now: boolean) => {
    const [e, n, up, te, tn, tup] = innerWidth < innerHeight ? OPENING.tall : OPENING.wide;
    await Promise.all([view.terrain.under(...world(e, n)), view.terrain.under(...world(te, tn))]);
    const at = (x: number, y: number, z: number) => {
      const [wx, wz] = world(x, y);
      return view.camera.position.clone().set(wx, view.terrain.heightAt(wx, wz) + z, wz);
    };
    view.flyTo(at(e, n, up), at(te, tn, tup), now);
  };
  return { stand, begin: () => view.drift.begin(), still: () => view.drift.still() };
}
