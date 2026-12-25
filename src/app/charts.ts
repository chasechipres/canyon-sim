// The small charts over the timeline. Each has one thing to show, the moment on screen as a line, and that moment's number
// beside its name. Drag along one to move the clock, or point at it to read another moment.
import { h } from "./dom.ts";

export interface ChartData {
  /** Along the bottom, rising. */
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  /** The whole width, and the bottom and top of the scale. */
  from: number;
  to: number;
  low: number;
  high: number;
  /** Where the moment on screen is along the bottom. */
  now: number;
  /** Changes when the data does. */
  key: string;
  /** What to write under the left and right ends, and at the top of the scale. */
  ends: [string, string];
  top: string;
}

export interface Chart {
  el: HTMLElement;
  draw(d: ChartData | null): void;
}

/** The value at x: between two points, a straight line. */
export function valueAt(d: Pick<ChartData, "x" | "y">, x: number): number {
  let a = 0, b = d.x.length - 1;
  if (b < 0) return 0;
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (d.x[m] <= x) a = m;
    else b = m;
  }
  const w = d.x[b] - d.x[a], f = w > 0 ? Math.min(1, Math.max(0, (x - d.x[a]) / w)) : 0;
  return d.y[a] + (d.y[b] - d.y[a]) * f;
}

/**
 * @param say a value in words, and the place along the bottom when it's not the moment on screen
 * @param pick someone chose a place along the bottom
 */
export function chart(name: string, colour: string, filled: boolean, say: (y: number, x: number, peeking: boolean) => string, pick: (x: number) => void): Chart {
  const art = h("canvas", {}), value = h("b", {}), top = h("span", { className: "top-of" }), left = h("span", {}), right = h("span", {});
  const plot = h("div", { className: "plot" }, art, top);
  const el = h("figure", { className: "chart", role: "group", ariaLabel: name }, h("figcaption", {}, h("span", {}, name), value), plot, h("div", { className: "ends" }, left, right));
  let data: ChartData | null = null, peek: number | null = null, was = "", dragging = false;
  const xAt = (e: PointerEvent) => {
    const b = art.getBoundingClientRect();
    return data!.from + Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)) * (data!.to - data!.from);
  };
  plot.addEventListener("pointerdown", (e) => {
    if (!data) return;
    dragging = true;
    plot.setPointerCapture(e.pointerId);
    pick(xAt(e));
  });
  plot.addEventListener("pointermove", (e) => {
    if (!data) return;
    if (dragging) pick(xAt(e));
    else if (e.pointerType !== "touch") peek = xAt(e);
  });
  for (const over of ["pointerup", "pointercancel", "pointerleave"] as const) plot.addEventListener(over, () => {
    dragging = false;
    peek = null;
  });
  return {
    el,
    draw(d) {
      data = d;
      el.hidden = !d;
      const W = art.clientWidth, H = art.clientHeight;
      if (!d || !W) return;
      const at = peek ?? d.now, key = `${d.key}|${W}|${H}|${((at - d.from) / (d.to - d.from)).toFixed(3)}|${peek !== null}`;
      if (key === was) return;
      was = key;
      value.textContent = say(valueAt(d, at), at, peek !== null);
      top.textContent = d.top;
      [left.textContent, right.textContent] = d.ends;
      const dpr = Math.min(2, devicePixelRatio), g = art.getContext("2d")!, n = d.x.length;
      art.width = W * dpr;
      art.height = H * dpr;
      g.scale(dpr, dpr);
      const X = (v: number) => ((v - d.from) / (d.to - d.from)) * W, Y = (v: number) => H - 1 - ((v - d.low) / (d.high - d.low || 1)) * (H - 5);
      g.strokeStyle = "#ffffff1c";
      g.lineWidth = 1;
      for (const y of [Y(d.high), H - 0.5]) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(W, y);
        g.stroke();
      }
      if (!n) return;
      // One point a pixel, and what's still to come fainter than what has been.
      const step = Math.max(1, Math.floor(n / W / 1.5)), line = () => {
        g.beginPath();
        for (let k = 0; k < n; k += step) g.lineTo(X(d.x[k]), Y(d.y[k]));
        g.lineTo(X(d.x[n - 1]), Y(d.y[n - 1]));
      };
      for (const [a, b, strong] of [[0, X(d.now), 1], [X(d.now), W, 0.35]] as const) {
        g.save();
        g.beginPath();
        g.rect(a, 0, b - a, H);
        g.clip();
        g.globalAlpha = strong;
        line();
        g.strokeStyle = colour;
        g.lineWidth = 2;
        g.lineJoin = "round";
        g.stroke();
        if (filled) {
          g.lineTo(X(d.x[n - 1]), H);
          g.lineTo(X(d.x[0]), H);
          g.globalAlpha = strong * 0.22;
          g.fillStyle = colour;
          g.fill();
        }
        g.restore();
      }
      g.fillStyle = peek === null ? "#fff" : "#ffffff88";
      g.fillRect(X(at) - 0.75, 0, 1.5, H);
      g.beginPath();
      g.arc(X(at), Y(valueAt(d, at)), 4, 0, 7);
      g.fillStyle = colour;
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = "#1d1a17";
      g.stroke();
    },
  };
}
