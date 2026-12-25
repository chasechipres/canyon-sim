// Lights test fires all over the canyon, in all sorts of weather, and looks for places where the simulation breaks.
//   npm run testfires                      about a minute of fires
//   npm run testfires -- --from 31 --fires 1   run fire 31 again
// Every fire is worked out from its number, so a failure can always be repeated.
import { readMap } from "../src/map/readFiles.ts";
import { defend, emptyPlan, type Tag } from "../src/map/scenario.ts";
import { BURNING, type Fire } from "../src/sim/fire.ts";
import { luck } from "../src/sim/luck.ts";
import { Rig } from "../src/sim/rig.ts";
import type { Weather } from "../src/sim/weather.ts";

const arg = (name: string, or: number) => {
  const k = process.argv.indexOf(`--${name}`);
  return k < 0 ? or : Number(process.argv[k + 1]);
};
const from = arg("from", 1), fires = arg("fires", 1000), seconds = arg("seconds", 50);

const rig = new Rig(readMap());
const { info: m, structures } = rig.base;
const full = emptyPlan(m.n * m.rows);
structures.forEach((s, k) => {
  if (s.kind !== "home") return;
  defend(m, full, s);
  full.hardened.add(k);
  full.clearEdge.add(k);
});

const problems: string[] = [];
let lostBare = 0, lostSafe = 0, pairs = 0, lit = 0, slowest = 0, biggest = 0;

/** Weather from dead calm to a hurricane, desert dry to downpour, changing halfway. Every other fire gets fire weather. */
function randomWeather(id: number): (t: number) => Weather {
  const one = (part: number): Weather => {
    const r = (k: number) => luck(id, 100 + k, part);
    if (id % 2) {
      const windSpeed = 6 + 16 * r(1);
      return { windSpeed, windGust: windSpeed * (1 + 0.7 * r(2)), windFromDeg: 360 * r(3), tempC: 22 + 18 * r(4), rh: 4 + 16 * r(5), solar: 1000 * r(6), rain: 0, snowDepth: 0, liveHerb: 30 + 40 * r(10), liveWoody: 60 + 30 * r(11) };
    }
    const windSpeed = r(0) < 0.15 ? 0 : 25 * r(1) ** 1.5;
    return {
      windSpeed, windGust: windSpeed + 15 * r(2) ** 2, windFromDeg: 360 * r(3), tempC: -10 + 50 * r(4), rh: 3 + 97 * r(5) ** 1.5,
      solar: Math.max(0, 1300 * r(6) - 300), rain: r(7) < 0.1 ? 5 * r(8) : 0, snowDepth: r(9) < 0.05 ? 0.2 : 0, liveHerb: 30 + 170 * r(10), liveWoody: 60 + 140 * r(11),
    };
  };
  const a = one(0), b = one(1);
  return (t) => (t < 1800 ? a : b);
}

function check(f: Fire, id: number, before: Uint8Array | null) {
  const bad = (what: string) => problems.push(`fire ${id} at ${Math.round(f.t / 60)} min: ${what}`);
  const s = f.stats();
  for (const [k, v] of Object.entries(s)) if (typeof v === "number" && !(Number.isFinite(v) && v >= 0)) bad(`${k} is ${v}`);
  if (s.fastest > 20) bad(`spreads at ${s.fastest.toFixed(1)} m/s, faster than the wind at flame height could push it`);
  if (s.tallest > 120) bad(`flames ${s.tallest.toFixed(0)} m tall`);
  let burned = 0;
  for (let i = 0; i < f.state.length; i++) {
    if (before && before[i] && !f.state[i]) return bad("ground un-burned itself");
    if (!f.state[i]) continue;
    burned++;
    if (f.fuel[i] >= 91 && f.fuel[i] <= 99) return bad(`fuel ${f.fuel[i]} burned (rock, water, road or lawn)`);
    if (!Number.isFinite(f.litAt[i]) || f.litAt[i] > f.t + 1e-3) return bad(`a cell lit at ${f.litAt[i]}`);
    if (f.state[i] === BURNING && f.t - f.litAt[i] > 1900) return bad("a cell never burns out");
  }
  const weird = f.intensity.subarray(0, burned).find((v) => !Number.isFinite(v));
  if (weird !== undefined) bad(`flame strength ${weird}`);
  if (Math.abs(burned * 0.01 - s.burnedHa) > 0.02) bad(`burned area ${s.burnedHa} doesn't match the map, ${burned * 0.01}`);
  if (s.homesLost > s.homes || s.homesCutOff > s.homes) bad("more homes in trouble than there are");
}

const began = performance.now();
let id = from;
for (; id < from + fires && performance.now() - began < seconds * 1000; id++) {
  const r = (k: number) => luck(id, 200 + k);
  // Half the fires start near a home, where it matters; the rest anywhere, edges and corners included.
  const near = structures[Math.floor(r(0) * structures.length)];
  const col = Math.floor(r(1) < 0.5 ? r(2) * m.n : Math.min(m.n - 1, Math.max(0, near.col + 40 * (r(2) - 0.5))));
  const row = Math.floor(r(1) < 0.5 ? r(3) * m.rows : Math.min(m.rows - 1, Math.max(0, near.row + 40 * (r(3) - 0.5))));
  const weather = randomWeather(id), start = Date.parse("2026-01-01T00:00Z") + Math.floor(r(4) * 365 * 24) * 3600e3;
  const kinds: Tag["kind"][] = ["propane", "fuel-tank", "woodpile", "hay", "vehicle", "shed", "water", "lawn"];
  const tags = kinds.map((kind, k): Tag => ({ id: kind, kind, x: Math.min(m.wide, (col + 12 * (r(20 + k) - 0.5)) * m.cell), y: m.tall - row * m.cell, note: "", created: "" }));
  const go = (plan = emptyPlan(m.n * m.rows)) => {
    const f = rig.fire({ seed: id, start, weather }, plan, tags);
    return f.ignite(col, row) < 0 ? null : f;
  };
  try {
    const f = go();
    if (!f) continue;
    lit++;
    const t = performance.now();
    let before: Uint8Array | null = null;
    for (let k = 0; k < 3; k++) {
      f.advance(1200);
      check(f, id, before);
      before = f.state.slice();
    }
    slowest = Math.max(slowest, performance.now() - t);
    biggest = Math.max(biggest, f.stats().burnedHa);
    if (id % 5 === 0) {
      const again = go()!;
      again.advance(3600);
      const a = f.stats(), b = again.stats();
      if (Math.abs(a.burnedHa - b.burnedHa) > 0.05 * a.burnedHa + 0.05) problems.push(`fire ${id}: ${a.burnedHa} ha in three steps, ${b.burnedHa} ha in one`);
    }
    if (f.stats().homesLost) {
      const safe = go(full);
      if (safe) {
        safe.advance(3600);
        pairs++;
        lostBare += f.stats().homesLost;
        lostSafe += safe.stats().homesLost;
      }
    }
  } catch (e) {
    problems.push(`fire ${id} crashed: ${(e as Error).stack}`);
  }
}
if (pairs >= 5 && lostSafe >= lostBare * 0.6) problems.push(`protecting every home hardly helps: ${lostSafe} lost instead of ${lostBare}`);
console.log(`${lit} fires lit (numbers ${from} to ${id - 1}). Biggest ${Math.round(biggest * 2.471)} acres in an hour; slowest hour took ${(slowest / 1000).toFixed(1)} s to work out.`);
console.log(`${pairs} fires reached homes: ${lostBare} lost as things are, ${lostSafe} with every home protected.`);
for (const p of problems.slice(0, 20)) console.log(`PROBLEM ${p}`);
console.log(problems.length ? `${problems.length} problems. Run one again with: npm run testfires -- --from <number> --fires 1` : "No problems found.");
process.exit(problems.length ? 1 : 0);
