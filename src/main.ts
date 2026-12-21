import "./style.css";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

import { loadMap, type MapData } from "./map/data.ts";
import { createTerrain, type Terrain } from "./scene/terrain.ts";
import { createBuildings, type Buildings } from "./scene/buildings.ts";
import { createParticles, type Particles } from "./scene/particles.ts";
import { buildUI, type UI } from "./ui/panel.ts";
import { fuelColor } from "./ui/legend.ts";
import {
  compose, buildingCells, cellOf, cellCenter, defensibleSpace, paintTreatment,
  TREAT_CLEARED, TREAT_THINNED, TREAT_NONE, TAG_KINDS, type Plan, type Tag, type TagKind, type Scenario,
} from "./map/scenario.ts";
import { loadPlan, savePlan, loadTags, saveTags } from "./map/storage.ts";
import { PRESETS, type Weather } from "./fire/weather.ts";
import type { Frame, Inspect, ToWorker } from "./fire/worker.ts";
import { fetchForecast, weatherAt, type Forecast } from "./weather/openmeteo.ts";

export type Tool = "ignite" | "inspect" | "clear" | "thin" | "erase" | "defend" | "harden" | "tag";

export interface App {
  data: MapData;
  plan: Plan;
  tags: Tag[];
  weather: Weather;
  weatherSource: "preset" | "live" | "custom";
  presetId: string;
  forecast: Forecast | null;
  followForecast: boolean;
  running: boolean;
  speed: number;
  spotting: boolean;
  tool: Tool;
  tagKind: TagKind;
  brushRadius: number;
  overlay: "none" | "fuel";
  started: boolean;
  /** Fire starts so a run can be replayed with changes: sim time and cell. */
  ignitions: { t: number; col: number; row: number }[];
  lastFrame: Frame | null;
  previousRun: Frame["stats"] | null;
  pendingTags: boolean;
  /** Wall clock time the sim's t = 0 stands for (used to follow the forecast). */
  startDate: Date;
}

async function main() {
  const loadingWhat = document.getElementById("loading-what")!;
  let data: MapData;
  try {
    data = await loadMap((w) => (loadingWhat.textContent = `Fetching ${w}`));
  } catch (e) {
    loadingWhat.textContent = `Couldn't load the map: ${(e as Error).message}`;
    return;
  }
  const N = data.meta.grid.px;
  const S = data.meta.size_m;
  const cell = data.meta.grid.cell_m;
  // ?quality=low draws a coarser mesh and smaller shadows (phones do this on their own).
  const quality = new URLSearchParams(location.search).get("quality");
  const mobile = quality === "low" || (quality !== "high" && (Math.min(innerWidth, innerHeight) < 700 || /Mobi|Android/i.test(navigator.userAgent)));

  // ---------------------------------------------------------------- renderer, camera, sky
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById("app")!.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 5, 60000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 60;
  controls.maxDistance = 14000;
  controls.screenSpacePanning = false;

  // The canyon sits like a museum piece: a lit tile of terrain on a deep gradient backdrop.
  const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(52), THREE.MathUtils.degToRad(215));
  const bg = document.createElement("canvas");
  bg.width = 16;
  bg.height = 512;
  const bgc = bg.getContext("2d")!;
  const grad = bgc.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#1b2433");
  grad.addColorStop(0.55, "#3a4656");
  grad.addColorStop(1, "#141518");
  bgc.fillStyle = grad;
  bgc.fillRect(0, 0, 16, 512);
  const bgTex = new THREE.CanvasTexture(bg);
  bgTex.colorSpace = THREE.SRGBColorSpace;
  scene.background = bgTex;

  const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5a4a3a, 1.1);
  scene.add(hemi);
  const light = new THREE.DirectionalLight(0xfff1dd, 2.6);
  light.position.copy(sun).multiplyScalar(8000);
  light.castShadow = true;
  light.shadow.mapSize.set(mobile ? 2048 : 4096, mobile ? 2048 : 4096);
  const sc = light.shadow.camera;
  sc.left = sc.bottom = -S * 0.72;
  sc.right = sc.top = S * 0.72;
  sc.near = 100;
  sc.far = 20000;
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 1.5;
  scene.add(light, light.target);

  // ---------------------------------------------------------------- the canyon
  const terrain: Terrain = createTerrain(data, mobile ? 511 : 1023);
  scene.add(terrain.mesh);
  scene.add(createTileSides(terrain, S));
  const buildings: Buildings = createBuildings(data, terrain);
  if (buildings.mesh) scene.add(buildings.mesh);
  const toWorld = (col: number, row: number) => {
    const x = (col + 0.5) * cell - S / 2, z = (row + 0.5) * cell - S / 2;
    return new THREE.Vector3(x, terrain.heightAt(x, z), z);
  };
  const particles: Particles = createParticles(toWorld);
  scene.add(particles.group);
  const tagGroup = new THREE.Group();
  scene.add(tagGroup);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.8, 0.5, 1.0);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const center = new THREE.Vector3(0, terrain.heightAt(0, 0), 0);
  const home = new THREE.Vector3(-1900, center.y + 3600, 4300);
  camera.position.copy(home);
  controls.target.copy(center);
  controls.update();

  // ---------------------------------------------------------------- state
  const footprints = buildingCells(data);
  const app: App = {
    data,
    plan: loadPlan(N * N),
    tags: loadTags(),
    weather: { ...PRESETS[1].weather },
    weatherSource: "preset",
    presetId: PRESETS[1].id,
    forecast: null,
    followForecast: false,
    running: false,
    speed: 300,
    spotting: true,
    tool: "ignite",
    tagKind: "propane",
    brushRadius: 15,
    overlay: "none",
    started: false,
    ignitions: [],
    lastFrame: null,
    previousRun: null,
    pendingTags: false,
    startDate: new Date(),
  };
  let scenario: Scenario = compose(data, app.plan, app.tags, footprints);

  const worker = new Worker(new URL("./fire/worker.ts", import.meta.url), { type: "module" });
  const send = (m: ToWorker, transfer: Transferable[] = []) => worker.postMessage(m, transfer);

  const elev = new Float32Array(N * N);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const [x, y] = cellCenter(data, c, r);
    elev[r * N + c] = terrain.heightAt(x - S / 2, S / 2 - y) + terrain.base;
  }

  const resetSim = (replay: boolean) => {
    scenario = compose(data, app.plan, app.tags, footprints);
    app.pendingTags = false;
    if (replay && app.lastFrame) app.previousRun = app.lastFrame.stats;
    if (!replay) app.ignitions = [];
    send({
      type: "init",
      input: {
        n: N, cell, elev, fuel: scenario.fuel, canopyCover: data.canopyCover, canopyHeight: data.canopyHeight,
        structures: scenario.structures, hazards: scenario.hazards, seed: 1234,
      },
      weather: currentWeather(0),
    });
    send({ type: "spotting", on: app.spotting });
    particles.clear();
    replayed = 0;
    if (!replay) {
      app.started = false;
      app.running = false;
      send({ type: "run", running: false, speed: app.speed });
    } else {
      app.running = true;
      send({ type: "run", running: true, speed: app.speed });
    }
    paintOverlay();
    drawTags();
    ui.refresh();
  };
  let replayed = 0;

  const currentWeather = (t: number): Weather => {
    if (app.weatherSource === "live" && app.forecast && app.followForecast) {
      const w = weatherAt(app.forecast, new Date(app.startDate.getTime() + t * 1000));
      return { ...app.weather, ...w };
    }
    return app.weather;
  };
  const pushWeather = () => {
    send({ type: "weather", weather: currentWeather(app.lastFrame?.t ?? 0) });
    terrain.uniforms.uSnow.value = Math.min(1, app.weather.snowDepth / 0.15);
    ui.refresh();
  };

  // ---------------------------------------------------------------- overlay (fuel map, treatments)
  const paintOverlay = () => {
    const out = terrain.overlayTex.image.data as Uint8Array;
    for (let i = 0; i < N * N; i++) {
      const o = 4 * i;
      const t = app.plan.treat[i];
      if (app.overlay === "fuel") {
        const [r, g, b] = fuelColor(scenario.fuel[i]);
        out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 170;
      } else {
        out[o + 3] = 0;
      }
      if (t === TREAT_CLEARED) { out[o] = 240; out[o + 1] = 236; out[o + 2] = 220; out[o + 3] = 120; }
      else if (t === TREAT_THINNED) { out[o] = 120; out[o + 1] = 220; out[o + 2] = 200; out[o + 3] = 95; }
    }
    terrain.overlayTex.needsUpdate = true;
    terrain.uniforms.uOverlay.value = 1;
  };

  const applyFuel = () => {
    scenario = compose(data, app.plan, app.tags, footprints);
    savePlan(app.plan);
    paintOverlay();
    send({ type: "fuel", fuel: scenario.fuel });
  };

  // ---------------------------------------------------------------- tags
  const tagSprite = (kind: TagKind) => {
    const k = TAG_KINDS[kind];
    const cv = document.createElement("canvas");
    cv.width = cv.height = 64;
    const g = cv.getContext("2d")!;
    g.fillStyle = k.color;
    g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.fill();
    g.lineWidth = 5; g.strokeStyle = "rgba(255,255,255,0.9)"; g.stroke();
    g.fillStyle = "#111"; g.font = "bold 28px system-ui"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(k.short, 32, 34);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false });
  };
  const tagMats = new Map<TagKind, THREE.SpriteMaterial>();
  const drawTags = () => {
    tagGroup.clear();
    for (const t of app.tags) {
      if (!tagMats.has(t.kind)) tagMats.set(t.kind, tagSprite(t.kind));
      const s = new THREE.Sprite(tagMats.get(t.kind));
      const x = t.x - S / 2, z = S / 2 - t.y;
      s.position.set(x, terrain.heightAt(x, z) + 12, z);
      s.scale.setScalar(0.035);
      s.renderOrder = 10;
      tagGroup.add(s);
    }
  };

  // ---------------------------------------------------------------- picking
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pickGround = (clientX: number, clientY: number): THREE.Vector3 | null => {
    ndc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    const above = (p: THREE.Vector3) => p.y - terrain.heightAt(p.x, p.z);
    let t0 = 0, step = 20;
    const p = new THREE.Vector3();
    for (let t = 0; t < 40000; t += step) {
      p.copy(o).addScaledVector(d, t);
      if (Math.abs(p.x) > S / 2 || Math.abs(p.z) > S / 2) {
        if (t > 0 && (Math.abs(p.x) > S || Math.abs(p.z) > S)) break;
        t0 = t;
        continue;
      }
      if (above(p) < 0) {
        let a = t0, b = t;
        for (let k = 0; k < 24; k++) {
          const m = (a + b) / 2;
          p.copy(o).addScaledVector(d, m);
          if (above(p) < 0) b = m; else a = m;
        }
        p.copy(o).addScaledVector(d, b);
        return p;
      }
      t0 = t;
      step = Math.max(4, Math.min(60, above(p) * 0.5));
    }
    return null;
  };
  const toLocal = (p: THREE.Vector3) => [p.x + S / 2, S / 2 - p.z] as [number, number];

  // ---------------------------------------------------------------- pointer tools
  const brushTools: Tool[] = ["clear", "thin", "erase"];
  let down: { x: number; y: number; painting: boolean } | null = null;
  const el = renderer.domElement;
  el.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY, painting: false };
    if (brushTools.includes(app.tool) && e.button === 0) {
      down.painting = true;
      controls.enabled = false;
      paintAt(e.clientX, e.clientY);
    }
  });
  el.addEventListener("pointermove", (e) => {
    const brush = brushTools.includes(app.tool);
    const p = brush ? pickGround(e.clientX, e.clientY) : null;
    terrain.uniforms.uBrush.value.set(p?.x ?? 0, p?.z ?? 0, 0, p ? app.brushRadius : 0);
    if (down?.painting) paintAt(e.clientX, e.clientY);
  });
  addEventListener("pointerup", (e: PointerEvent) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (down.painting) {
      controls.enabled = true;
      applyFuel();
    } else if (moved < 6 && e.target === el) {
      click(e.clientX, e.clientY);
    }
    down = null;
  });
  el.addEventListener("pointerleave", () => terrain.uniforms.uBrush.value.setW(0));

  const paintAt = (cx: number, cy: number) => {
    const p = pickGround(cx, cy);
    if (!p) return;
    const [x, y] = toLocal(p);
    const v = app.tool === "clear" ? TREAT_CLEARED : app.tool === "thin" ? TREAT_THINNED : TREAT_NONE;
    paintTreatment(data, app.plan, x, y, app.brushRadius, v);
    scenario = compose(data, app.plan, app.tags, footprints);
    paintOverlay();
  };

  const click = (cx: number, cy: number) => {
    const p = pickGround(cx, cy);
    if (!p) return;
    const [x, y] = toLocal(p);
    const [col, row] = cellOf(data, x, y);
    switch (app.tool) {
      case "ignite": {
        send({ type: "ignite", col, row });
        app.ignitions.push({ t: app.lastFrame?.t ?? 0, col, row });
        if (!app.started) {
          app.started = true;
          app.startDate = new Date();
          app.running = true;
          send({ type: "run", running: true, speed: app.speed });
        }
        ui.refresh();
        break;
      }
      case "inspect":
        pendingInspect = { x: cx, y: cy, building: buildings.pick(p.x, p.z) };
        send({ type: "inspect", col, row });
        break;
      case "defend":
      case "harden": {
        const k = buildings.pick(p.x, p.z);
        if (k < 0) {
          ui.hint("Tap right on a building");
          return;
        }
        if (app.tool === "defend") {
          defensibleSpace(data, app.plan, footprints[k]);
          applyFuel();
          ui.hint("Cleared 10 m and thinned 30 m around that building");
        } else {
          const on = !app.plan.hardened.has(k);
          if (on) app.plan.hardened.add(k); else app.plan.hardened.delete(k);
          savePlan(app.plan);
          send({ type: "hardened", index: k, on });
          buildings.setStates(app.lastFrame?.structState ?? new Uint8Array(), app.plan.hardened, clock.getElapsed());
          ui.hint(on ? "Hardened: ember-resistant vents, Class A roof, clean gutters" : "No longer hardened");
        }
        break;
      }
      case "tag": {
        const note = TAG_KINDS[app.tagKind].label;
        app.tags.push({ id: crypto.randomUUID(), kind: app.tagKind, x, y, note, created: new Date().toISOString() });
        saveTags(app.tags);
        drawTags();
        if (app.started) app.pendingTags = true;
        else resetSim(false);
        ui.refresh();
        break;
      }
      default:
        break;
    }
  };
  let pendingInspect: { x: number; y: number; building: number } | null = null;

  // ---------------------------------------------------------------- worker messages
  let lastHazard: Uint8Array = new Uint8Array();
  worker.onmessage = (e: MessageEvent<Frame | Inspect>) => {
    const m = e.data;
    if (m.type === "inspect") {
      if (pendingInspect) ui.inspect(pendingInspect.x, pendingInspect.y, m, pendingInspect.building);
      pendingInspect = null;
      return;
    }
    app.lastFrame = m;
    (terrain.fireTex.image.data as Uint8Array).set(m.paint);
    terrain.fireTex.needsUpdate = true;
    flames = m.flames;
    wind = m.wind;
    buildings.setStates(m.structState.subarray(0, data.features.buildings.length), app.plan.hardened, clock.getElapsed());
    m.hazardState.forEach((s, k) => {
      if (s === 2 && lastHazard[k] !== 2) {
        const h = scenario.hazards[k];
        if (h) {
          const w = toWorld(h.col, h.row);
          particles.burst(w.x, w.y + 3, w.z);
        }
      }
    });
    lastHazard = m.hazardState;
    // Replays: light later fire starts at the times they were first lit.
    while (replayed < app.ignitions.length && app.ignitions[replayed].t <= m.t + 1e-6) {
      const ig = app.ignitions[replayed++];
      send({ type: "ignite", col: ig.col, row: ig.row });
    }
    // Follow the forecast as the sim clock runs.
    if (app.weatherSource === "live" && app.followForecast && app.forecast) {
      const hour = Math.floor(m.t / 600);
      if (hour !== lastWeatherSlot) {
        lastWeatherSlot = hour;
        send({ type: "weather", weather: currentWeather(m.t) });
      }
    }
    ui.frame(m);
  };
  let lastWeatherSlot = -1;
  let flames: Float32Array = new Float32Array();
  let wind = { speed: 0, toward: 0 };

  // ---------------------------------------------------------------- UI
  const ui: UI = buildUI(app, {
    setTool(t) {
      app.tool = t;
      terrain.uniforms.uBrush.value.setW(0);
      terrain.uniforms.uBrushColor.value.set(t === "clear" ? 0xffffff : t === "thin" ? 0x6fe3cf : 0xff6b6b);
      controls.mouseButtons.LEFT = brushTools.includes(t) ? (null as unknown as THREE.MOUSE) : THREE.MOUSE.ROTATE;
      ui.refresh();
    },
    play() {
      app.running = !app.running;
      send({ type: "run", running: app.running, speed: app.speed });
      ui.refresh();
    },
    setSpeed(s) {
      app.speed = s;
      send({ type: "run", running: app.running, speed: s });
    },
    reset() {
      resetSim(false);
    },
    replay() {
      if (!app.ignitions.length) return;
      resetSim(true);
    },
    setWeather(w, source) {
      app.weather = { ...app.weather, ...w };
      app.weatherSource = source;
      pushWeather();
    },
    async live() {
      try {
        ui.hint("Getting today's weather for the canyon…");
        app.forecast = await fetchForecast(data.meta.center.lat, data.meta.center.lon);
        app.weather = { ...app.weather, ...app.forecast.now };
        app.weatherSource = "live";
        pushWeather();
        ui.hint(app.weather.snowDepth > 0.02 ? "Live weather loaded. There's snow on the ground, so fire won't spread" : "Live weather loaded");
      } catch (e) {
        ui.hint(`Couldn't get live weather: ${(e as Error).message}`);
      }
    },
    setFollow(on) {
      app.followForecast = on;
      pushWeather();
    },
    setSpotting(on) {
      app.spotting = on;
      send({ type: "spotting", on });
    },
    setOverlay(o) {
      app.overlay = o;
      paintOverlay();
    },
    setBrush(r) {
      app.brushRadius = r;
    },
    setTagKind(k) {
      app.tagKind = k;
    },
    tagsChanged() {
      saveTags(app.tags);
      drawTags();
      if (app.started) app.pendingTags = true;
      else resetSim(false);
      ui.refresh();
    },
    clearPlan() {
      app.plan.treat.fill(0);
      app.plan.hardened.clear();
      applyFuel();
      buildings.setStates(app.lastFrame?.structState ?? new Uint8Array(), app.plan.hardened, clock.getElapsed());
      ui.refresh();
    },
    defendAll() {
      scenario.structures.forEach((s, k) => {
        if (s.kind === "home" && scenario.buildingOfStructure[k] >= 0) defensibleSpace(data, app.plan, footprints[scenario.buildingOfStructure[k]]);
      });
      applyFuel();
    },
    hardenAll() {
      scenario.structures.forEach((s, k) => {
        const b = scenario.buildingOfStructure[k];
        if (s.kind === "home" && b >= 0) {
          app.plan.hardened.add(b);
          send({ type: "hardened", index: k, on: true });
        }
      });
      savePlan(app.plan);
      buildings.setStates(app.lastFrame?.structState ?? new Uint8Array(), app.plan.hardened, clock.getElapsed());
    },
    flyHome() {
      camera.position.copy(home);
      controls.target.copy(center);
    },
  });

  resetSim(false);
  pushWeather();

  // Hooks for scripted runs (scripts/screenshots.mjs) and for poking at the sim from the browser console.
  Object.assign(window, {
    canyon: {
      igniteAt(x: number, y: number) {
        const [col, row] = cellOf(data, x, y);
        app.tool = "ignite";
        const [lx, ly] = cellCenter(data, col, row);
        const v = new THREE.Vector3(lx - S / 2, 0, S / 2 - ly);
        v.y = terrain.heightAt(v.x, v.z);
        v.project(camera);
        click(((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight);
      },
      view(px: number, py: number, pz: number, tx: number, ty: number, tz: number) {
        camera.position.set(px, py, pz);
        controls.target.set(tx, ty, tz);
        controls.update();
      },
      app,
    },
  });

  // ---------------------------------------------------------------- loop
  const clock = new THREE.Timer();
  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
  });
  renderer.setAnimationLoop(() => {
    clock.update();
    const dt = Math.min(0.05, clock.getDelta());
    terrain.uniforms.uTime.value = clock.getElapsed();
    particles.update(dt, flames, wind, app.running);
    controls.update();
    // Keep the camera above ground.
    const gy = terrain.heightAt(camera.position.x, camera.position.z);
    if (camera.position.y < gy + 25) camera.position.y = gy + 25;
    ui.compass(camera, wind);
    composer.render();
  });
  document.getElementById("loading")!.classList.add("done");
}

/** Walls down the four edges of the map so it reads as a solid block of ground. */
function createTileSides(terrain: Terrain, S: number): THREE.Mesh {
  const bottom = -140;
  const steps = 256;
  const pos: number[] = [];
  const col: number[] = [];
  const edges: [number, number, number, number][] = [
    [-S / 2, -S / 2, S / 2, -S / 2],
    [S / 2, -S / 2, S / 2, S / 2],
    [S / 2, S / 2, -S / 2, S / 2],
    [-S / 2, S / 2, -S / 2, -S / 2],
  ];
  for (const [x0, z0, x1, z1] of edges) {
    for (let i = 0; i < steps; i++) {
      const a = i / steps, b = (i + 1) / steps;
      const xa = x0 + (x1 - x0) * a, za = z0 + (z1 - z0) * a;
      const xb = x0 + (x1 - x0) * b, zb = z0 + (z1 - z0) * b;
      const ya = terrain.heightAt(xa, za), yb = terrain.heightAt(xb, zb);
      pos.push(xa, ya, za, xa, bottom, za, xb, yb, zb, xb, yb, zb, xa, bottom, za, xb, bottom, zb);
      const top = [0.36, 0.3, 0.24], low = [0.1, 0.085, 0.07];
      col.push(...top, ...low, ...top, ...top, ...low, ...low);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }));
}

main();
