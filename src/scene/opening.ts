// The view the site opens with. The drawing shown while it loads is of the same view (scripts/opening.ts), so make that again after changing this.
import type { Meta } from "../map/decode.ts";

/** Where the camera stands and what it looks at, on a wide screen and a tall one: east and north from the map's corner, and metres above the ground. By eye. */
export const OPENING = { wide: [1450, 150, 330, 2650, 1450, 0], tall: [1560, 60, 470, 2620, 1330, -90] };
/** How much the lens takes in, top to bottom, in degrees, on a screen of this width over height. Tall phone screens would otherwise see a thin
 * slice. In between, in between, so nothing jumps as a window is resized. */
export const lens = (aspect: number) => Math.min(55, Math.max(40, 55 - 25 * (aspect - 0.7)));
/** What one metre across, a metre from the eye, is in the drawing, dots. */
export const DOTS = 1500;
/** What the drawing was made from: the view, and which map. A test compares it with today's. */
export const stamp = ({ whole, elev, far }: Pick<Meta, "whole" | "elev" | "far">) => [OPENING.wide, OPENING.tall, DOTS, whole, elev.min_m, elev.max_m, far.whole].flat().join(" ");
