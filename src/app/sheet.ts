// The panel on a phone: a sheet along the bottom that goes up and down with a finger, or with a tap or a key on its
// handle. It stops at three heights: folded, half and tall. On wider screens it's a plain panel and none of this applies.
import { h } from "./dom.ts";

/** Pixels a finger may wobble in a tap, and how fast it goes in a flick, px per ms. */
const SLOP = 6, FLICK = 0.3;
/** How long the sheet takes to settle, ms. The same as in style.css. */
const SETTLE = 220;

/** Where a sheet let go at height `at`, growing by `speed` px per ms, comes to rest. A flick always gets somewhere. */
export function restAt(stops: number[], from: number, at: number, speed: number): number {
  const near = (y: number) => stops.reduce((a, s) => (Math.abs(s - y) < Math.abs(a - y) ? s : a));
  const to = near(at + speed * 150);
  if (Math.abs(speed) < FLICK || (to - from) * speed > 0) return to;
  const on = stops.filter((s) => (s - from) * speed > 0);
  return on.length ? on.reduce((a, s) => (Math.abs(s - from) < Math.abs(a - from) ? s : a)) : from;
}

export function sheet(side: HTMLElement, body: HTMLElement, isOpen: () => boolean, open: (on: boolean) => void): { sync: () => void; rise: () => void } {
  const phone = matchMedia("(max-width: 720px)"), grip = h("button", { className: "grip", onclick: () => open(!isOpen()) });
  side.prepend(grip);

  let drag: { x: number; y: number; head: boolean; on: boolean; from: number; stops: number[]; last: number; at: number; speed: number } | null = null;
  let held = new AbortController(), settling = 0, finish = () => {};
  const land = () => {
    clearTimeout(settling);
    finish();
    finish = () => {};
  };
  /** The heights it can stop at, with what's in it now. */
  const measure = () => {
    const was = side.className, scrolled = body.scrollTop;
    side.classList.remove("folded", "tall", "pulled");
    const half = side.offsetHeight;
    side.classList.add("folded");
    const folded = side.offsetHeight;
    side.classList.remove("folded");
    side.classList.add("tall");
    const most = side.offsetHeight;
    side.className = was;
    body.scrollTop = scrolled;
    return [folded, half, ...(most > half + 8 ? [most] : [])];
  };
  const settle = (to: number) => {
    const { stops } = drag!;
    drag = null;
    side.classList.add("settling");
    side.style.height = `${to}px`;
    finish = () => {
      side.classList.remove("pulled", "settling");
      side.classList.toggle("tall", to > stops[1]);
      side.style.height = "";
      open(to > stops[0]);
    };
    settling = window.setTimeout(land, SETTLE);
  };

  side.addEventListener("touchstart", (e) => {
    const t = e.touches[0], on = e.target as HTMLElement;
    if (drag?.on) return settle(drag.from); // a second finger: put it back
    drag = null;
    // The strip along the bottom is where iPhones take swipes for themselves.
    if (!phone.matches || e.touches.length > 1 || on === side) return;
    land();
    const head = !body.contains(on);
    // Pulled down from inside, it folds only when there's nothing left to scroll back to. Sliders keep their finger.
    if (!head && (body.scrollTop > 0 || on.closest('input[type="range"]'))) return;
    drag = { x: t.clientX, y: t.clientY, head, on: false, from: 0, stops: [], last: t.clientY, at: e.timeStamp, speed: 0 };
    // New results can replace what's under the finger. What it does from then on is told to the old piece only.
    held.abort();
    held = new AbortController();
    const { signal } = held, orphan = (f: (e: TouchEvent) => void) => (e: TouchEvent) => on.isConnected || f(e);
    on.addEventListener("touchmove", orphan(move), { passive: false, signal });
    on.addEventListener("touchend", orphan(end), { signal });
    on.addEventListener("touchcancel", orphan(cancel), { signal });
  }, { passive: true });
  const move = (e: TouchEvent) => {
    if (!drag) return;
    const t = e.touches[0], down = t.clientY - drag.y;
    if (!drag.on) {
      if (Math.hypot(t.clientX - drag.x, down) < SLOP) return;
      if (Math.abs(t.clientX - drag.x) > Math.abs(down) || (!drag.head && down < 0) || !e.cancelable) return void (drag = null); // a scroll, or sideways
      drag.from = side.offsetHeight;
      drag.stops = measure();
      side.classList.add("pulled");
      drag.on = true;
    }
    e.preventDefault(); // or the list scrolls, or the page is pulled down
    const ms = e.timeStamp - drag.at;
    if (ms > 0) drag.speed += Math.min(1, ms / 40) * ((drag.last - t.clientY) / ms - drag.speed);
    drag.last = t.clientY;
    drag.at = e.timeStamp;
    const { stops } = drag;
    side.style.height = `${Math.max(stops[0], Math.min(stops[stops.length - 1], drag.from - down))}px`;
  };
  const end = (e: TouchEvent) => {
    if (drag?.on) settle(restAt(drag.stops, drag.from, side.offsetHeight, e.timeStamp - drag.at > 80 ? 0 : drag.speed));
    drag = null;
  };
  const cancel = () => {
    if (drag?.on) settle(drag.from); // the phone took the finger for something of its own
    drag = null;
  };
  side.addEventListener("touchmove", move, { passive: false });
  side.addEventListener("touchend", end);
  side.addEventListener("touchcancel", cancel);
  side.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !phone.matches || !isOpen()) return;
    open(false);
    grip.focus();
  });

  // These send them to look at or tap the canyon, which a tall sheet would hide.
  side.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest(".log .link, .helped .link, .tags .link, .tools button")) side.classList.remove("tall");
  });

  return {
    /** Open as far as it goes, for something worth reading. */
    rise: () => side.classList.add("tall"),
    sync() {
      const on = isOpen();
      if (!on && !side.classList.contains("pulled")) side.classList.remove("tall");
      grip.setAttribute("aria-expanded", String(on));
      grip.setAttribute("aria-label", on ? "Close the panel" : "Open the panel");
    },
  };
}
