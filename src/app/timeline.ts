// The bar along the bottom (the top, on a phone): play, speed and the whole fire so far to drag through. A drawer over it has
// charts, and the way in to the key moments, marked on the bar and listed, and to the fire's path on the map.
import type { Moment } from "../sim/story.ts";
import { moments, roundUp, speeds } from "../sim/story.ts";
import { chart, type ChartData } from "./charts.ts";
import { acres, clock, feet, fill, h, lasted } from "./dom.ts";
import type { Explain } from "./explain.ts";
import type { App } from "./state.ts";
import type { Trace } from "./trace.ts";

const SPEEDS: [number, string][] = [[10, "10 s/s"], [60, "1 min/s"], [300, "5 min/s"], [900, "15 min/s"], [3600, "1 h/s"]];
/** The sign for each kind of moment. The colours are the ones the Fire tab's list has. */
export const SIGNS: Record<Moment["kind"], string> = { start: "▲", spot: "✦", structure: "⌂", tank: "!", weather: "≈", road: "×", crew: "+", size: "◔", end: "■", edge: "→" };
const ACRE = 0.404686, MPH = 2.237;

/** @param parts opens and closes the other parts, from the drawer's buttons */
export function timeline(app: App, trace: Trace, parts: Pick<Explain, "isOpen" | "open">): { el: HTMLElement; tick: () => void; charts: (on: boolean) => void; moments: (on: boolean) => void } {
  const s = app.session, art = h("canvas", { "aria-hidden": "true" }), when = h("div", { className: "when" });
  const play = h("button", { id: "play", className: "primary", onclick: () => { s.playing = !s.playing; } });
  const speed = h("select", { id: "speed", ariaLabel: "Speed", onchange: () => { s.speed = Number(speed.value); } }, ...SPEEDS.map(([v, t]) => h("option", { value: String(v), selected: v === s.speed }, t)));
  const seek = (t: number) => {
    s.playing = false;
    s.seek(t);
  };
  const at = h("input", { type: "range", id: "time", min: "0", max: "3600", step: "60", value: "0", ariaLabel: "Time since the fire started", oninput: () => seek(Number(at.value)) });
  const marks = h("div", { className: "flags" });

  // ---------------------------------------------------------------- the drawer
  const inClock = (t: number) => clock(s.spec.start + t * 1000);
  const burned = chart("Burned", "#ff8c42", true, (v, x, peeking) => `${acres(v * ACRE)} acres${peeking ? ` at ${inClock(x)}` : ""}`, seek);
  const fast = chart("Spread speed", "#f3d9a4", false, (v, x, peeking) => `${v < 0.05 ? "under 0.1" : v.toFixed(1)} mph${peeking ? ` at ${inClock(x)}` : ""}`, seek);
  const climb = chart("Ground along its path", "#a9c49a", true, (v) => feet(v / 3.281), (far) => {
    const { main } = trace, k = main.findIndex((p) => p.far >= far);
    if (k >= 0) seek(Math.max(60, main[k].t));
  });
  climb.el.classList.add("climb");
  const list = h("ol", { className: "moments" });
  const keyed = h("div", { className: "key-moments", hidden: true }, h("strong", {}, "Key moments"), list);
  const opens = (["moments", "path"] as const).map((part) => [part, h("button", { id: `open-${part}` }, { moments: "Key moments", path: "Path on the map" }[part])] as const);
  const drawer = h("div", { className: "drawer", id: "charts", hidden: true }, burned.el, fast.el, climb.el, keyed,
    h("div", { className: "row opens" }, ...opens.map(([part, b]) => ((b.onclick = () => parts.open(part, !parts.isOpen(part))), b))));
  const more = h("button", { id: "more", "aria-expanded": "false", "aria-controls": "charts", onclick: () => parts.open("charts", !parts.isOpen("charts")) }, h("span", {}, "Charts"));
  const el = h("div", { className: "timeline", hidden: true }, drawer, play, when, h("div", { className: "track" }, art, at, marks), speed, more);
  // Whatever stands next to the bar keeps clear of it (style.css).
  new ResizeObserver(() => {
    const tall = el.offsetHeight;
    if (tall) document.documentElement.style.setProperty("--bar", `${tall}px`);
    else document.documentElement.style.removeProperty("--bar");
  }).observe(el);

  let drawn = "", marked = "", listed = "", known = "", story: Moment[] = [], speedy: Float32Array = new Float32Array(0), gone: Moment | null = null, size: Float32Array = new Float32Array(0), times: Float32Array = new Float32Array(0);
  const go = (m: Moment) => {
    gone = m;
    void app.goTo(m);
    if (m.col === undefined || m.row === undefined) trace.unmark();
    else trace.mark(...app.cellWorld(m.col, m.row), m.text);
  };
  app.showMoment = go;

  /** Moments too close together on the bar share one mark. */
  const drawMarks = (w: number, span: number) => {
    const wide = matchMedia("(pointer: coarse)").matches ? 32 : 22, groups: { x: number; of: Moment[] }[] = [];
    for (const m of story) {
      if (!m.key || m.t > s.ahead) continue;
      const x = Math.min(w - 8, Math.max(8, (m.t / span) * w)), last = groups.at(-1);
      if (last && x - last.x < wide) last.of.push(m);
      else groups.push({ x, of: [m] });
    }
    fill(marks, ...groups.map(({ x, of }) => {
      const what = of.map((m) => `${inClock(m.t)}: ${m.text}`).join("\n"), lead = of.find((m) => m.kind !== "size") ?? of[0];
      return h("button", { className: `flag ${lead.kind}`, title: what, ariaLabel: what, style: `left:${x}px`, onclick: () => {
        go(of[(of.indexOf(gone!) + 1) % of.length]); // again and again goes through all that share the mark
      } }, h("i", {}, of.length > 1 ? String(of.length) : SIGNS[lead.kind]));
    }));
  };

  return {
    el,
    charts(on) {
      drawer.hidden = !on;
      el.classList.toggle("open", on);
      more.setAttribute("aria-expanded", String(on));
    },
    moments(on) {
      el.classList.toggle("marked", on);
      keyed.hidden = !on;
    },
    tick() {
      el.hidden = !s.spec.starts.length;
      if (el.hidden) return;
      play.textContent = s.playing ? "Pause" : "Play"; // read out; what's drawn is a sign (style.css)
      play.toggleAttribute("data-on", s.playing);
      if (document.activeElement !== speed) speed.value = String(s.speed);
      const span = Math.max(3600, s.ahead), hist = s.history, end = hist[hist.length - 1];
      at.max = String(span);
      at.value = String(s.now);
      at.setAttribute("aria-valuetext", `${lasted(s.now)} in`);
      when.replaceChildren(h("b", {}, clock(s.spec.start + s.now * 1000)), h("span", {}, s.catchingUp ? "Working it out again…" : `${lasted(s.now)} in`));
      const { window: at0 } = app.first, data = `${s.shownRun}|${hist.length}|${s.events.length}|${at0.x}|${at0.y}`;
      if (data !== known) {
        known = data;
        story = app.moments = moments(s.events, hist);
        speedy = speeds(hist).map((v) => v * MPH);
        size = Float32Array.from(hist, (q) => q.burnedHa / ACRE);
        times = Float32Array.from(hist, (q) => q.t);
      }
      const w = art.clientWidth, H = art.clientHeight;
      if (!w) return;
      const shown = parts.isOpen("moments");
      if (shown && `${w}|${data}` !== marked) {
        marked = `${w}|${data}`;
        drawMarks(w, span);
      }
      const key = `${w}|${H}|${s.ahead}|${Math.round((s.now / span) * w)}|${s.shownRun}|${hist.length}`;
      if (key !== drawn) {
        drawn = key;
        const dpr = Math.min(2, devicePixelRatio), g = art.getContext("2d")!;
        art.width = w * dpr;
        art.height = H * dpr;
        g.scale(dpr, dpr);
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
        g.fillStyle = "#fff";
        g.fillRect((s.now / span) * w - 1, 0, 2, H);
      }
      if (drawer.hidden || !end) return;
      for (const [part, b] of opens) if (b.getAttribute("aria-pressed") !== String(parts.isOpen(part))) b.setAttribute("aria-pressed", String(parts.isOpen(part)));
      const over = (y: Float32Array, low: number, say: (v: number) => string): ChartData => {
        const high = roundUp(y.reduce((a, v) => Math.max(a, v), low));
        return { x: times, y, from: 0, to: span, low: 0, high, now: s.now, key: data, ends: [inClock(0), inClock(span)], top: say(high) };
      };
      burned.draw(over(size, 1, (v) => v.toLocaleString("en-US")));
      fast.draw(over(speedy, 0.1, (v) => `${v} mph`));
      const { main } = trace, up = app.view.terrain.zero - 5;
      if (main.length > 2) {
        const y = main.map((p) => (p.y + up) * 3.281), top = Math.max(...y), low = Math.min(...y), room = Math.max(100, (top - low) * 0.15), miles = main.at(-1)!.far / 1609.34;
        const k = main.findIndex((p) => p.t > s.now), a = main[k - 1], b = main[k], here = k < 0 ? main.at(-1)!.far : k === 0 ? 0 : a.far + ((b.far - a.far) * (s.now - a.t)) / Math.max(1, b.t - a.t);
        climb.draw({ x: main.map((p) => p.far), y, from: 0, to: main.at(-1)!.far, low: low - room, high: top + room / 2, now: here, key: `${data}|${main.length}|${Math.round(top)}`, ends: ["Start", miles < 0.2 ? feet(miles * 1609.34) : `${miles.toFixed(1)} miles`], top: feet(top / 3.281) });
      } else climb.draw(null);

      if (!shown) return;
      const keys = story.filter((m) => m.key && m.t <= s.seen);
      let here = -1;
      keys.forEach((m, k) => m.t <= s.now + 1 && (here = k));
      if (`${s.shownRun}|${keys.length}|${here}` === listed) return;
      listed = `${s.shownRun}|${keys.length}|${here}`;
      fill(list, ...keys.map((m, k) => h("li", { className: `${m.kind}${m.t > s.now + 1 ? " later" : ""}`, "aria-current": k === here ? "true" : undefined },
        h("button", { onclick: () => go(m) }, h("i", { "aria-hidden": "true" }, SIGNS[m.kind]), h("time", {}, inClock(m.t)), h("span", {}, m.text)))));
      const li = list.children[here] as HTMLElement | undefined;
      if (li) list.scrollTop = Math.max(0, li.offsetTop - list.offsetTop - list.clientHeight / 2);
    },
  };
}
