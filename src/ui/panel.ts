// The on-screen controls: title and live numbers, the side panel (fire, weather, results, home protection,
// tags, map), the tool bar and the wind compass.
import type * as THREE from "three";
import type { App, Tool } from "../main.ts";
import type { Frame, Inspect } from "../fire/worker.ts";
import { PRESETS, deadMoisture, type Weather } from "../fire/weather.ts";
import { compass as compassName } from "../fire/sim.ts";
import { TAG_KINDS, type TagKind, type Tag } from "../map/scenario.ts";
import { exportTags, validTags } from "../map/storage.ts";
import { FUEL_GROUPS, fuelName } from "./legend.ts";

export interface Actions {
  setTool(t: Tool): void;
  play(): void;
  setSpeed(s: number): void;
  reset(): void;
  replay(): void;
  setWeather(w: Partial<Weather>, source: App["weatherSource"]): void;
  live(): Promise<void>;
  setFollow(on: boolean): void;
  setSpotting(on: boolean): void;
  setOverlay(o: App["overlay"]): void;
  setBrush(r: number): void;
  setTagKind(k: TagKind): void;
  tagsChanged(): void;
  clearPlan(): void;
  defendAll(): void;
  hardenAll(): void;
  flyHome(): void;
}

export interface UI {
  refresh(): void;
  frame(f: Frame): void;
  hint(text: string): void;
  inspect(x: number, y: number, m: Inspect, building: number): void;
  compass(camera: THREE.Camera, wind: { speed: number; toward: number }): void;
}

const mph = (ms: number) => ms * 2.23694;
const toF = (c: number) => (c * 9) / 5 + 32;
const acres = (ha: number) => ha * 2.47105;
const feet = (m: number) => m * 3.28084;
const fmt = (v: number, d = 0) => v.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });

function clockText(t: number) {
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

const ICONS: Record<Tool, string> = {
  ignite: '<path d="M12 2c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4-1-6 1-9z" fill="currentColor"/>',
  inspect: '<circle cx="11" cy="11" r="6" stroke="currentColor" stroke-width="2" fill="none"/><path d="M16 16l5 5" stroke="currentColor" stroke-width="2"/>',
  clear: '<rect x="3" y="9" width="18" height="6" rx="2" fill="currentColor"/>',
  thin: '<path d="M6 20V9M12 20V5M18 20v-8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  erase: '<path d="M4 16l8-8 6 6-5 5H8z" fill="currentColor"/><path d="M13 19h7" stroke="currentColor" stroke-width="2"/>',
  defend: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 13h8" stroke="currentColor" stroke-width="2"/>',
  harden: '<path d="M4 11l8-7 8 7v9H4z" fill="currentColor"/><rect x="10" y="14" width="4" height="6" fill="#222"/>',
  tag: '<path d="M12 22s7-7 7-12a7 7 0 0 0-14 0c0 5 7 12 7 12z" fill="currentColor"/><circle cx="12" cy="10" r="2.5" fill="#222"/>',
};
const TOOL_NAMES: Record<Tool, string> = {
  ignite: "Start fire",
  inspect: "Inspect",
  clear: "Fuel break",
  thin: "Thin fuel",
  erase: "Undo paint",
  defend: "Defensible space",
  harden: "Harden home",
  tag: "Add tag",
};
const TOOL_HINTS: Record<Tool, string> = {
  ignite: "Tap the map to start a fire. Drag to look around.",
  inspect: "Tap anywhere to see its fuel, slope and how fast fire would spread there",
  clear: "Drag to cut a fuel break down to bare ground. Right-drag or two fingers to move the view.",
  thin: "Drag to thin fuel (mow, limb, remove brush) to the lightest version of what grows there",
  erase: "Drag to remove fuel breaks and thinning you painted",
  defend: "Tap a building to clear 10 m and thin 30 m around it (Zones 1 and 2)",
  harden: "Tap a building to harden it (ember-resistant vents, Class A roof, clean gutters); tap again to undo",
  tag: "Pick a kind of tag in the panel, then tap the map to place it. Tags stay in this browser.",
};

export function buildUI(app: App, act: Actions): UI {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
  const meta = app.data.meta;
  const body = document.body;

  body.insertAdjacentHTML(
    "beforeend",
    `
<div id="title" class="glass">
  <h1>${meta.region} wildfire simulator</h1>
  <p>${(meta.size_m / 1000).toFixed(0)} km square near Park City, Utah, from real lidar, aerial photos and fuel maps</p>
  <div id="chips"></div>
</div>
<div id="compass" class="glass" title="Wind at the flames, relative to your view">
  <svg viewBox="-30 -30 60 60"><circle r="27" fill="none" stroke="rgba(255,255,255,.15)"/><g id="needle"><path d="M0 -22 L7 6 L0 1 L-7 6 Z" fill="#ff7a2f"/></g><text id="north" y="-17" text-anchor="middle" font-size="9" fill="#aaa">N</text></svg>
  <div class="lbl" id="windlbl"></div>
</div>
<button id="panel-toggle" class="glass">Controls</button>
<aside id="panel" class="glass">
  <section>
    <h2>Fire <span id="clock" class="muted"></span></h2>
    <div class="row">
      <button id="play" class="primary">Pause</button>
      <select id="speed" title="How fast the clock runs">
        <option value="60">1 min per second</option>
        <option value="300">5 min per second</option>
        <option value="900">15 min per second</option>
        <option value="3600">1 hour per second</option>
      </select>
    </div>
    <div class="row">
      <button id="reset">Clear fire</button>
      <button id="replay" title="Run the same fire again with your changes">Replay with my changes</button>
    </div>
    <label class="row small"><input type="checkbox" id="spotting" checked> Embers start spot fires ahead of the front</label>
    <p class="muted small" id="pending"></p>
  </section>
  <section>
    <h2>Results</h2>
    <div class="stat" id="stats"></div>
    <div id="compare"></div>
    <ul id="log"></ul>
  </section>
  <section>
    <h2>Weather <span id="wsrc" class="muted"></span></h2>
    <div class="row">
      <button id="live">Use live weather</button>
      <select id="preset"><option value="">Scenario…</option>${PRESETS.map((p) => `<option value="${p.id}">${p.label}</option>`).join("")}</select>
    </div>
    <label class="row small" id="followrow" style="display:none"><input type="checkbox" id="follow"> Follow the next 48 hours of forecast as the fire burns</label>
    <div id="sliders"></div>
    <p class="muted small" id="moisture"></p>
  </section>
  <section>
    <h2>Protect homes</h2>
    <p class="muted small">Paint fuel breaks or thinning, clear defensible space, harden homes, then press Replay to run the same fire against your plan.</p>
    <div class="slider"><span>Brush size</span><input type="range" id="brush" min="5" max="60" step="5" value="15"><span id="brushv"></span></div>
    <div class="row"><button id="defendall">Defensible space for every home</button></div>
    <div class="row"><button id="hardenall">Harden every home</button><button id="clearplan">Undo all</button></div>
  </section>
  <section>
    <h2>Tags <span class="muted small">private</span></h2>
    <p class="muted small">Mark things the maps don't know about, like propane tanks or woodpiles. Tags stay in this browser: they're never uploaded or added to the site.</p>
    <div id="tagkinds">${(Object.keys(TAG_KINDS) as TagKind[]).map((k) => `<button data-kind="${k}" title="${TAG_KINDS[k].effect}"><span class="dot" style="background:${TAG_KINDS[k].color}">${TAG_KINDS[k].short}</span>${TAG_KINDS[k].label}</button>`).join("")}</div>
    <ul id="taglist"></ul>
    <div class="row"><button id="exporttags">Export</button><button id="importtags">Import</button><input type="file" id="tagfile" accept=".json,application/json" hidden></div>
  </section>
  <section>
    <h2>Map</h2>
    <label class="row small"><input type="checkbox" id="fuelmap"> Show the fuel map</label>
    <div class="legend" id="legend" style="display:none">${FUEL_GROUPS.map((g) => `<i style="background:rgb(${g.color.join(",")})"></i><span>${g.name}</span>`).join("")}<i style="background:#f0ecdc"></i><span>Your fuel breaks</span><i style="background:#78dcc8"></i><span>Your thinning</span></div>
    <div class="row"><button id="flyhome">Reset view</button></div>
  </section>
  <section>
    <h2>About the data</h2>
    <p class="small muted">${Object.values(meta.sources).map((s) => `${s.name} (fetched ${s.fetched})`).join("<br>")}<br>Weather: Open-Meteo.</p>
    <p class="small muted">Fire spread: Rothermel's surface fire model with the 40 Scott and Burgan fuel models, checked against BehavePlus. Spotting, home ignition and wind over terrain are simplified. This is a learning tool, not a forecast: follow official evacuation orders.</p>
  </section>
</aside>
<div id="toolbar" class="glass">${(Object.keys(ICONS) as Tool[]).map((t) => `<button data-tool="${t}"><svg viewBox="0 0 24 24">${ICONS[t]}</svg>${TOOL_NAMES[t]}</button>`).join("")}</div>
<div id="hint" class="glass"></div>
<div id="popup" class="glass" style="display:none"></div>
`,
  );

  // Panel toggle on phones.
  $("#panel-toggle").onclick = () => $("#panel").classList.toggle("open");

  // Tools.
  document.querySelectorAll<HTMLButtonElement>("#toolbar button").forEach((b) => (b.onclick = () => act.setTool(b.dataset.tool as Tool)));

  // Fire controls.
  $("#play").onclick = () => act.play();
  const speed = $<HTMLSelectElement>("#speed");
  speed.value = String(app.speed);
  speed.onchange = () => act.setSpeed(Number(speed.value));
  $("#reset").onclick = () => act.reset();
  $("#replay").onclick = () => act.replay();
  $<HTMLInputElement>("#spotting").onchange = (e) => act.setSpotting((e.target as HTMLInputElement).checked);

  // Weather.
  const sliders: { key: keyof Weather; label: string; min: number; max: number; step: number; to: (v: number) => number; from: (v: number) => number; unit: (v: number) => string }[] = [
    { key: "windSpeed", label: "Wind", min: 0, max: 60, step: 1, to: mph, from: (v) => v / 2.23694, unit: (v) => `${fmt(v)} mph` },
    { key: "windGust", label: "Gusts", min: 0, max: 80, step: 1, to: mph, from: (v) => v / 2.23694, unit: (v) => `${fmt(v)} mph` },
    { key: "windFromDeg", label: "Wind from", min: 0, max: 359, step: 5, to: (v) => v, from: (v) => v, unit: (v) => `${compassName(v)} ${fmt(v)}°` },
    { key: "tempC", label: "Temperature", min: 0, max: 110, step: 1, to: toF, from: (v) => ((v - 32) * 5) / 9, unit: (v) => `${fmt(v)}°F` },
    { key: "rh", label: "Humidity", min: 2, max: 100, step: 1, to: (v) => v, from: (v) => v, unit: (v) => `${fmt(v)}%` },
    { key: "liveHerb", label: "Grass greenness", min: 30, max: 200, step: 5, to: (v) => v, from: (v) => v, unit: (v) => (v <= 35 ? "cured" : `${fmt(v)}%`) },
    { key: "liveWoody", label: "Shrub moisture", min: 60, max: 200, step: 5, to: (v) => v, from: (v) => v, unit: (v) => `${fmt(v)}%` },
  ];
  $("#sliders").innerHTML = sliders
    .map((s) => `<label class="slider"><span>${s.label}</span><input type="range" data-key="${s.key}" min="${s.min}" max="${s.max}" step="${s.step}"><span data-val="${s.key}"></span></label>`)
    .join("");
  document.querySelectorAll<HTMLInputElement>("#sliders input").forEach((inp) => {
    const s = sliders.find((x) => x.key === inp.dataset.key)!;
    inp.oninput = () => {
      act.setWeather({ [s.key]: s.from(Number(inp.value)) } as Partial<Weather>, "custom");
      if (s.key === "windSpeed" && app.weather.windGust < app.weather.windSpeed) act.setWeather({ windGust: app.weather.windSpeed }, "custom");
    };
  });
  $("#live").onclick = () => void act.live();
  const preset = $<HTMLSelectElement>("#preset");
  preset.onchange = () => {
    const p = PRESETS.find((x) => x.id === preset.value);
    if (p) {
      app.presetId = p.id;
      act.setWeather({ ...p.weather }, "preset");
    }
  };
  $<HTMLInputElement>("#follow").onchange = (e) => act.setFollow((e.target as HTMLInputElement).checked);

  // Protect homes.
  const brush = $<HTMLInputElement>("#brush");
  brush.value = String(app.brushRadius);
  brush.oninput = () => {
    act.setBrush(Number(brush.value));
    $("#brushv").textContent = `${fmt(feet(Number(brush.value)))} ft`;
  };
  $("#brushv").textContent = `${fmt(feet(app.brushRadius))} ft`;
  $("#defendall").onclick = () => act.defendAll();
  $("#hardenall").onclick = () => act.hardenAll();
  $("#clearplan").onclick = () => act.clearPlan();

  // Tags.
  document.querySelectorAll<HTMLButtonElement>("#tagkinds button").forEach(
    (b) =>
      (b.onclick = () => {
        act.setTagKind(b.dataset.kind as TagKind);
        act.setTool("tag");
      }),
  );
  $("#exporttags").onclick = () => exportTags(app.tags, meta.region);
  $("#importtags").onclick = () => $<HTMLInputElement>("#tagfile").click();
  $<HTMLInputElement>("#tagfile").onchange = async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const incoming = validTags(JSON.parse(await f.text()));
      const ids = new Set(app.tags.map((t) => t.id));
      app.tags.push(...incoming.filter((t) => !ids.has(t.id)));
      act.tagsChanged();
      hint(`Imported ${incoming.length} tags`);
    } catch {
      hint("That file isn't a canyon-sim tags file");
    }
    (e.target as HTMLInputElement).value = "";
  };

  // Map.
  $<HTMLInputElement>("#fuelmap").onchange = (e) => {
    const on = (e.target as HTMLInputElement).checked;
    act.setOverlay(on ? "fuel" : "none");
    $("#legend").style.display = on ? "grid" : "none";
  };
  $("#flyhome").onclick = () => act.flyHome();

  let hintTimer = 0;
  const hint = (text: string) => {
    const h = $("#hint");
    h.textContent = text;
    h.style.display = "block";
    clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => (h.style.display = "none"), 4500);
  };

  const renderTags = () => {
    const list = $("#taglist");
    list.innerHTML = app.tags.length
      ? app.tags
          .map((t: Tag, i: number) => `<li><span class="dot" style="background:${TAG_KINDS[t.kind].color}">${TAG_KINDS[t.kind].short}</span><span>${escapeHtml(t.note || TAG_KINDS[t.kind].label)}</span><button data-del="${i}">Remove</button></li>`)
          .join("")
      : '<li><span class="muted">No tags yet</span></li>';
    list.querySelectorAll<HTMLButtonElement>("button[data-del]").forEach(
      (b) =>
        (b.onclick = () => {
          app.tags.splice(Number(b.dataset.del), 1);
          act.tagsChanged();
        }),
    );
  };

  const refresh = () => {
    document.querySelectorAll<HTMLButtonElement>("#toolbar button").forEach((b) => b.classList.toggle("on", b.dataset.tool === app.tool));
    document.querySelectorAll<HTMLButtonElement>("#tagkinds button").forEach((b) => b.classList.toggle("on", app.tool === "tag" && b.dataset.kind === app.tagKind));
    $("#play").textContent = app.running ? "Pause" : app.started ? "Resume" : "Pause";
    ($("#play") as HTMLButtonElement).disabled = !app.started;
    ($("#replay") as HTMLButtonElement).disabled = !app.ignitions.length;
    $("#pending").textContent = app.pendingTags ? "Tag changes apply when you clear the fire or press Replay." : "";
    const w = app.weather;
    document.querySelectorAll<HTMLInputElement>("#sliders input").forEach((inp) => {
      const s = sliders.find((x) => x.key === inp.dataset.key)!;
      const v = s.to(w[s.key]);
      inp.value = String(Math.round(v / s.step) * s.step);
      document.querySelector(`[data-val="${s.key}"]`)!.textContent = s.unit(v);
    });
    $("#wsrc").textContent = app.weatherSource === "live" ? `live, ${app.forecast?.fetched.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : app.weatherSource === "preset" ? (PRESETS.find((p) => p.id === app.presetId)?.label ?? "") : "your settings";
    preset.value = app.weatherSource === "preset" ? app.presetId : "";
    $("#followrow").style.display = app.forecast ? "flex" : "none";
    const dm = deadMoisture(w);
    $("#moisture").textContent =
      w.snowDepth > 0.02
        ? `Snow on the ground (${fmt(w.snowDepth * 39.37)} in): fire won't spread. Pick a scenario to see a fire season day.`
        : `Fine dead fuel moisture ${fmt(dm.d1 * 100)}%${dm.d1 < 0.06 ? ": very dry, fire spreads easily" : dm.d1 > 0.15 ? ": damp, fire struggles" : ""}`;
    $("#hint").style.display = "block";
    $("#hint").textContent = TOOL_HINTS[app.tool];
    clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => ($("#hint").style.display = "none"), 6000);
    renderTags();
  };

  const frame = (f: Frame) => {
    const s = f.stats;
    $("#clock").textContent = app.started ? clockText(f.t) : "";
    const chips: string[] = [];
    if (app.started) {
      chips.push(`<span class="chip">${clockText(f.t)}</span>`);
      chips.push(`<span class="chip"><b>${fmt(acres(s.burnedHa))}</b> acres</span>`);
      chips.push(`<span class="chip ${s.homesLost ? "bad" : "good"}"><b>${s.homesLost}</b> of ${s.homesTotal} homes lost</span>`);
      if (s.homesThreatened) chips.push(`<span class="chip warn"><b>${s.homesThreatened}</b> threatened</span>`);
    } else {
      chips.push(`<span class="chip">Tap the map to start a fire</span>`);
    }
    $("#chips").innerHTML = chips.join("");
    $("#stats").innerHTML = `
      <span>Area burned</span><b>${fmt(acres(s.burnedHa))} acres</b>
      <span>Homes lost</span><b>${s.homesLost} of ${s.homesTotal}</b>
      <span>Homes in flames' reach now</span><b>${s.homesThreatened}</b>
      <span>Spot fires from embers</span><b>${s.spotFires}</b>
      <span>Fastest spread now</span><b>${fmt(mph(s.headRosMs), 2)} mph</b>
      <span>Tallest flames now</span><b>${fmt(feet(s.maxFlameM))} ft</b>`;
    if (app.previousRun) {
      const p = app.previousRun;
      $("#compare").innerHTML = `<div class="compare">Before your changes: ${fmt(acres(p.burnedHa))} acres, ${p.homesLost} homes lost.<br>This run so far: ${fmt(acres(s.burnedHa))} acres, ${s.homesLost} homes lost.</div>`;
    } else $("#compare").innerHTML = "";
    if (f.events.length) {
      const log = $("#log");
      for (const ev of f.events) log.insertAdjacentHTML("afterbegin", `<li><b>${clockText(ev.t)}</b>${escapeHtml(ev.text)}</li>`);
      while (log.children.length > 60) log.lastChild!.remove();
    }
    if (!app.started) $("#log").innerHTML = "";
    if (!f.running && app.running) app.running = false;
    $("#play").textContent = app.running ? "Pause" : "Resume";
  };

  const inspect = (x: number, y: number, m: Inspect, building: number) => {
    const p = $("#popup");
    const i = m.info;
    const b = building >= 0 ? app.data.features.buildings[building] : null;
    p.innerHTML = `<button class="close">×</button>
      <h3>${b ? "Building" : fuelName(i.fuel)}</h3>
      <div class="stat">
        ${b ? `<span>Footprint</span><b>${fmt(b.area * 10.764)} sq ft</b><span>Hardened</span><b>${app.plan.hardened.has(building) ? "yes" : "no"}</b><span>Ground fuel</span><b>${fuelName(i.fuel).split(" (")[0]}</b>` : ""}
        <span>Slope</span><b>${fmt(i.slopePct)}% facing ${compassName((i.upslopeDeg + 180) % 360)}</b>
        <span>Tree cover</span><b>${i.canopyCover}%</b>
        <span>Wind at the flames</span><b>${fmt(i.windFactor * 100)}% of open wind</b>
        <span>Head fire spread here</span><b>${i.headRos > 0 ? `${fmt(mph(i.headRos), 2)} mph toward ${compassName(i.headDirDeg)}` : "won't spread"}</b>
        <span>Flame length</span><b>${fmt(feet(i.flameM))} ft</b>
      </div>`;
    p.style.display = "block";
    p.style.left = `${Math.min(innerWidth - 290, x + 12)}px`;
    p.style.top = `${Math.min(innerHeight - 220, y + 12)}px`;
    p.querySelector<HTMLButtonElement>(".close")!.onclick = () => (p.style.display = "none");
  };

  const needle = $("#needle");
  const north = $("#north");
  const compass = (camera: THREE.Camera, wind: { speed: number; toward: number }) => {
    // Camera heading: direction it looks, as a map angle.
    const e = camera.matrixWorld.elements;
    const fx = -e[8], fz = -e[10];
    const heading = Math.atan2(-fz, fx); // map angle (east = 0, north = pi/2)
    // SVG rotates clockwise; map angles run counter-clockwise.
    needle.setAttribute("transform", `rotate(${((heading - wind.toward) * 180) / Math.PI})`);
    north.setAttribute("transform", `rotate(${((heading - Math.PI / 2) * 180) / Math.PI})`);
    $("#windlbl").innerHTML = `Wind ${fmt(mph(app.weather.windSpeed))} mph<br>from ${compassName(app.weather.windFromDeg)}`;
  };

  refresh();
  return { refresh, frame, hint, inspect, compass };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
