// A finger or a mouse on the canyon: what's a tap, what's a stroke of the brush, and what's moving around (touch.ts and
// mouse.ts do that part). What a tap or a stroke means is up to the simulation that's open.
import type { View } from "../scene/view.ts";
import type { Hands } from "./simulations.ts";

export function input(view: View, now: () => Hands | null): void {
  const c = view.canvas;
  let down: { painting: boolean } | null = null, fingers = 0;
  const painting = () => !!now()?.painting?.();
  const tapAt = (x: number, y: number) => {
    const p = view.pick(x, y);
    if (p) now()?.tap(p, x, y);
  };
  c.addEventListener("pointerdown", (e) => {
    fingers = e.isPrimary ? 1 : fingers + 1;
    view.stopFlight();
    now()?.down?.();
    if (down?.painting && fingers > 1) now()?.lift?.(true);
    down = fingers === 1 && e.button === 0 ? { painting: painting() } : null;
    if (!down?.painting) return;
    const p = view.pick(e.clientX, e.clientY);
    if (!p || !now()!.stroke?.(p)) down = null;
    else now()!.brush?.(p, true);
  });
  c.addEventListener("pointermove", (e) => {
    if (painting()) now()!.brush?.(view.pick(e.clientX, e.clientY), !!down?.painting);
  });
  const lift = () => {
    fingers = Math.max(0, fingers - 1);
    const was = down;
    down = null;
    if (was?.painting) now()?.lift?.(false);
  };
  c.addEventListener("pointerup", lift);
  c.addEventListener("pointercancel", lift);
  view.controls.painting = painting;
  view.controls.onTap = tapAt;
}
