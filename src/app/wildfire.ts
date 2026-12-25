// The wildfire: the fire itself, what a tap does to it, and the steps its controls come in (simulations.ts). All of it is
// fetched when somebody asks for a wildfire, with the ground it burns on.
import { watching } from "../crews/open.ts";
import { dataUrl, loadWindow } from "../map/load.ts";
import { TAG_KINDS } from "../map/scenario.ts";
import { inWindow, windowAt } from "../map/window.ts";
import { reached } from "../scene/drift.ts";
import { after, litAt } from "../sim/frame.ts";
import { NEVER } from "../sim/messages.ts";
import { weatherAt } from "../weather/feeds.ts";
import { EVENING } from "../weather/presets.ts";
import { dayClock, feet, fill, h, lasted, mph } from "./dom.ts";
import { cloudOf } from "./explore.ts";
import { closerPanel, crewsPanel, finePanel, firePanel } from "./firePanel.ts";
import { drawPins } from "./markers.ts";
import { FUEL_GROUPS, drawGround, fuelName, markHomes } from "./overlay.ts";
import { TOOLS, protectPanel } from "./protectPanel.ts";
import { replaysOn } from "./replay.ts";
import { Session } from "./session.ts";
import type { Running, Stage, Step } from "./simulations.ts";
import { App, BRUSHES, presetConditions } from "./state.ts";
import { timeline } from "./timeline.ts";
import { weatherPanel } from "./weatherPanel.ts";

export async function wildfire(stage: Stage): Promise<Wildfire> {
  const { first: { meta }, view } = stage, { label: _, ...begin } = presetConditions(EVENING.id), { x, z } = view.controls.target, half = meta.size_m / 2;
  // The ground to burn is what they're looking at, so a tap there needn't wait for more of it.
  const first = await loadWindow(meta, windowAt(meta, x + half, half - z));
  view.setWindow(first);
  const session = new Session({ seed: 1, ...begin, embers: true, starts: [], plan: { land: new Uint8Array(meta.grid.px ** 2), hardened: new Set(), clearEdge: new Set() }, tags: [] }, dataUrl(""), first.window);
  const app = new App(first, view, session);
  session.spec = { ...session.spec, plan: app.plan, tags: app.simTags, settings: app.numbers };
  session.speed = 900; // a day in a minute and a half: slow enough to watch, and it burns for days
  let open = false;

  // ---------------------------------------------------------------- what's on the page
  const toggle = (id: string, label: string, small: string, get: () => boolean, set: (on: boolean) => void) => {
    const box = h("input", { type: "checkbox", id, checked: get(), onchange: () => set(box.checked) });
    return { box, row: h("label", { className: "check" }, box, h("span", {}, label, h("small", {}, small))) };
  };
  const key = h("div", { className: "key", hidden: true }, ...FUEL_GROUPS.map((g) => h("span", {}, h("i", { style: `background:rgb(${g.color})` }), g.name)));
  const look = toggle("look", "What's here?", "Then tap anywhere to see how fire would behave there", () => false, (on) => {
    if (!on) return app.rest();
    app.setTool("look");
    stage.clear();
  });
  const wind = toggle("wind", "Show the wind", "Lines that move with it over the ground", () => false, (on) => (view.windShown = on));
  const fuel = toggle("fuel", "Fuel map", "What there is to burn", () => false, (on) => { app.fuelShown = on; key.hidden = !on; drawGround(app); });
  const fire = firePanel(app), card = h("div", { className: "card", hidden: true }), bar = timeline(app);
  const watch = watching(app), crews = crewsPanel(app, watch.el), weather = weatherPanel(app), protect = protectPanel(app), closer = closerPanel(app, look.row, wind.row, fuel.row, key), fine = finePanel(app);
  const done = { shown: (on: boolean) => { if (!on) app.rest(); } }; // a tool goes back when its step is closed
  const steps: Step[] = [
    { id: "weather", title: "Weather", next: "change the weather", ...weather },
    { id: "crews", title: "Crews", next: "send firefighters", ...crews },
    { id: "protect", title: "Protect", next: "protect the homes", ...protect, ...done },
    { id: "closer", title: "Look closer", next: "look closer", ...closer, ...done },
    { id: "fine", title: "Fine-tune", next: "fine-tune it", ...fine, ...done },
  ];

  app.onNotice = stage.say;
  /** Nothing on the ground, on the homes or in the sky: the canyon as it is. */
  const bare = () => {
    view.markers.clear();
    view.buildings.setMarks(new Uint8Array(4 * app.land.structures.length));
    const { overlay } = view.terrain;
    (overlay.image.data as Uint8Array).fill(0);
    overlay.clearUpdateRanges();
    overlay.needsUpdate = true;
    view.setMoment(0, 0);
  };
  app.on(() => {
    if (!open) return bare();
    look.box.checked = app.tool === "look";
    drawGround(app);
    markHomes(app);
    drawPins(app);
    card.hidden = true;
    view.terrain.uniforms.uBrush.value.w = 0;
    stage.changed();
  });

  // ---------------------------------------------------------------- simulation to picture
  let skyAt = NaN, marksAt = -1, lastNow = 0;
  session.onFrame = (f) => {
    view.setFrame(f);
    marksAt = -1;
    if (!open) bare();
  };
  session.onWind = (w) => {
    app.wind = w;
    view.setWind(w);
  };
  session.onFailed = (why) => app.notice(`The simulation hit a problem: ${why}. Reload the page to start again.`);
  /** Why the fire can't go on, said once when it's reached. */
  const told = { edge: false, end: false, out: false };
  const tell = (why: keyof typeof told, on: boolean, text: string) => {
    if (on && !told[why]) app.notice(text, 12);
    told[why] = on;
  };
  const tick = (dt: number) => {
    session.tick(dt);
    view.setMoment(session.now, session.playing ? 1 : 0);
    const at = session.spec.start + session.now * 1000, five = Math.floor(at / 300e3);
    if (five !== skyAt) {
      skyAt = five;
      const { weather } = app.conditions, w = Array.isArray(weather) ? weatherAt(weather, new Date(at)) : weather;
      view.setTime(new Date(at), cloudOf(meta, w, at));
      view.setWeather(w);
    }
    if (Math.floor(session.now / 60) !== marksAt) {
      marksAt = Math.floor(session.now / 60);
      markHomes(app);
    }
    // Tanks that failed since the last frame.
    if (session.playing) session.frame?.tankAt.forEach((t, k) => {
      if (t >= NEVER || t <= lastNow || t > session.now) return;
      const tag = app.simTags.filter((q) => q.kind === "propane" || q.kind === "fuel-tank")[k], w = app.first.window;
      if (tag) view.burst(...app.world(tag.x + w.x, tag.y + w.y));
    });
    lastNow = session.now;
    const burning = session.spec.starts.length > 0;
    const over = burning && !session.catchingUp && session.now >= session.end, { stats } = session;
    tell("out", over && !!stats?.out, `The fire has gone out by itself after ${lasted(session.now)}. Drag the bar to look back.`);
    tell("end", over && !stats?.out, `That's ${lasted(session.now)}, as long as a fire runs here. Drag the bar to look back.`);
    tell("edge", burning && !!session.stats?.leftMap, "The fire has reached the edge of the map and stops there. The real one would keep going.");
    fire.tick();
    bar.tick();
    watch.tick(dt);
  };

  // ---------------------------------------------------------------- a finger or a mouse on the canyon
  const inspect = async (x: number, z: number, px: number, py: number) => {
    if (!(await app.reach(x, z))) return;
    const [col, row] = app.cell(x, z), s = await session.inspect(col, row), b = view.buildings.pick(x, z);
    const f = session.frame, lit = f ? litAt(f, col, row) : NEVER;
    const line = (k: string, v: string) => [h("dt", {}, k), h("dd", {}, v)];
    const caught = b >= 0 && f && f.structLit[b] <= session.now ? f.structLit[b] : lit <= session.now ? lit : null;
    fill(card, h("strong", {}, b >= 0 ? `${app.land.structures[b].kind === "home" ? "Home" : "Building"} ${b + 1}` : fuelName(s.fuel)),
      h("dl", { className: "facts" },
        ...(caught !== null ? line("Caught fire", dayClock(session.spec.start + caught * 1000)) : []),
        ...(b >= 0 ? [...line("Hardened", app.plan.hardened.has(b) ? "Yes" : "No"), ...line("First 5 feet clear", app.plan.clearEdge.has(b) ? "Yes" : "No")] : []),
        ...(b >= 0 ? line("Roof shape", view.buildings.roofFrom(b)) : []),
        ...(s.rate > 0 ? [...line("Fire would spread", s.rate * 2.237 < 0.1 ? "very slowly" : `${(s.rate * 2.237).toFixed(1)} mph`), ...line("Flames", feet(s.flame)), ...line("In the treetops", s.crown ? "Yes" : "No")] : line("Fire", "won't spread here")),
        ...line("Slope", `${Math.round(s.slope * 100)}%`), ...line("Wind here", mph(s.wind)), ...line("Dead grass moisture", `${s.fineMoisture.toFixed(1)}%`)));
    card.hidden = false;
    const w = card.offsetWidth, H = card.offsetHeight;
    card.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, px + 14))}px`;
    card.style.top = `${Math.max(8, Math.min(innerHeight - H - 8, py - H / 2))}px`;
  };
  let before: Uint8Array | null = null;
  const hands: Running["hands"] = {
    down: () => (card.hidden = true),
    tap(p, x, y) {
      if (app.tool === "look") void inspect(p.x, p.z, x, y);
      else void app.tap(p.x, p.z);
    },
    painting: () => BRUSHES.has(app.tool),
    stroke(p) {
      before = app.plan.land.slice();
      if (inWindow(app.first.meta, app.first.window, ...app.place(p.x, p.z))) return true;
      // Painting somewhere new: get it ready first, then they can paint.
      void app.reach(p.x, p.z).then((ok) => ok && app.notice("Ready. Drag to paint."));
      return false;
    },
    brush(p, on) {
      view.terrain.uniforms.uBrush.value.set(p?.x ?? 0, p?.z ?? 0, 0, p ? app.brush : 0);
      if (on && p) drawGround(app, app.stroke(p.x, p.z));
    },
    lift(undo) {
      if (!undo) return app.setPlan(app.plan);
      if (before?.length !== app.plan.land.length) return;
      app.plan.land.set(before);
      drawGround(app);
    },
  };

  const spotAt = (col: number, row: number) => {
    const [x, z] = app.cellWorld(col, row);
    return { x, z };
  };
  if (new URLSearchParams(location.search).get("smoke") !== "simple") void view.fuller();
  return {
    app, session, watching: watch, steps, bar: bar.el, over: [card], hands, tick,
    now: "Fire", place: fire.place, watch: fire.watch, headline: fire.headline,
    subject() {
      if (app.replayed) return app.replayed;
      const f = session.frame, by = f && reached(f.order, after(f, session.now), f.n), first = session.spec.starts[0];
      if (!by) return first ? { ...spotAt(first.col, first.row), radius: 0 } : null;
      return { ...spotAt(by.c - 0.5, by.r - 0.5), radius: by.radius * meta.grid.cell_m + 100 };
    },
    started: () => session.spec.starts.length > 0 || !!app.past,
    hint: () => (app.tool === "tag" ? `Tap where the ${TAG_KINDS[app.tagKind].label.toLowerCase()} is` : app.tool === "look" ? "Tap anywhere to see how fire would behave there" : app.tool === "fire" && session.spec.starts.length ? "Tap where the next one starts" : TOOLS.find((t) => t.tool === app.tool)?.hint ?? ""),
    key(e) {
      if (e.key === " ") {
        e.preventDefault();
        session.playing = session.spec.starts.length > 0 && !session.playing;
      } else if (e.key === "Escape") app.rest();
    },
    async replay(id) {
      const again = replaysOn(meta).find((f) => f.id === id);
      if (again) await app.openReplay(again);
    },
    begin() {
      open = true;
      skyAt = NaN;
      app.rest();
    },
    close() {
      if (fuel.box.checked) fuel.box.click();
      if (wind.box.checked) wind.box.click();
      open = false;
      card.hidden = true;
      if (app.past) void app.leaveReplay();
      else session.clear();
      app.rest();
      watch.tick(0); // nobody's left to watch
    },
  };
}

export interface Wildfire extends Running {
  app: App;
  session: Session;
  watching: ReturnType<typeof watching>;
  /** Light a real fire again. */
  replay(id: string | null): Promise<void>;
}
