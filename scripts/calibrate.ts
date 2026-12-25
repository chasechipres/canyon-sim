// How much does each kind of protection cut losses here, and how does that compare with real fires?
//   npm run calibrate                 one-hour fires
//   npm run calibrate -- --hours 3    longer ones
//   npm run calibrate -- --seconds 600    up to 40 fires, for numbers to quote
// Every home gets the same protection, in fire weather, from starts spread over the canyon's homes.
import { readMap } from "../src/map/readFiles.ts";
import { defend, emptyPlan } from "../src/map/scenario.ts";
import { luck } from "../src/sim/luck.ts";
import { Rig } from "../src/sim/rig.ts";
import { PRESETS } from "../src/weather/presets.ts";

const rig = new Rig(readMap());
const { info: m, structures } = rig.base;
const plan = (edge: boolean, hard: boolean, space: boolean) => {
  const p = emptyPlan(m.n * m.rows);
  structures.forEach((s, k) => {
    if (s.kind !== "home") return;
    if (edge) p.clearEdge.add(k);
    if (hard) p.hardened.add(k);
    if (space) defend(m, p, s);
  });
  return p;
};
const plans = { "nothing": plan(false, false, false), "first 1.5 m": plan(true, false, false), "hardening": plan(false, true, false), "defensible space": plan(true, false, true), "hardening and space": plan(true, true, true) };
const real: Record<string, string> = { "first 1.5 m": "17%", "hardening and space": "up to 52%" };
const p = PRESETS.find((x) => x.id === "redflag")!, start = Date.parse(p.date);
const lost = Object.fromEntries(Object.keys(plans).map((k) => [k, 0]));
const began = performance.now();
const at = process.argv.indexOf("--hours"), hours = at < 0 ? 1 : Number(process.argv[at + 1]);
const quick = process.argv.indexOf("--seconds"), seconds = quick < 0 ? 50 : Number(process.argv[quick + 1]);
let fires = 0;
for (let id = 1; performance.now() - began < seconds * 1000 && id <= 40; id++) {
  const s = structures[Math.floor(luck(id, 300) * structures.length)];
  const col = Math.round(s.col + 30 * (luck(id, 301) - 0.5)), row = Math.round(s.row + 30 * (luck(id, 302) - 0.5));
  const here: [string, number][] = [];
  for (const [name, pl] of Object.entries(plans)) {
    const f = rig.fire({ seed: id, start, weather: () => p.weather }, pl);
    if (f.ignite(col, row) < 0) break;
    f.advance(hours * 3600);
    here.push([name, f.stats().homesLost]);
  }
  if (here.length < 5) continue;
  fires++;
  for (const [name, n] of here) lost[name] += n;
}
console.log(`${fires} red flag fires, ${hours} h each`);
for (const [name, n] of Object.entries(lost)) {
  console.log(`${name.padEnd(20)} ${String(n).padStart(5)} lost  ${name === "nothing" ? "" : `${Math.round(100 * (1 - n / lost.nothing))}% fewer${real[name] ? `; real fires ${real[name]}` : ""}`}`);
}
