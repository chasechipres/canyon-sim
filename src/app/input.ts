// A tap or a click on the canyon goes to the simulation that's open. Moving around is touch.ts's and mouse.ts's.
import type { View } from "../scene/view.ts";
import type { Hands } from "./simulations.ts";

export function input(view: View, now: () => Hands | null): void {
  view.canvas.addEventListener("pointerdown", () => {
    view.stopFlight();
    now()?.down?.();
  });
  view.controls.onTap = (x, y) => {
    const p = view.pick(x, y);
    if (p) now()?.tap(p, x, y);
  };
}
