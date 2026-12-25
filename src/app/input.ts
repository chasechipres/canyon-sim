// A finger or a mouse on the canyon: what's a tap, and what's moving around (touch.ts and OrbitControls do that part). What a
// tap means is up to the simulation that's open.
import type { View } from "../scene/view.ts";
import type { Hands } from "./simulations.ts";

export function input(view: View, now: () => Hands | null): void {
  const c = view.canvas;
  let down: { x: number; y: number } | null = null;
  const tapAt = (x: number, y: number) => {
    const p = view.pick(x, y);
    if (p) now()?.tap(p, x, y);
  };
  c.addEventListener("pointerdown", (e) => {
    view.stopFlight();
    now()?.down?.();
    down = e.isPrimary && e.button === 0 && e.pointerType !== "touch" ? { x: e.clientX, y: e.clientY } : null;
  });
  c.addEventListener("pointerup", (e) => {
    const was = down;
    down = null;
    if (was && Math.hypot(e.clientX - was.x, e.clientY - was.y) <= 7) tapAt(e.clientX, e.clientY);
  });
  c.addEventListener("pointercancel", () => (down = null));
  view.touch.onTap = tapAt;
}
