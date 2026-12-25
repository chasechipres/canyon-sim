import { test } from "node:test";
import assert from "node:assert/strict";
import { lasted, dayClock } from "../src/app/dom.ts";
import { LONGEST, Session, UNCHANGING } from "../src/app/session.ts";
import { readMap } from "../src/map/readFiles.ts";
import { cellAt } from "../src/map/scenario.ts";
import { infoOf } from "../src/map/window.ts";
import type { Stats } from "../src/sim/fire.ts";
import type { FromSim, RunSpec, ToSim } from "../src/sim/messages.ts";
import { Rig } from "../src/sim/rig.ts";
import { sunPosition } from "../src/sim/weather.ts";
import { weatherAt } from "../src/weather/feeds.ts";
import { EVENING, PRESETS } from "../src/weather/presets.ts";
import { changed, weekOf } from "../src/weather/week.ts";

test("every ready-made day has real weather for the whole of the longest fire, with nights in it", () => {
  for (const p of PRESETS) {
    const hours = weekOf(p.id), start = Date.parse(p.date), end = start + LONGEST * 1000;
    assert.ok(hours[0].time.getTime() <= start - 5 * 86400e3 && hours.at(-1)!.time.getTime() >= end, p.id);
    for (const { time, w } of hours) {
      for (const v of Object.values(w)) assert.ok(Number.isFinite(v), `${p.id} ${time.toISOString()}`);
      assert.ok(w.windGust >= w.windSpeed && w.windSpeed < 30 && w.tempC > -20 && w.tempC < 42 && w.rh >= 1 && w.rh <= 100, `${p.id} ${JSON.stringify(w)}`);
      // The sun says whether the hours are lined up with the clock.
      const up = sunPosition(time, 40.7831, -111.4955).elevation;
      if (up < -0.1) assert.equal(w.solar, 0, `${p.id}: sunshine at night, ${time.toISOString()}`);
    }
  }
  const at = weatherAt(weekOf("evening"), new Date(EVENING.date));
  assert.ok(at.rh < 20 && at.tempC > 20 && at.windGust > 5, JSON.stringify(at));
});

test("your own weather keeps the days and nights of the week it's laid over", () => {
  const hours = weekOf("evening"), was = weatherAt(hours, new Date(EVENING.date)), want = { ...was, windSpeed: was.windSpeed + 4, windGust: was.windGust + 4, tempC: was.tempC + 5, windFromDeg: (was.windFromDeg + 90) % 360 };
  const mine = changed(hours, was, want), at = weatherAt(mine, new Date(EVENING.date));
  assert.ok(Math.abs(at.windSpeed - want.windSpeed) < 0.01 && Math.abs(at.tempC - want.tempC) < 0.01 && Math.abs(at.windFromDeg - want.windFromDeg) < 0.5);
  mine.forEach(({ w }, i) => {
    assert.ok(Math.abs(w.tempC - hours[i].w.tempC - 5) < 1e-6 && w.solar === hours[i].w.solar && w.windGust >= w.windSpeed);
  });
});

/** The page's side of a fire, with a made-up worker that answers with what it's told. */
function session(spec: Partial<RunSpec>) {
  const asked: ToSim[] = [];
  class Fake {
    onmessage: (e: { data: FromSim }) => void = () => {};
    postMessage(m: ToSim) { asked.push(m); }
  }
  (globalThis as { Worker?: unknown }).Worker = Fake;
  const s = new Session({ seed: 1, start: Date.parse(EVENING.date), weather: weekOf("evening"), before: [], embers: true, starts: [], plan: { land: new Uint8Array(0), hardened: new Set(), clearEdge: new Set() }, tags: [], ...spec }, "", { x: 0, y: 0 });
  const say = (m: object) => (s as unknown as { worker: Fake }).worker.onmessage({ data: m as FromSim });
  say({ type: "ready" });
  const until = () => asked.reduce((t, m) => (m.type === "until" ? m.t : m.type === "run" ? 0 : t), 0);
  const frame = (t: number, out: boolean) => say({ type: "step", run: s.run, grown: 0, t, n: 4, rows: 4, cells: new Int32Array(0), lit: new Float32Array(0), look: new Uint8Array(0), structLit: new Float32Array(0), cutOffAt: new Float32Array(0), tankAt: new Float32Array(0), stats: [{ t, out } as Stats], events: [], shifts: [] });
  return { s, until, frame };
}

test("a fire runs for a week, or until it goes out, or the weather does", () => {
  const { s, until, frame } = session({});
  s.ignite(1, 1);
  assert.equal(s.end, LONGEST);
  s.speed = 1e9;
  frame(60, false);
  s.tick(1);
  s.tick(1);
  assert.equal(until(), LONGEST, "it asks for no more than a week");
  frame(3 * 86400, true);
  s.tick(1);
  assert.deepEqual([s.now, s.playing, s.end], [3 * 86400, false, 3 * 86400], "a fire that's out is over");
  s.seek(3600);
  s.change({ seed: 2 });
  assert.equal(s.end, LONGEST, "the same start with other luck isn't out yet");

  const still = session({ weather: PRESETS[0].weather });
  assert.equal(still.s.end, UNCHANGING);
  assert.equal(session({ weather: weekOf("evening").slice(0, 24 * 6 + 30) }).s.end % 60, 0);
});

test("a fire on the real map goes quiet at night, and a small one in the damp goes out and says so", () => {
  const map = readMap(), rig = new Rig(map), hours = weekOf("evening"), start = Date.parse(EVENING.date), [c, r] = cellAt(infoOf(map.meta, map.window), 2105, 595);
  const run = (more: object = {}) => rig.fire({ seed: 1, start, weather: (t) => weatherAt(hours, new Date(start + t * 1000)), before: hours.filter((x) => x.time.getTime() < start), ...more });
  const f = run();
  f.ignite(c, r);
  assert.equal(f.stats().out, false);
  const grew = (h: number) => {
    const was = f.stats().burnedHa;
    f.advance(h * 3600);
    return (f.stats().burnedHa - was) / h;
  };
  f.advance(5.3 * 3600); // to midnight
  const night = grew(6), day = (f.advance(6 * 3600), grew(5)); // to 6 AM, then noon to 5 PM
  assert.ok(day > 2 * night, `${day.toFixed(1)} ha an hour by day, ${night.toFixed(1)} by night`);
  const wet = run({ weather: () => ({ ...weatherAt(hours, new Date(start)), rh: 95, tempC: 5, rain: 3, windSpeed: 0, windGust: 0 }), before: [] });
  wet.ignite(c, r);
  wet.advance(10 * 3600);
  assert.equal(wet.stats().out, true);
});

test("times past a day are said in days", () => {
  assert.deepEqual([59 * 60, 3600, 86400, 86400 + 5 * 3600, 3 * 86400 + 600].map(lasted), ["59 min", "1 h 00 min", "1 day", "1 day 5 h", "3 days"]);
  assert.equal(dayClock(Date.parse("2025-08-05T14:05-06:00")), "Tue 2:05 PM");
});
