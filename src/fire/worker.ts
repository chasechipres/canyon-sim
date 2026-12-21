// Runs the fire simulation off the main thread and sends a picture of it about 15 times a second.
/// <reference lib="webworker" />
import { FireSim, type SimInput } from "./sim.ts";
import type { Weather } from "./weather.ts";

export type ToWorker =
  | { type: "init"; input: SimInput; weather: Weather }
  | { type: "weather"; weather: Weather }
  | { type: "ignite"; col: number; row: number }
  | { type: "run"; running: boolean; speed: number }
  | { type: "spotting"; on: boolean }
  | { type: "fuel"; fuel: Uint8Array }
  | { type: "hardened"; index: number; on: boolean }
  | { type: "inspect"; col: number; row: number };

export interface Inspect {
  type: "inspect";
  col: number;
  row: number;
  info: ReturnType<FireSim["inspect"]>;
}

export interface Frame {
  type: "frame";
  t: number;
  running: boolean;
  paint: Uint8Array;
  structState: Uint8Array;
  hazardState: Uint8Array;
  stats: ReturnType<FireSim["stats"]>;
  events: FireSim["events"];
  /** Flaming cells to draw flames and smoke from: col, row, intensity kW/m, repeated. */
  flames: Float32Array;
  wind: { speed: number; toward: number };
}

let sim: FireSim | null = null;
let running = false;
let speed = 60;
let sentEvents = 0;
let last = performance.now();
let spotting = true;

function frame() {
  if (!sim) return;
  const paint = new Uint8Array(sim.n * sim.n * 4);
  sim.paint(paint);
  const fl = sim.flamingCells();
  const stride = Math.max(1, Math.ceil(fl.length / 900));
  const flames = new Float32Array(Math.ceil(fl.length / stride) * 3);
  for (let k = 0, o = 0; k < fl.length; k += stride, o += 3) {
    const i = fl[k];
    flames[o] = i % sim.n;
    flames[o + 1] = Math.floor(i / sim.n);
    flames[o + 2] = sim.intensity[i];
  }
  const msg: Frame = {
    type: "frame",
    t: sim.t,
    running,
    paint,
    structState: sim.structState.slice(),
    hazardState: Uint8Array.from(sim.hazards.map((h) => h.state)),
    stats: sim.stats(),
    events: sim.events.slice(sentEvents),
    flames,
    wind: sim.windAt20ft(),
  };
  sentEvents = sim.events.length;
  postMessage(msg, [paint.buffer, flames.buffer]);
}

setInterval(() => {
  const now = performance.now();
  const real = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (!sim) return;
  if (running) {
    const t0 = performance.now();
    sim.advance(real * speed);
    // If a huge fire can't keep up, the clock just runs slower than asked rather than freezing.
    if (performance.now() - t0 > 120) speed = Math.max(10, speed * 0.8);
  }
  frame();
}, 66);

onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  switch (m.type) {
    case "init":
      sim = new FireSim(m.input);
      sim.spotting = spotting;
      sim.setWeather(m.weather, false);
      sentEvents = 0;
      frame();
      break;
    case "weather":
      sim?.setWeather(m.weather);
      break;
    case "ignite":
      sim?.ignite(m.col, m.row);
      break;
    case "run":
      running = m.running;
      speed = m.speed;
      break;
    case "fuel":
      sim?.setFuel(m.fuel);
      break;
    case "hardened":
      if (sim?.structures[m.index]) sim.structures[m.index].hardened = m.on;
      break;
    case "inspect":
      if (sim) postMessage({ type: "inspect", col: m.col, row: m.row, info: sim.inspect(m.col, m.row) } satisfies Inspect);
      break;
    case "spotting":
      spotting = m.on;
      if (sim) sim.spotting = m.on;
      break;
  }
};
