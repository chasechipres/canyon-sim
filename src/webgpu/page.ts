// A test page, not part of the app: the same simulated fire drawn with today's smoke and with the WebGPU smoke, live and
// side by side. Open /webgpu-test.html while `npm run dev` runs. `?quality=phone|computer|still` picks how fine the smoke is.
import "../style.css";
import { h } from "../app/dom.ts";
import { Session } from "../app/session.ts";
import { presetConditions } from "../app/state.ts";
import { dataUrl, loadFirst } from "../map/load.ts";
import { View } from "../scene/view.ts";
import type { WindField } from "../sim/messages.ts";
import { VIEWS } from "./views.ts";
import { Land } from "./land.ts";
import { QUALITY, Smoke3D } from "./smoke3d.ts";
import { Source } from "./source.ts";

type Mode = "today" | "new" | "both";
/** Fire seconds when the page opens. */
const OPENS_AT = 2100;
/** Seconds of air to run before showing smoke, and the longest step. */
const LEAD = 480, STEP = 4;

async function card(): Promise<GPUDevice | string> {
  if (!navigator.gpu) return "This browser has no WebGPU";
  try {
    const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!a) return "This device's graphics can't run WebGPU";
    return await a.requestDevice({ requiredFeatures: a.features.has("timestamp-query") ? ["timestamp-query"] : [] });
  } catch (e) {
    return `WebGPU didn't start (${(e as Error).message})`;
  }
}

async function main() {
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T, say = el("loading-what");
  const ask = new URLSearchParams(location.search), first = await loadFirst(), small = Math.min(innerWidth, innerHeight) < 700;
  const light = ask.get("view") === "low" || (ask.get("view") !== "high" && (small || (navigator.hardwareConcurrency ?? 8) <= 2));
  const view = new View(el("view"), first, light);
  await view.begin();
  view.hold(true);
  const land = new Land(view), S = first.meta.size_m, wanted = ask.get("quality") as keyof typeof QUALITY;
  const session = new Session({ seed: 1, ...presetConditions("redflag"), embers: true, starts: [], plan: { land: new Uint8Array(first.meta.grid.px ** 2), hardened: new Set(), clearEdge: new Set() }, tags: [] }, dataUrl(""));
  session.speed = 10;

  const got = await card();
  let smoke: Smoke3D | null = null, screen: GPUCanvasContext | null = null, why = typeof got === "string" ? got : "";
  const canvas = el<HTMLCanvasElement>("new");
  if (typeof got !== "string") {
    say.textContent = "Getting the graphics card ready";
    const format = navigator.gpu.getPreferredCanvasFormat();
    got.addEventListener("uncapturederror", (e) => console.error(`WebGPU: ${e.error.message}`));
    void got.lost.then((l) => {
      if (l.reason === "destroyed") return;
      smoke = null;
      why = `WebGPU stopped (${l.message || l.reason})`;
      set("today");
    });
    smoke = await Smoke3D.make(got, QUALITY[wanted] ?? QUALITY[small ? "phone" : "computer"], format);
    screen = canvas.getContext("webgpu")!;
    screen.configure({ device: got, format, alphaMode: "opaque" });
  }

  // ---------------------------------------------------------------- the fire
  let wind: WindField | null = null, source: Source | null = null, owed = 0;
  session.onFailed = (e) => (say.textContent = `The simulation hit a problem: ${e}`);
  session.onWind = (w) => {
    wind = w;
    view.setWind(w);
  };
  session.onFrame = (f) => {
    view.setFrame(f);
    source = new Source(f, first.meta.grid.cell_m, S, (k) => (k < view.buildings.count ? (view.buildings.center(k).slice(0, 2) as [number, number]) : null));
    smoke?.feed(source);
  };
  const restart = () => {
    if (!smoke || !source || !wind) return;
    smoke.cover(source.extent(session.now), land.place(wind));
    smoke.start(source, session.now, LEAD);
    owed = LEAD;
  };
  await new Promise<void>((ok) => (session.ready ? ok() : (session.onReady = ok)));
  say.textContent = "Burning the first 35 minutes";
  session.spec.starts = [{ t: 0, col: 210, row: first.meta.grid.px - 60 }];
  session.now = OPENS_AT;
  session.playing = true;
  session.rerun();
  await new Promise<void>((ok) => {
    const look = setInterval(() => {
      if (session.ahead < OPENS_AT) return;
      clearInterval(look);
      ok();
    }, 100);
  });
  session.now = OPENS_AT;
  const date = () => new Date(session.spec.start + session.now * 1000);
  view.setTime(date(), 0);
  if (wind) view.setWeather((wind as WindField).weather);
  view.setMoment(session.now, 1);
  await view.sharpen((m) => console.warn(m));
  const go = (k: keyof typeof VIEWS) => {
    const [a, b] = VIEWS[k], p = view.camera.position, at = (q: readonly [number, number, number]) => p.clone().set(q[0] - S / 2, view.terrain.heightAt(q[0] - S / 2, S / 2 - q[1]) + q[2], S / 2 - q[1]);
    view.flyTo(at(a), at(b), true);
  };
  go("Whole fire");
  restart();

  // ---------------------------------------------------------------- one picture
  let mode: Mode = "today", at = 0.5, flicker = 0;
  const copy = (to: GPUTexture) => (got as GPUDevice).queue.copyExternalImageToTexture({ source: view.canvas }, { texture: to }, [to.width, to.height]);
  const draw = (dt: number) => {
    session.tick(dt);
    view.setMoment(session.now, 1);
    flicker += dt;
    if (mode !== "today" && smoke && screen) {
      const { width: w, height: hh } = view.canvas;
      if (canvas.width !== w || canvas.height !== hh) Object.assign(canvas, { width: w, height: hh });
      const t = smoke.pictures(w, hh);
      land.picture(dt, false);
      copy(t.colour);
      land.distances();
      copy(t.depth);
      // The first pictures catch the air up to the fire; after that it moves with the fire's own clock.
      if (owed > 0) for (let k = 0; k < 5 && owed > 0; k++, owed -= STEP) smoke.step(STEP);
      else if (session.now > smoke.at + 60) restart();
      else if (session.now > smoke.at + 0.05) smoke.step(Math.min(STEP, session.now - smoke.at));
      smoke.draw(screen.getCurrentTexture().createView(), land.light(), land.eye(), flicker);
    }
    if (mode !== "new") land.picture(mode === "both" ? 0 : dt, true);
  };

  // ---------------------------------------------------------------- the page
  const split = el("split"), press = (b: HTMLElement, group: HTMLElement) => group.querySelectorAll("button").forEach((q) => q.setAttribute("aria-pressed", String(q === b)));
  const set = (m: Mode) => {
    mode = smoke ? m : "today";
    canvas.hidden = mode === "today";
    split.hidden = mode !== "both";
    el("tag-today").hidden = mode === "new";
    el("tag-new").hidden = mode === "today";
    canvas.style.clipPath = mode === "both" ? `inset(0 0 0 ${at * 100}%)` : "";
    split.style.left = `${at * 100}%`;
    split.setAttribute("aria-valuenow", String(Math.round(at * 100)));
  };
  const slide = (to: number) => {
    at = Math.min(0.97, Math.max(0.03, to));
    set("both");
  };
  split.addEventListener("pointerdown", (e) => split.setPointerCapture(e.pointerId));
  split.addEventListener("pointermove", (e) => {
    if (split.hasPointerCapture(e.pointerId)) slide(e.clientX / innerWidth);
  });
  split.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") slide(at + (e.key === "ArrowLeft" ? -0.02 : 0.02));
  });
  const row = (list: [string, () => void][], on: string) => {
    const r = h("div", { className: "row" });
    for (const [label, f] of list) {
      const b: HTMLElement = h("button", { "aria-pressed": String(label === on), onclick: () => { f(); press(b, r); } }, label);
      r.append(b);
    }
    return r;
  };
  const told = h("p", {}), bar = el("bar");
  if (smoke) bar.append(row([["Both", () => set("both")], ["Today", () => set("today")], ["WebGPU", () => set("new")]], "Both"));
  bar.append(row((Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map((k) => [k, () => go(k)]), "Whole fire"));
  bar.append(row([["Real time", () => (session.speed = 1)], ["10 times faster", () => (session.speed = 10)], ["60 times", () => (session.speed = 60)]], "10 times faster"), told);
  bar.hidden = false;
  set("both");
  el("loading").classList.add("done");

  let last = performance.now(), frames = 0, since = last, held = false;
  const loop = (now: number) => {
    if (!held) requestAnimationFrame(loop);
    draw(Math.min(0.06, (now - last) / 1000));
    last = now;
    frames++;
    if (now - since < 1000) return;
    const fps = (frames * 1000) / (now - since), t = smoke?.took;
    told.textContent = why ? `${why}, so only today's smoke is shown. ${fps.toFixed(0)} pictures a second.`
      : `${fps.toFixed(0)} pictures a second${mode !== "today" && t && t.draw > 0 ? `. Graphics card time: ${t.air.toFixed(1)} ms to move the air, ${t.draw.toFixed(1)} ms to draw` : ""}`;
    frames = 0;
    since = now;
  };
  requestAnimationFrame(loop);
  Object.assign(window, { smokeTest: { view, land, session, draw, set, go, get smoke() { return smoke; }, catchUp: () => { for (; smoke && owed > 0; owed -= STEP) smoke.step(STEP); }, device: got, why, hold: () => (held = true) } }); // for scripts/webgpu-check.mjs
  document.body.dataset.ready = "yes";
}
main().catch((e: Error) => {
  document.getElementById("loading-what")!.textContent = `This page couldn't start: ${e.message}`;
  document.body.dataset.ready = "failed";
  console.error(e);
});
