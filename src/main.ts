import "./style.css";
import { START, demo, evening } from "./app/demo.ts";
import { clock, feet, fill, h, mph } from "./app/dom.ts";
import { filmSwitch } from "./app/filmSwitch.ts";
import { firePanel } from "./app/firePanel.ts";
import { drawPins } from "./app/markers.ts";
import type { Explain } from "./app/explain.ts";
import { drawGround, fuelName, markHomes } from "./app/overlay.ts";
import { TOOLS, protectPanel } from "./app/protectPanel.ts";
import { LONGEST, Session } from "./app/session.ts";
import { replaysOn } from "./app/replay.ts";
import { settingsPanel } from "./app/settingsPanel.ts";
import { App, BRUSHES, presetConditions, type Tool } from "./app/state.ts";
import { tagsPanel } from "./app/tagsPanel.ts";
import { cloudOf, weatherPanel } from "./app/weatherPanel.ts";
import { DEMO } from "./map/files.ts";
import { dataUrl, loadFirst } from "./map/load.ts";
import { TAG_KINDS } from "./map/scenario.ts";
import { inWindow } from "./map/window.ts";
import { watching } from "./crews/open.ts";
import { View } from "./scene/view.ts";
import { compass } from "./sim/weather.ts";
import { NEVER, litAt } from "./sim/messages.ts";
import { weatherAt } from "./weather/feeds.ts";
import { PRESETS } from "./weather/presets.ts";

/** Some browsers and embedded pages refuse storage. */
const recall = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch { /* it's only a preference */ }
};

/** Kept once they've used two fingers, so the hint about them isn't shown again. */
const HANDS = "canyon.hands";

async function main() {
  const loading = document.getElementById("loading")!, say = document.getElementById("loading-what")!;
  let first;
  try {
    first = await loadFirst(DEMO ? START : undefined);
  } catch (e) {
    say.textContent = `Couldn't load the map: ${(e as Error).message}. Check your connection and reload the page.`;
    return;
  }
  const asked = new URLSearchParams(location.search).get("quality");
  const light = asked === "low" || (asked !== "high" && (Math.min(innerWidth, innerHeight) < 700 || (navigator.hardwareConcurrency ?? 8) <= 2));
  let view: View;
  try {
    view = new View(document.getElementById("view")!, first, light);
  } catch {
    say.textContent = "This browser can't draw 3D graphics (WebGL). Try another browser, or turn on hardware acceleration.";
    return;
  }
  try {
    await view.begin();
  } catch (e) {
    say.textContent = `Couldn't load the ground: ${(e as Error).message}. Check your connection and reload the page.`;
    return;
  }
  const begin = DEMO ? evening : presetConditions(PRESETS[1].id);
  const session = new Session({ seed: 1, ...begin, embers: true, starts: [], plan: { land: new Uint8Array(first.meta.grid.px ** 2), hardened: new Set(), clearEdge: new Set() }, tags: [] }, dataUrl(""), first.window);
  const app = new App(first, view, session);
  session.spec = { ...session.spec, plan: app.plan, tags: app.simTags, settings: app.numbers };
  if (DEMO) {
    app.conditions = evening;
    document.body.dataset.demo = "yes"; // fewer buttons on a phone, see style.css
  }
  const shared = DEMO ? demo(app, view) : null;

  // ---------------------------------------------------------------- page
  const crews = watching(app), panels = { Fire: firePanel(app, crews.el), Weather: weatherPanel(app), Protect: protectPanel(app), Tags: tagsPanel(app), Settings: settingsPanel(app) };
  type Tab = keyof typeof panels;
  let tab: Tab = "Fire", open = !DEMO || innerWidth > 720;
  const tabs = h("nav", { className: "tabs", role: "tablist", ariaLabel: "Panels" });
  const body = h("div", { className: "body" });
  const show = (t: Tab) => {
    open = t === tab ? !open || innerWidth > 720 : true; // on a phone, tapping the open tab folds the sheet
    tab = t;
    if (open && innerWidth <= 720) more?.open("layers", false); // it stands where the sheet opens
    const natural: Record<Tab, Tool> = { Fire: "fire", Weather: app.tool, Protect: "fire", Tags: "tag", Settings: app.tool };
    if (t !== "Weather" && t !== "Settings") app.tool = natural[t];
    app.changed();
  };
  for (const t of Object.keys(panels) as Tab[]) if (!DEMO || t !== "Tags") tabs.append(h("button", { role: "tab", id: `tab-${t}`, onclick: () => show(t) }, t));
  for (const [t, p] of Object.entries(panels)) {
    p.el.setAttribute("role", "tabpanel");
    p.el.setAttribute("aria-labelledby", `tab-${t}`);
    body.append(p.el);
  }
  if (shared) panels.Fire.el.append(shared.about);
  const side = h("aside", { className: "side" }, h("header", {}, h("h1", {}, "Tollgate Canyon"), h("p", {}, "Wildfire simulator")), tabs, body);
  const hint = h("div", { className: "hint", role: "status", hidden: true });
  const windChip = h("div", { className: "chip" });
  const toggle = (id: string, label: string, get: () => boolean, set: (on: boolean) => void) =>
    h("button", { id, "aria-pressed": String(get()), onclick: (e) => { set(!get()); (e.currentTarget as HTMLElement).setAttribute("aria-pressed", String(get())); } }, label);
  /** The timeline, charts, key moments, the fire's path and the layers, once they're here (app/explain.ts). */
  let more: Explain | null = null;
  const layersButton = toggle("layers", "Layers", () => !!more?.isOpen("layers"), (on) => more?.open("layers", on));
  layersButton.hidden = true;
  const look = toggle("look", "What's here?", () => app.tool === "look", (on) => app.setTool(on ? "look" : "fire"));
  // Trees, homes and ground made in Blender. On unless asked for otherwise here, in the address, or by a small phone.
  const LOOK = "canyon.detail", wants = new URLSearchParams(location.search).get("detail") ?? recall(LOOK);
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const rich = wants ? wants !== "simple" : !(nav.connection?.saveData || (light && (nav.deviceMemory ?? 8) <= 2));
  const detail = toggle("detail", "Detail", () => view.detail, (on) => {
    keep(LOOK, on ? "fine" : "simple");
    void view.setDetail(on);
  });
  view.onDetail = (on) => detail.setAttribute("aria-pressed", String(on));
  const film = filmSwitch(view);
  const top = h("div", { className: "top" }, shared?.tally, windChip, h("div", { className: "row" }, shared?.button,
    layersButton, detail, film.button, look, h("button", { id: "home", onclick: () => view.flyHome() }, "Whole canyon")));
  const card = h("div", { className: "card", hidden: true });
  document.getElementById("ui")!.append(side, top, hint, card);
  loading.classList.add("done");

  let note = "";
  app.onNotice = (t) => {
    note = t;
    drawHint();
  };
  const drawHint = () => {
    const tool = app.tool === "tag" ? `Tap where the ${TAG_KINDS[app.tagKind].label.toLowerCase()} is` : app.tool === "look" ? "Tap anywhere to see how fire would behave there" : TOOLS.find((t) => t.tool === app.tool)?.hint ?? "";
    hint.textContent = note || tool;
    hint.hidden = !hint.textContent;
  };
  const refresh = () => {
    for (const [t, p] of Object.entries(panels)) p.el.hidden = t !== tab;
    tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b.id === `tab-${tab}`)));
    side.classList.toggle("folded", !open);
    look.setAttribute("aria-pressed", String(app.tool === "look"));
    drawHint();
    drawGround(app);
    markHomes(app);
    drawPins(app);
    card.hidden = true;
    view.controls.enableRotate = !BRUSHES.has(app.tool);
    view.terrain.uniforms.uBrush.value.w = 0;
  };
  app.on(refresh);
  refresh();

  // ---------------------------------------------------------------- simulation to picture
  session.onFrame = (f) => {
    view.setFrame(f);
    marksAt = -1;
  };
  session.onWind = (w) => {
    app.wind = w;
    view.setWind(w);
    fill(windChip, h("i", { className: "arrow", "aria-hidden": "true" }, "↑"), `Wind ${mph(w.weather.windSpeed)} from ${compass(w.weather.windFromDeg)}`);
  };
  session.onFailed = (why) => app.notice(`The simulation hit a problem: ${why}. Reload the page to start again.`);

  let skyAt = NaN, marksAt = -1, lastNow = 0;
  /** Why the fire can't go on, said once when it's reached. */
  const told = { edge: false, day: false };
  const tell = (why: keyof typeof told, on: boolean, text: string) => {
    if (on && !told[why]) app.notice(text, 12);
    told[why] = on;
  };
  view.onFrame = (dt) => {
    session.tick(dt);
    view.setMoment(session.now, session.playing ? 1 : 0);
    app.tickNotice();
    const at = session.spec.start + session.now * 1000, five = Math.floor(at / 300e3);
    if (five !== skyAt) {
      skyAt = five;
      const { weather } = app.conditions, w = Array.isArray(weather) ? weatherAt(weather, new Date(at)) : weather;
      view.setTime(new Date(at), cloudOf(app, w, at));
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
    tell("day", burning && session.now >= LONGEST, "That's 24 hours, as long as a fire runs here. Drag the bar to look back.");
    tell("edge", burning && !!session.stats?.leftMap, "The fire has reached the edge of the map and stops there. The real one would keep going.");
    const arrow = windChip.querySelector<HTMLElement>(".arrow");
    if (arrow && app.wind) {
      // Point the arrow the way the wind blows on screen, whichever way the camera faces.
      const facing = Math.atan2(view.controls.target.x - view.camera.position.x, -(view.controls.target.z - view.camera.position.z));
      arrow.style.transform = `rotate(${app.wind.weather.windFromDeg + 180 - (facing * 180) / Math.PI}deg)`;
    }
    panels[tab].tick();
    shared?.tick(dt);
    more?.tick();
    crews.tick(dt);
  };

  // ---------------------------------------------------------------- touch and mouse
  const c = view.canvas;
  let down: { x: number; y: number; painting: boolean } | null = null, fingers = 0, before: Uint8Array | null = null;
  const strokeAt = (e: PointerEvent) => {
    const p = view.pick(e.clientX, e.clientY);
    if (!p) return;
    drawGround(app, app.stroke(p.x, p.z));
  };
  c.addEventListener("pointerdown", (e) => {
    fingers = e.isPrimary ? 1 : fingers + 1;
    view.stopFlight();
    card.hidden = true;
    more?.moved();
    if (down?.painting && fingers > 1 && before?.length === app.plan.land.length) {
      // A second finger: they're moving the canyon, not painting. Take back the first one's dab.
      app.plan.land.set(before);
      drawGround(app);
    }
    down = fingers === 1 && e.button === 0 ? { x: e.clientX, y: e.clientY, painting: BRUSHES.has(app.tool) } : null;
    if (!down?.painting) return;
    view.controls.enabled = false;
    before = app.plan.land.slice();
    const p = view.pick(e.clientX, e.clientY);
    if (p && inWindow(app.first.meta, app.first.window, ...app.place(p.x, p.z))) return strokeAt(e);
    down = null; // painting somewhere new: get it ready first, then they can paint
    if (p) void app.reach(p.x, p.z).then((ok) => ok && app.notice("Ready. Drag to paint."));
  });
  c.addEventListener("pointermove", (e) => {
    if (!BRUSHES.has(app.tool)) return;
    const p = view.pick(e.clientX, e.clientY), u = view.terrain.uniforms;
    u.uBrush.value.set(p?.x ?? 0, p?.z ?? 0, 0, p ? app.brush : 0);
    if (down?.painting) strokeAt(e);
  });
  const lift = (e: PointerEvent, cancelled: boolean) => {
    fingers = Math.max(0, fingers - 1);
    const was = down;
    down = null;
    view.controls.enabled = true;
    if (!was) return;
    if (was.painting) return app.setPlan(app.plan);
    if (e.pointerType === "touch" || cancelled || Math.hypot(e.clientX - was.x, e.clientY - was.y) > 7) return;
    tapAt(e.clientX, e.clientY);
  };
  const tapAt = (x: number, y: number) => {
    const p = view.pick(x, y);
    if (!p || more?.tap(x, y)) return;
    if (app.tool === "look") void inspect(p.x, p.z, x, y);
    else void app.tap(p.x, p.z);
  };
  view.touch.painting = () => BRUSHES.has(app.tool);
  view.touch.onTap = tapAt;
  view.touch.onTwo = () => keep(HANDS, "yes");
  c.addEventListener("pointerup", (e) => lift(e, false));
  c.addEventListener("pointercancel", (e) => lift(e, true));
  window.addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement).closest("input, select, button, summary")) return;
    if (e.key === " ") {
      e.preventDefault();
      session.playing = session.spec.starts.length > 0 && !session.playing;
    } else if (e.key === "Escape") app.setTool("fire");
  });

  const inspect = async (x: number, z: number, px: number, py: number) => {
    if (!(await app.reach(x, z))) return;
    const [col, row] = app.cell(x, z), s = await session.inspect(col, row), b = view.buildings.pick(x, z);
    const f = session.frame, lit = f ? litAt(f, col, row) : NEVER;
    const line = (k: string, v: string) => [h("dt", {}, k), h("dd", {}, v)];
    const caught = b >= 0 && f && f.structLit[b] <= session.now ? f.structLit[b] : lit <= session.now ? lit : null;
    fill(card, h("strong", {}, b >= 0 ? `${app.land.structures[b].kind === "home" ? "Home" : "Building"} ${b + 1}` : fuelName(s.fuel)),
      h("dl", { className: "facts" },
        ...(caught !== null ? line("Caught fire", clock(session.spec.start + caught * 1000)) : []),
        ...(b >= 0 ? [...line("Hardened", app.plan.hardened.has(b) ? "Yes" : "No"), ...line("First 5 feet clear", app.plan.clearEdge.has(b) ? "Yes" : "No")] : []),
        ...(b >= 0 ? line("Roof shape", view.buildings.roofFrom(b)) : []),
        ...(s.rate > 0 ? [...line("Fire would spread", s.rate * 2.237 < 0.1 ? "very slowly" : `${(s.rate * 2.237).toFixed(1)} mph`), ...line("Flames", feet(s.flame)), ...line("In the treetops", s.crown ? "Yes" : "No")] : line("Fire", "won't spread here")),
        ...line("Slope", `${Math.round(s.slope * 100)}%`), ...line("Wind here", mph(s.wind)), ...line("Dead grass moisture", `${s.fineMoisture.toFixed(1)}%`)));
    card.hidden = false;
    const w = card.offsetWidth, H = card.offsetHeight;
    card.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, px + 14))}px`;
    card.style.top = `${Math.max(8, Math.min(innerHeight - H - 8, py - H / 2))}px`;
  };

  view.onTrouble = (m) => app.notice(m);
  const explaining = import("./app/explain.ts").then(({ explain }) => {
    more = explain(app, document.getElementById("ui")!);
    more.onOpen = (part, on) => {
      if (part === "layers") layersButton.setAttribute("aria-pressed", String(on));
      if (!on || innerWidth > 720 || (part !== "layers" && part !== "charts")) return;
      open = false; // a phone has room for one of them
      app.changed();
    };
    top.append(more.panel);
    layersButton.hidden = false;
  }, () => app.notice("The timeline didn't load. Check your connection and reload the page.", 12));
  if (shared) await shared.begin();
  if (matchMedia("(pointer: coarse)").matches && !recall(HANDS)) app.notice("Drag to move. Pinch to zoom, twist to turn, slide two fingers up or down to tilt. Tap to start a fire.", 12);
  await view.sharpen();
  if (new URLSearchParams(location.search).get("smoke") !== "simple") void view.fuller();
  drawPins(app);
  if (rich) await view.setDetail(true); // after everything else, so it never delays the first look
  await film.begin();
  const again = replaysOn(first.meta).find((f) => f.id === new URLSearchParams(location.search).get("replay"));
  if (again) await app.openReplay(again);
  await explaining;
  document.body.dataset.sharp = "yes";
  Object.assign(window, { canyon: { session, view, app, get watch() { return crews.watch; } } }); // for scripts/screenshots.mjs
}
void main();
