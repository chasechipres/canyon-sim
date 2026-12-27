// Moving around with a mouse, a trackpad or the keyboard, mostly by Google Earth's own list of controls:
//   drag                      moves: the ground stays under the pointer
//   scroll, or pinch          zooms toward the pointer
//   right drag                turns and tilts about the middle of the picture, and so do the middle button, and Shift and drag
//   Ctrl and drag             looks around from where you are
//   double click              comes closer, and with the right button goes back
//   arrows, or W A S D        move; with Shift they turn and tilt, and so do Q and E
//   Page Up, Page Down, + -   zoom
//   N, U, R                   north up, look straight down, and the whole canyon again
// Google's right drag zooms and its Shift drag tilts the other way up. Here it's as in most other 3D maps and in games: the view goes
// where the mouse goes, right to look right and up to look up, whichever way it's done.
import type { Mover } from "./mover.ts";

/** Pixels a mouse may slip and still be clicking. */
const SLOP = 5;
/** How far a scroll of one pixel zooms, as a logarithm. A pinch says its size the same way, but in smaller numbers. */
const SCROLL = 0.0016, PINCH = 0.01;
/** Seconds the keys take to get going and to stop, roughly. */
const EASE = 0.1;

type Mode = "none" | "click" | "again" | "move" | "turn" | "look";
const KEYS = ["arrowleft", "arrowright", "arrowup", "arrowdown", "a", "d", "w", "s", "q", "e", "pageup", "pagedown", "+", "=", "-", "_"];

export class Mouse {
  private mode: Mode = "none";
  private button = -1;
  private readonly at = { x: 0, y: 0, x0: 0, y0: 0 };
  private readonly keys = new Set<string>();
  private shift = false;
  /** How far each of the keys' ways has got going. */
  private readonly pace = [0, 0, 0, 0, 0];
  private pinched = 1;
  private readonly mover!: Mover;

  constructor(mover: Mover, page: EventTarget = window) {
    Object.assign(this, { mover });
    const { canvas, calm } = mover, own = (f: (e: PointerEvent) => void) => (e: PointerEvent) => e.pointerType !== "touch" && f(e);
    canvas.addEventListener("pointerdown", own((e) => this.down(e)));
    canvas.addEventListener("pointermove", own((e) => void Object.assign(this.at, { x: e.clientX, y: e.clientY })));
    canvas.addEventListener("pointerup", own((e) => e.button === this.button && this.lift(e)));
    canvas.addEventListener("pointercancel", own(() => this.stop()));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("mousedown", (e) => e.button === 1 && e.preventDefault()); // or it starts scrolling by itself
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (mover.busy || (this.mode !== "none" && this.mode !== "click")) return;
      // A trackpad's pinch comes as scrolling with Ctrl. With Shift, some computers scroll sideways.
      const by = (e.deltaY || (e.shiftKey ? e.deltaX : 0)) * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
      if (e.shiftKey && !e.ctrlKey) {
        mover.take();
        mover.swing(0, by * 0.0012);
      } else mover.scroll(e.clientX, e.clientY, Math.max(-0.4, Math.min(0.4, by * (e.ctrlKey ? PINCH : SCROLL))));
    }, { passive: false });
    // Safari on a Mac tells of a trackpad's pinch and twist in its own way. So do iPhones, but those are fingers.
    const pad = (f: (e: Event & { scale: number; rotation: number; clientX: number; clientY: number }) => void) => (e: Event) => {
      e.preventDefault();
      if (!navigator.maxTouchPoints && !mover.busy) f(e as Parameters<typeof f>[0]);
    };
    canvas.addEventListener("gesturestart", pad((e) => {
      this.pinched = 1;
      mover.hold(e.clientX, e.clientY);
    }), { passive: false });
    canvas.addEventListener("gesturechange", pad((e) => {
      this.pinched = e.scale || this.pinched;
      mover.drag({ zoom: -Math.log(this.pinched), twist: Math.abs(e.rotation) < 8 ? 0 : ((e.rotation - 8 * Math.sign(e.rotation)) * Math.PI) / 180 });
    }), { passive: false });
    canvas.addEventListener("gestureend", pad(() => {}), { passive: false });

    page.addEventListener("keydown", ((e: KeyboardEvent) => {
      this.shift = e.shiftKey;
      if (mover.busy || e.ctrlKey || e.metaKey || e.altKey || (e.target as Element | null)?.closest?.("input, select, textarea, button, summary, a, [contenteditable]")) return;
      const key = e.key.toLowerCase(), to = ({ n: "north", u: "down", r: "home" } as const)[key];
      if (to) mover.onFly(to);
      else if (KEYS.includes(key)) {
        e.preventDefault();
        this.keys.add(key);
        if (calm()) this.pace.fill(0);
      }
    }) as EventListener);
    page.addEventListener("keyup", ((e: KeyboardEvent) => {
      this.shift = e.shiftKey;
      this.keys.delete(e.key.toLowerCase());
      if ("+=-_".includes(e.key)) for (const k of "+=-_") this.keys.delete(k); // Shift may have gone up first
    }) as EventListener);
    page.addEventListener("blur", () => this.keys.clear());
  }

  /** Something else moves the camera now. */
  stop() {
    this.mode = "none";
    this.button = -1;
    this.pace.fill(0);
  }

  private down(e: PointerEvent) {
    const { mover } = this;
    if (mover.busy || this.mode !== "none") return;
    this.button = e.button;
    Object.assign(this.at, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    try {
      mover.canvas.setPointerCapture(e.pointerId); // so it can go on past the edge of the window
    } catch { /* a made-up one can't be */ }
    mover.rest();
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) this.mode = "turn";
    else if (e.button === 0 && (e.ctrlKey || e.metaKey)) this.mode = "look";
    else if (e.button === 0 || e.button === 2) this.mode = this.twice(e) ? "again" : "click";
    if (this.mode === "turn" || this.mode === "look") mover.take();
  }
  /** The second of two clicks with the same button. The left one's wait to be passed on; the right one does nothing alone. */
  private twice(e: PointerEvent): boolean {
    if (e.button === 0) return this.mover.second(e.clientX, e.clientY);
    const r = this.right, now = performance.now();
    this.right = { x: e.clientX, y: e.clientY, at: now };
    return now - r.at < 400 && Math.hypot(r.x - e.clientX, r.y - e.clientY) < 10;
  }
  private right = { x: 0, y: 0, at: -1e9 };

  private lift(e: PointerEvent) {
    const { mover, at } = this;
    Object.assign(at, { x: e.clientX, y: e.clientY });
    this.step(0);
    if (this.mode === "click" && this.button === 0) mover.tap(at.x, at.y);
    else if (this.mode === "again") {
      this.right.at = -1e9;
      mover.jump(at.x, at.y, this.button === 0 ? 1 : -1);
    } else if (this.mode === "move") mover.fling();
    this.mode = "none";
    this.button = -1;
  }

  /** Once a frame: follow the mouse to where it is now, and the keys. */
  step(dt: number) {
    const { mover, at } = this, { clientHeight: high } = mover.canvas;
    if ((this.mode === "click" || this.mode === "again") && Math.hypot(at.x - at.x0, at.y - at.y0) > SLOP) {
      // From here, so nothing jumps.
      this.mode = this.button === 2 ? "turn" : "move";
      if (this.mode === "move") mover.hold(at.x, at.y);
      else {
        mover.take();
        Object.assign(at, { x0: at.x, y0: at.y });
      }
    }
    if (this.mode === "move") mover.drag({ x: at.x, y: at.y });
    else if (this.mode === "turn") mover.swing(((at.x - at.x0) * 3.2) / high, ((at.y - at.y0) * 2.2) / high);
    else if (this.mode === "look") mover.swing(((at.x - at.x0) * 1.2) / high, ((at.y - at.y0) * 1.2) / high, true);
    if (!dt) return;
    const on = (...k: string[]) => (k.some((q) => this.keys.has(q)) ? 1 : 0), { shift, pace } = this;
    if (mover.busy) this.keys.clear();
    const x = on("arrowright", "d") - on("arrowleft", "a"), y = on("arrowup", "w") - on("arrowdown", "s"), out = on("pagedown", "-", "_") - on("pageup", "+", "="), round = on("e") - on("q");
    [shift ? 0 : x, shift ? 0 : y, (shift ? x : 0) || round, shift ? -y : 0, out].forEach((to, k) => {
      pace[k] += (to - pace[k]) * (mover.calm() ? 1 : 1 - Math.exp(-dt / EASE));
      if (!to && Math.abs(pace[k]) < 0.02) pace[k] = 0;
    });
    if (pace.some(Boolean) && !mover.busy) mover.drive(...(pace as [number, number, number, number, number]), dt);
  }
}
