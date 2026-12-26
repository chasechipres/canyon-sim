// Where the first look at the canyon is from. The view sways slowly until someone takes over (scene/drift.ts).
import type { Meta } from "../map/decode.ts";
import type { View } from "../scene/view.ts";

/** Where the camera stands and what it looks at: east, north, metres above the ground. */
const VIEW = { wide: [1450, 150, 330, 2650, 1450, 0], tall: [1560, 60, 470, 2620, 1330, -90] };

export function explore(view: View, meta: Meta): { stand: (now: boolean) => Promise<void>; begin: () => Promise<void>; still: () => void } {
  const half = meta.size_m / 2, world = (e: number, n: number): [number, number] => [e - half, half - n];
  const stand = async (now: boolean) => {
    const [e, n, up, te, tn, tup] = innerWidth < innerHeight ? VIEW.tall : VIEW.wide;
    await Promise.all([view.terrain.under(...world(e, n)), view.terrain.under(...world(te, tn))]);
    const at = (x: number, y: number, z: number) => {
      const [wx, wz] = world(x, y);
      return view.camera.position.clone().set(wx, view.terrain.heightAt(wx, wz) + z, wz);
    };
    view.flyTo(at(e, n, up), at(te, tn, tup), now);
  };
  return {
    stand, still: () => view.drift.still(),
    async begin() {
      await stand(true);
      view.drift.begin();
    },
  };
}
