// The bar along the bottom: play, speed, and the whole fire so far to drag through.
import { canyonTime, dayClock, h, lasted } from "./dom.ts";
import type { App } from "./state.ts";

const SPEEDS: [number, string][] = [[10, "10 s/s"], [60, "1 min/s"], [300, "5 min/s"], [900, "15 min/s"], [3600, "1 h/s"], [10800, "3 h/s"]];

export function timeline(app: App): { el: HTMLElement; tick: () => void } {
  const s = app.session, art = h("canvas", { "aria-hidden": "true" }), when = h("div", { className: "when" });
  const play = h("button", { id: "play", className: "primary", onclick: () => { s.playing = !s.playing; } });
  const speed = h("select", { id: "speed", ariaLabel: "Speed", onchange: () => { s.speed = Number(speed.value); } }, ...SPEEDS.map(([v, t]) => h("option", { value: String(v), selected: v === s.speed }, t)));
  const at = h("input", { type: "range", id: "time", min: "0", max: "3600", step: "60", value: "0", ariaLabel: "Time since the fire started", oninput: () => { s.playing = false; s.seek(Number(at.value)); } });
  const el = h("div", { className: "timeline", hidden: true }, play, when, h("div", { className: "track" }, art, at), speed);
  let drawn = "";
  return {
    el,
    tick() {
      el.hidden = !s.spec.starts.length;
      if (el.hidden) return;
      play.textContent = s.playing ? "Pause" : "Play"; // read out; what's drawn is a sign (style.css)
      play.toggleAttribute("data-on", s.playing);
      if (document.activeElement !== speed) speed.value = String(s.speed);
      const span = Math.max(3600, s.reached);
      at.max = String(span);
      at.value = String(s.now);
      at.setAttribute("aria-valuetext", `${lasted(s.now)} in`);
      when.replaceChildren(h("b", {}, dayClock(s.spec.start + s.now * 1000)), h("span", {}, s.catchingUp ? "Working it out again…" : `${lasted(s.now)} in`));
      const w = art.clientWidth, H = art.clientHeight, key = `${w}|${s.reached}|${Math.round((s.now / span) * w)}|${s.history.length}`;
      if (key === drawn || !w) return;
      drawn = key;
      const dpr = Math.min(2, devicePixelRatio), g = art.getContext("2d")!;
      art.width = w * dpr;
      art.height = H * dpr;
      g.scale(dpr, dpr);
      // Nights, so days can be counted: from 9 PM to 6 AM.
      g.fillStyle = "#7f9cd126";
      for (let day = s.spec.start - 86400e3; day < s.spec.start + span * 1000; day += 86400e3) {
        const from = (canyonTime(new Date(day).toISOString().slice(0, 10), 21) - s.spec.start) / 1000, x0 = Math.max(0, (from / span) * w);
        g.fillRect(x0, 0, Math.max(0, ((from + 9 * 3600) / span) * w - x0), H);
      }
      const hist = s.history.slice(0, Math.floor(span / 60) + 1), end = hist[hist.length - 1];
      const area = (get: (k: number) => number, top: number, color: string, filled: boolean) => {
        g.beginPath();
        g.moveTo(0, H);
        const step = Math.max(1, Math.floor(hist.length / w));
        for (let k = 0; k < hist.length; k += step) g.lineTo((hist[k].t / span) * w, H - 3 - (H - 8) * (get(k) / top));
        if (filled) {
          g.lineTo((end.t / span) * w, H);
          g.fillStyle = color;
          g.fill();
        } else {
          g.strokeStyle = color;
          g.lineWidth = 2;
          g.stroke();
        }
      };
      if (end) {
        area((k) => hist[k].burnedHa, Math.max(1, end.burnedHa), "#d9713f66", true);
        if (end.homesLost) area((k) => hist[k].homesLost, end.homesLost, "#f3e3c3", false);
      }
      const x = (s.now / span) * w;
      g.fillStyle = "#fff";
      g.fillRect(x - 1, 0, 2, H);
    },
  };
}
