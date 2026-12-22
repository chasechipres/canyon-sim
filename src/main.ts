import "./style.css";
import { Session } from "./app/session.ts";
import { dataUrl, loadFirst } from "./map/load.ts";
import { emptyPlan } from "./map/scenario.ts";
import { View } from "./scene/view.ts";
import { PRESETS } from "./weather/presets.ts";

async function main() {
  const say = document.getElementById("loading-what")!;
  let first;
  try {
    first = await loadFirst();
  } catch (e) {
    say.textContent = `Couldn't load the map: ${(e as Error).message}`;
    return;
  }
  const asked = new URLSearchParams(location.search).get("quality");
  const light = asked === "low" || (asked !== "high" && (Math.min(innerWidth, innerHeight) < 700 || (navigator.hardwareConcurrency ?? 8) <= 2));
  const view = new View(document.getElementById("view")!, first, light);
  document.getElementById("loading")!.classList.add("done");

  const { px: n, cell_m: cell } = first.meta.grid, S = first.meta.size_m, preset = PRESETS[1];
  const session = new Session({ seed: 1, start: Date.parse(preset.date), weather: preset.weather, before: [], embers: true, starts: [], plan: emptyPlan(n * n), tags: [] }, dataUrl(""));
  session.onFrame = (f) => view.setFrame(f);
  session.onWind = (w) => view.setWind(w);
  view.setWeather(preset.weather);

  const ui = document.getElementById("ui")!;
  ui.innerHTML = `<button id="play">Play</button><input id="time" type="range" min="0" max="60" value="0" aria-label="Time" /><span id="facts">Tap the canyon to start a fire</span>`;
  const play = ui.querySelector<HTMLButtonElement>("#play")!, time = ui.querySelector<HTMLInputElement>("#time")!, facts = ui.querySelector("#facts")!;
  play.onclick = () => (session.playing = !session.playing);
  time.oninput = () => {
    session.playing = false;
    session.seek(Number(time.value));
  };

  let clock = -1;
  view.onFrame = (dt) => {
    session.tick(dt);
    view.setMoment(session.now, session.playing ? 1 : 0);
    const minute = Math.floor(session.now / 300);
    if (minute !== clock) {
      clock = minute;
      view.setTime(new Date(session.spec.start + session.now * 1000), 0);
    }
    const s = session.stats;
    if (!s || !session.spec.starts.length) return;
    play.textContent = session.playing ? "Pause" : "Play";
    time.max = String(session.ahead);
    if (session.playing) time.value = String(session.now);
    facts.textContent = `${Math.floor(s.t / 3600)} h ${Math.floor((s.t % 3600) / 60)} min: ${Math.round(s.burnedHa * 2.471)} acres, ${s.homesLost} homes lost`;
  };

  let down: [number, number] | null = null;
  view.canvas.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]));
  view.canvas.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const p = view.pick(e.clientX, e.clientY);
    if (p) session.ignite(Math.floor((p.x + S / 2) / cell), Math.floor((p.z + S / 2) / cell));
  });

  await view.sharpen((m) => (facts.textContent = m));
  document.body.dataset.sharp = "yes";
  Object.assign(window, { canyon: { session, view } }); // for scripts/screenshots.mjs
}
void main();
