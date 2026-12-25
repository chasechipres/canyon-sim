// Moving around with fingers, the way Google Earth does it: the ground stays under them. One finger moves; two pinch to zoom,
// twist to turn, or slide up and down together to tilt; a double tap zooms in, and holding its second tap and sliding zooms
// either way. A tap is passed on once it can't become a double tap. The mouse is mouse.ts's.
import type { Mover } from "./mover.ts";

/** Pixels a finger may wander and still be tapping. */
const SLOP = 8;
/** Milliseconds: the longest touch that's still a tap. */
const LONGEST = 600;

type Finger = { x: number; y: number; x0: number; y0: number; at: number };
type Mode = "none" | "tap" | "again" | "move" | "two" | "pinch" | "tilt" | "slide" | "rest" | "paint";

export class Touch {
  private readonly fingers = new Map<number, Finger>();
  private mode: Mode = "none";
  private readonly from = { apart: 1, angle: 0, y: 0, turning: false };
  private readonly mover!: Mover;

  constructor(mover: Mover) {
    Object.assign(this, { mover });
    const { canvas } = mover, own = (f: (e: PointerEvent) => void) => (e: PointerEvent) => e.pointerType === "touch" && f(e);
    canvas.addEventListener("pointerdown", own((e) => this.down(e)));
    canvas.addEventListener("pointermove", own((e) => {
      const f = this.fingers.get(e.pointerId);
      if (f) Object.assign(f, { x: e.clientX, y: e.clientY });
    }));
    canvas.addEventListener("pointerup", own((e) => this.lift(e, false)));
    canvas.addEventListener("pointercancel", own((e) => this.lift(e, true)));
    // Keep the page, and the sheet it may be shown in, from scrolling or zooming along.
    for (const t of ["touchstart", "touchmove"]) canvas.addEventListener(t, (e) => e.cancelable && e.preventDefault(), { passive: false });
  }

  /** Something else moves the camera now. */
  stop() {
    if (this.mode !== "paint") this.mode = "none";
  }

  private down(e: PointerEvent) {
    if (e.isPrimary) this.fingers.clear(); // no other finger is down, whatever we last heard
    if (this.fingers.size >= 2) return; // a third is a palm or a mistake
    (document.activeElement as HTMLElement | null)?.blur?.(); // the browser would, but for preventDefault
    this.mover.rest();
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: performance.now() });
    if (this.fingers.size === 2) {
      this.mover.forget();
      this.mode = "two";
      for (const f of this.fingers.values()) Object.assign(f, { x0: f.x, y0: f.y });
    } else if (this.mover.painting()) this.mode = "paint";
    else this.mode = this.mover.second(e.clientX, e.clientY) ? "again" : "tap";
  }

  private lift(e: PointerEvent, cancelled: boolean) {
    const f = this.fingers.get(e.pointerId), { mover } = this;
    if (!f) return;
    if (cancelled) {
      // The phone took the touch for something of its own.
      this.fingers.clear();
      this.stop();
      return mover.stop();
    }
    Object.assign(f, { x: e.clientX, y: e.clientY });
    this.step();
    this.fingers.delete(e.pointerId);
    const quick = performance.now() - f.at < LONGEST;
    if (this.mode === "tap" && quick) mover.tap(f.x, f.y);
    else if (this.mode === "again" && quick) mover.jump(f.x, f.y, 1);
    else if (this.mode === "move" || this.mode === "pinch" || this.mode === "slide") mover.fling();
    this.mode = "none";
    for (const left of this.fingers.values()) {
      this.mode = "rest";
      Object.assign(left, { x0: left.x, y0: left.y });
    }
  }

  /** Once a frame: follow the fingers to where they are now. */
  step() {
    const [a, b] = this.fingers.values(), { mover, from } = this, { clientHeight: high } = mover.canvas;
    if (!a) return;
    const moved = Math.hypot(a.x - a.x0, a.y - a.y0) > SLOP;
    if (this.mode === "tap" || this.mode === "rest") {
      if (!moved) return;
      this.mode = "move";
      mover.hold(a.x, a.y); // from here, so nothing jumps
    } else if (this.mode === "again" && moved) {
      this.mode = "slide";
      mover.hold(a.x0, a.y0);
      from.y = a.y;
    } else if (this.mode === "two" && b) this.which(a, b);
    if (this.mode === "move") mover.drag({ x: a.x, y: a.y });
    else if (this.mode === "slide") mover.drag({ zoom: (from.y - a.y) / (high / 6) });
    else if (this.mode === "tilt" && b) mover.swing(0, (((a.y + b.y) / 2 - from.y) * Math.PI) / (1.2 * high));
    else if (this.mode === "pinch" && b) {
      let twist = Math.atan2(b.y - a.y, b.x - a.x) - from.angle;
      twist -= 2 * Math.PI * Math.round((twist - mover.twist) / (2 * Math.PI)); // the short way round
      if (!from.turning) {
        // Fingers turn a little in any pinch. Past this they mean it.
        if (Math.abs(twist) < 0.14) twist = 0;
        else {
          from.turning = true;
          from.angle += twist;
          twist = 0;
        }
      }
      mover.drag({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, zoom: Math.log(from.apart / Math.max(30, Math.hypot(b.x - a.x, b.y - a.y))), twist });
    }
  }

  /** Two fingers have moved: together up or down is a tilt, anything else moves, zooms and turns. */
  private which(a: Finger, b: Finger) {
    const ax = a.x - a.x0, ay = a.y - a.y0, bx = b.x - b.x0, by = b.y - b.y0;
    const together = Math.hypot(ax + bx, ay + by) / 2, against = Math.hypot(bx - ax, by - ay) / 2;
    if (together < 12 && against < SLOP) return;
    const x = b.x - a.x, y = b.y - a.y, across = Math.abs((bx - ax) * y - (by - ay) * x), along = Math.abs((bx - ax) * x + (by - ay) * y);
    Object.assign(this.from, { apart: Math.max(30, Math.hypot(x, y)), angle: Math.atan2(y, x), y: (a.y + b.y) / 2, turning: against >= SLOP && across > 2 * along });
    this.mode = against < SLOP && ay * by > 0 && Math.abs(ay + by) > 1.2 * Math.abs(ax + bx) ? "tilt" : "pinch";
    if (this.mode === "tilt") this.mover.take();
    else this.mover.hold((a.x + b.x) / 2, (a.y + b.y) / 2);
    this.mover.onTwo();
  }
}
