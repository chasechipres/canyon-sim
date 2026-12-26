// A wildfire as the page knows it: where it starts, in what weather, and who's sent to it. What's on the page listens for changes.
import type { FirstLook } from "../map/load.ts";
import type { PastHere } from "../map/loadPast.ts";
import type { PastFire } from "../map/pastFire.ts";
import type { Subject } from "../scene/drift.ts";
import { baseStructures, cellAt, roadCells, type Base } from "../map/scenario.ts";
import type { View } from "../scene/view.ts";
import { RESPONSES } from "../sim/response.ts";
import type { Settings } from "../sim/settings.ts";
import type { Weather } from "../sim/weather.ts";
import type { HourlyWinds } from "../sim/windField.ts";
import type { Hour } from "../weather/feeds.ts";
import { EVENING, PRESETS } from "../weather/presets.ts";
import { weekOf } from "../weather/week.ts";
import type { PastPick } from "./replay.ts";
import type { Session } from "./session.ts";
import { loadWindow } from "../map/load.ts";
import { infoOf, inWindow, wellInside, windowAt } from "../map/window.ts";

export interface Conditions {
  /** Which choice it is: a preset's, "live" or "own". */
  id: string;
  start: number;
  weather: Weather | Hour[];
  before: Hour[];
  /** A wind for each part of the map, when the weather model gave one. */
  winds?: HourlyWinds;
}
/** Who comes: one of RESPONSES, or in a replay the ones that really came. */
export type Crews = "record" | (typeof RESPONSES)[number]["id"];

export class App {
  /** The map around the fire window. */
  first: FirstLook;
  readonly view: View;
  readonly session: Session;
  land!: Pick<Base, "info" | "structures" | "roads">;
  /** Where the fire starts, in the world. */
  spot: [number, number] = [0, 0];
  conditions: Conditions = presetConditions(EVENING.id);
  crews: Crews = "none";
  /** The real fire being replayed. */
  past: PastFire | null = null;
  /** Where that fire burned, to keep in sight. */
  replayed: Subject | null = null;
  here: PastHere | null = null;
  private pick: PastPick | null = null;
  /** They've gone back to just the canyon. */
  left = false;
  private readonly hearers = new Set<() => void>();
  onNotice: (text: string, seconds: number) => void = () => {};

  constructor(first: FirstLook, view: View, session: Session) {
    this.first = first;
    this.view = view;
    this.session = session;
    this.settle();
    session.onCramped = (to) => void import("./widen.ts").then((m) => m.widen(this, to), (e: Error) => {
      session.onStuck(e.message);
      session.stay();
    });
    session.onStuck = (why) => this.notice(`Couldn't get the land past here (${why}), so the fire stops at the edge.`, 10);
  }

  /** Work out homes and roads for the window in `first`. */
  settle() {
    const { meta, features, window } = this.first, info = infoOf(meta, window);
    this.land = { info, structures: baseStructures(features, info), roads: roadCells(features, info) };
  }

  private moving = false;
  /** Make sure a fire at world x, z can be simulated and has room to grow. */
  private async reach(x: number, z: number): Promise<void> {
    const { meta, window } = this.first, [e, n] = this.place(x, z);
    if (inWindow(meta, window, e, n) && wellInside(meta, window, e, n)) return;
    const to = windowAt(meta, e, n);
    if (to.x === window.x && to.y === window.y) return;
    this.first = await loadWindow(meta, to);
    this.settle();
    this.conditions = { ...this.conditions, winds: undefined }; // those were for the old place
    this.view.setWindow(this.first);
    this.session.move(to, {});
  }

  /** Light the fire that's been set up. `ready` is called once the land there is, before anything burns. */
  async start(ready: () => Promise<void>): Promise<void> {
    if (this.moving || this.session.spec.starts.length) return;
    this.moving = true;
    try {
      const { spot: [x, z], session: s } = this;
      await this.reach(x, z);
      await ready();
      if (this.left) return;
      await s.isReady();
      const [col, row] = this.cell(x, z), { start, weather, before, winds } = this.conditions;
      this.crews = "none"; // whoever fought the last one
      this.view.comeTo(x, z);
      s.light({ start, weather, before, winds, crews: undefined, settings: this.numbers, starts: [{ t: 0, col, row }] });
      this.changed();
    } catch (err) {
      this.notice(`Couldn't load the land there: ${(err as Error).message}. Try again.`, 8);
    } finally {
      this.moving = false;
    }
  }

  /** What to go back to after a replay. */
  private was: Pick<App, "conditions" | "crews"> | null = null;
  /** Go to where a real fire was, on the land as it was, and start it as it started. */
  async openReplay(pick: PastPick): Promise<void> {
    if (this.moving || this.past) return;
    this.moving = true;
    this.notice(`Getting the ${pick.name} ready…`, 60);
    try {
      const { meta } = this.first, { loadPast, placed } = await import("../map/loadPast.ts"), past = await loadPast(pick.id, meta), window = windowAt(meta, past.starts[0].x, past.starts[0].y);
      const first = await loadWindow(meta, window);
      if (this.left) return; // they didn't wait for it
      this.first = first;
      this.settle();
      this.was = { conditions: this.conditions, crews: this.crews };
      Object.assign(this, { past, here: placed(past, window, this.land.info), pick, crews: "record" });
      this.view.setWindow(this.first);
      await this.view.setEdge(this.here!.edge.map((ring) => ring.map(([e, n]) => this.world(e, n))));
      const w = this.first.window, start = past.start - pick.early * 60e3;
      this.conditions = hourConditions("past", start, past.hours, this.here!.winds);
      const { weather, before, winds } = this.conditions, starts = past.starts.map((s) => {
        const [col, row] = cellAt(this.land.info, s.x - w.x, s.y - w.y);
        return { t: s.t, col, row };
      });
      this.session.move(w, { start, weather, before, winds, starts, settings: this.numbers, crews: this.record }, past);
      this.session.playing = true;
      this.flyToReplay();
      this.notice("", 0);
      this.changed();
    } catch (err) {
      this.notice(`Couldn't load that fire: ${(err as Error).message}. Try again.`, 8);
    } finally {
      this.moving = false;
      if (this.left) void this.again();
    }
  }
  /** From the south and high up, so the whole of it is in view with the ground it could have burned. */
  private flyToReplay() {
    const { burned } = this.past!.layer, { x, y, size, px } = this.past!, k = size / px;
    let e = 0, n = 0, count = 0, around = 0;
    const each = (f: (ee: number, nn: number) => void) => burned.forEach((v, i) => v && f(x + ((i % px) + 0.5) * k, y + size - (((i / px) | 0) + 0.5) * k));
    each((ee, nn) => {
      e += ee;
      n += nn;
      count++;
    });
    each((ee, nn) => (around = Math.max(around, Math.hypot(ee - e / count, nn - n / count))));
    const [mx, mz] = this.world(e / count, n / count);
    this.replayed = { x: mx, z: mz, radius: around };
    const tall = innerWidth < innerHeight ? 1.5 : 1, stand = (ee: number, nn: number, up: number) => {
      const [wx, wz] = this.world(ee, nn);
      return this.view.camera.position.clone().set(wx, this.view.terrain.heightAt(wx, wz) + up, wz);
    };
    this.view.flyTo(stand(e / count + 350, n / count + 4100 * tall, 2100 * tall), stand(e / count + 500, n / count - 500, 0));
  }

  /** Put it out, ready to set up another. After a replay, that's back on today's land, in the canyon. */
  async again(): Promise<void> {
    if (!this.past) {
      this.session.clear();
      return this.changed();
    }
    if (this.moving) return;
    this.moving = true;
    try {
      const { meta } = this.first, home = windowAt(meta, ...meta.focus), first = await loadWindow(meta, home);
      this.first = first;
      this.settle();
      this.past = this.here = this.pick = this.replayed = null;
      void this.view.setEdge([]);
      Object.assign(this, this.was);
      this.was = null;
      this.view.setWindow(first);
      this.session.move(home, {});
      this.view.flyHome();
      this.changed();
    } catch (err) {
      this.notice(`Couldn't go back: ${(err as Error).message}. Try again.`, 8);
    } finally {
      this.moving = false;
    }
  }

  setConditions(c: Conditions) {
    this.conditions = c;
    this.changed();
  }

  /** The fire's own numbers that differ from normal: only who's sent. */
  get numbers(): Partial<Settings> {
    return { ...RESPONSES.find((r) => r.id === this.crews)?.sends };
  }
  private get record() {
    const p = this.past;
    return p && this.crews === "record" ? { reports: p.reports, firstMinutes: p.crewMinutes, from: this.pick!.early * 60 } : undefined;
  }
  /** Send others, and run the same fire again with them. */
  setCrews(to: Crews) {
    this.crews = to;
    this.session.change({ settings: this.numbers, crews: this.record });
    this.changed();
  }

  /** World position to metres on the whole map, and back. */
  place(x: number, z: number): [number, number] {
    const half = this.first.meta.size_m / 2;
    return [x + half, half - z];
  }
  world(e: number, n: number): [number, number] {
    const half = this.first.meta.size_m / 2;
    return [e - half, half - n];
  }
  /** Middle of a fire cell in the world. */
  cellWorld(col: number, row: number): [number, number] {
    const { info: { cell, tall } } = this.land, { x, y } = this.first.window;
    return this.world(x + (col + 0.5) * cell, y + tall - (row + 0.5) * cell);
  }
  /** World position to fire cell. */
  cell(x: number, z: number): [number, number] {
    const [e, n] = this.place(x, z), w = this.first.window;
    return cellAt(this.land.info, e - w.x, n - w.y);
  }

  on(f: () => void) {
    this.hearers.add(f);
  }
  changed() {
    this.hearers.forEach((f) => f());
  }
  /** A short message on the screen, for some seconds. */
  notice(text: string, seconds = 5) {
    this.onNotice(text, seconds);
  }
}

export function presetConditions(id: string): Conditions {
  const p = PRESETS.find((x) => x.id === id) ?? EVENING;
  return hourConditions(p.id, Date.parse(p.date), weekOf(p.id));
}

/** Real hours from a chosen start: the days before set how dry the fuel is. */
export function hourConditions(id: string, start: number, hours: Hour[], winds?: HourlyWinds): Conditions {
  return { id, start, winds, weather: hours.filter((x) => x.time.getTime() > start - 2 * 3600e3), before: hours.filter((x) => x.time.getTime() < start) };
}
