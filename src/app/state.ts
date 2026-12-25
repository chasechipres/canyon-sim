// What the app knows, and the changes the panels can make. Panels listen for "change" and redraw themselves.
import type { FirstLook } from "../map/load.ts";
import type { PastHere } from "../map/loadPast.ts";
import type { PastFire } from "../map/pastFire.ts";
import { loadSettings, loadTags, saveSettings, saveTags } from "../map/storage.ts";
import { baseStructures, cellAt, roadCells, type Base, type Tag, type TagKind } from "../map/scenario.ts";
import type { View } from "../scene/view.ts";
import type { WindField } from "../sim/messages.ts";
import type { Settings } from "../sim/settings.ts";
import type { Weather } from "../sim/weather.ts";
import type { HourlyWinds } from "../sim/windField.ts";
import type { Hour } from "../weather/feeds.ts";
import { EVENING, PRESETS } from "../weather/presets.ts";
import type { PastPick } from "./replay.ts";
import type { Session } from "./session.ts";
import { loadWindow } from "../map/load.ts";
import { infoOf, inWindow, wellInside, windowAt } from "../map/window.ts";

/** What a tap does. "none" just looks. */
export type Tool = "none" | "fire" | "look" | "tag";

export interface Conditions {
  label: string;
  start: number;
  weather: Weather | Hour[];
  before: Hour[];
  /** A wind for each part of the map, when the weather model gave one. */
  winds?: HourlyWinds;
}

const RESPONSE_KEYS = ["engines", "handCrews", "dozers", "aircraft"] as const;

export class App {
  /** The map around the fire window. */
  first: FirstLook;
  readonly view: View;
  readonly session: Session;
  land!: Pick<Base, "info" | "structures" | "roads">;
  /** Homes in the fire window. */
  homes = 0;
  /** All of them, by place on the whole map. */
  tags: Tag[];
  /** The fire's numbers that have been changed from normal. */
  numbers: Partial<Settings>;
  tool: Tool = "fire";
  tagKind: TagKind = "propane";
  fuelShown = false;
  conditions: Conditions;
  wind: WindField | null = null;
  /** The real fire being replayed. */
  past: PastFire | null = null;
  here: PastHere | null = null;
  private pick: PastPick | null = null;
  /** They've gone back to just the canyon. */
  left = false;
  /** In a replay: whether the crews that really came come, or the ones in the settings. */
  record = true;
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
    this.tags = loadTags(first.meta.whole);
    this.numbers = loadSettings();
    this.conditions = presetConditions(EVENING.id);
  }

  /** Work out homes and roads for the window in `first`. */
  settle() {
    const { meta, features, window: corner } = this.first, info = infoOf(meta, corner), { cell } = info;
    this.land = { info, structures: baseStructures(features, info), roads: roadCells(features, info) };
    this.homes = this.land.structures.filter((s) => s.kind === "home").length;
  }

  private moving = false;
  /** Make sure world x, z can be simulated, moving the fire window there if nothing is burning. `start` asks for room
   * around it too, for a fire to grow. False if it can't be done now. */
  async reach(x: number, z: number, start = false): Promise<boolean> {
    const { meta, window } = this.first, [e, n] = this.place(x, z), inside = inWindow(meta, window, e, n), burning = this.session.spec.starts.length > 0;
    if (this.moving) return false;
    if (inside && (!start || burning || wellInside(meta, window, e, n))) return true;
    if (burning) {
      this.notice("That's too far from the fire that's burning. Put it out first.");
      return false;
    }
    const to = windowAt(meta, e, n);
    if (to.x === window.x && to.y === window.y) return true;
    this.moving = true;
    this.notice("Getting the land around there ready…");
    try {
      this.first = await loadWindow(meta, to);
      this.settle();
      this.conditions = { ...this.conditions, winds: undefined }; // those were for the old place; the Weather tab gets new ones
      this.forget();
      this.view.setWindow(this.first);
      const { start: at, weather, before } = this.conditions;
      this.session.move(to, { start: at, weather, before, tags: this.simTags });
      this.changed();
      return true;
    } catch (err) {
      this.notice(`Couldn't load the land around there: ${(err as Error).message}. Try again.`);
      return inside;
    } finally {
      this.moving = false;
    }
  }

  /** What to go back to after a replay. */
  private was: Conditions | null = null;
  /** Go to where a real fire was, on the land as it was, and start it as it started. */
  async openReplay(pick: PastPick): Promise<void> {
    if (this.moving || this.past) return;
    this.moving = true;
    this.notice(`Getting the ${pick.name} ready…`);
    try {
      const { meta } = this.first, { loadPast, placed } = await import("../map/loadPast.ts"), past = await loadPast(pick.id, meta), window = windowAt(meta, past.starts[0].x, past.starts[0].y);
      const first = await loadWindow(meta, window);
      if (this.left) return; // they didn't wait for it
      this.first = first;
      this.settle();
      this.was = this.conditions;
      Object.assign(this, { past, here: placed(past, window, this.land.info), pick, record: true });
      this.view.setWindow(this.first);
      await this.view.setEdge(this.here!.edge.map((ring) => ring.map(([e, n]) => this.world(e, n))));
      this.startReplay(true);
      this.flyToReplay();
      this.notice("The blue line is where the real fire ended");
    } catch (err) {
      this.notice(`Couldn't load that fire: ${(err as Error).message}. Try again.`);
    } finally {
      this.moving = false;
      if (this.left) void this.leaveReplay();
    }
  }
  /** Light the real fire again from the beginning, in its own weather. */
  startReplay(fresh = false) {
    const p = this.past!, start = p.start - this.pick!.early * 60e3, w = this.first.window, { info } = this.land;
    this.conditions = hourConditions(p.name, start, p.hours, this.here!.winds);
    const { weather, before, winds } = this.conditions, starts = p.starts.map((s) => {
      const [col, row] = cellAt(info, s.x - w.x, s.y - w.y);
      return { t: s.t, col, row };
    });
    const spec = { start, weather, before, winds, starts, crews: this.crews, tags: this.simTags };
    if (fresh) this.session.move(w, spec, p);
    else {
      this.session.now = 0;
      this.session.change(spec);
    }
    this.session.playing = true;
    this.rest(); // or a tap would light another beside it
  }
  private get crews() {
    const p = this.past;
    return p && this.record ? { reports: p.reports, firstMinutes: p.crewMinutes, from: this.pick!.early * 60 } : undefined;
  }
  /** How many of the changed numbers this fire uses: not how many crews to send, when the ones on record come. */
  get changedNumbers(): number {
    const skip: readonly string[] = this.past && this.record ? RESPONSE_KEYS : [];
    return Object.keys(this.numbers).filter((k) => !skip.includes(k)).length;
  }
  /** The crews on record, or the ones in the settings. */
  setRecord(on: boolean) {
    this.record = on;
    this.session.change({ crews: this.crews });
    this.changed();
  }
  /** From the north, over I-80, looking up the slope it burned, with room on the east for a fire that goes too far. */
  private flyToReplay() {
    const { burned } = this.past!.layer, { x, y, size, px } = this.past!, k = size / px;
    let e = 0, n = 0, count = 0;
    burned.forEach((v, i) => {
      if (!v) return;
      e += x + ((i % px) + 0.5) * k;
      n += y + size - (((i / px) | 0) + 0.5) * k;
      count++;
    });
    const tall = innerWidth < innerHeight ? 1.5 : 1, stand = (ee: number, nn: number, up: number) => {
      const [wx, wz] = this.world(ee, nn);
      return this.view.camera.position.clone().set(wx, this.view.terrain.heightAt(wx, wz) + up, wz);
    };
    this.view.flyTo(stand(e / count + 350, n / count + 2900 * tall, 1650 * tall), stand(e / count + 400, n / count - 300, 0));
  }
  /** Back to today's land, with nothing burning. */
  async leaveReplay(): Promise<void> {
    if (this.moving || !this.past) return;
    this.moving = true;
    try {
      const { meta } = this.first, home = windowAt(meta, ...meta.focus), first = await loadWindow(meta, home);
      this.first = first;
      this.settle();
      this.forget();
      const { start, weather, before, winds } = this.conditions;
      this.view.setWindow(first);
      this.session.move(home, { start, weather, before, winds, tags: this.simTags });
      this.view.flyHome();
      this.rest();
    } catch (err) {
      this.notice(`Couldn't go back: ${(err as Error).message}. Try again.`);
    } finally {
      this.moving = false;
    }
  }
  /** The replay is over: today's weather again. */
  private forget() {
    if (!this.past) return;
    this.past = this.here = this.pick = null;
    void this.view.setEdge([]);
    if (this.was) this.conditions = { ...this.was, winds: undefined };
    this.was = null;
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
  /** The tags in the fire window, in its own metres. */
  get simTags(): Tag[] {
    const { meta, window: w } = this.first;
    return this.tags.filter((t) => inWindow(meta, w, t.x, t.y)).map((t) => ({ ...t, x: t.x - w.x, y: t.y - w.y }));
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

  /** Put down whatever tool is in hand. With nothing burning yet, a tap starts a fire; after that it takes asking for one. */
  rest() {
    this.setTool(this.session.spec.starts.length ? "none" : "fire");
  }
  setTool(t: Tool) {
    this.tool = t;
    this.changed();
  }

  setConditions(c: Conditions) {
    this.conditions = c;
    // Different weather is a different fire: keep where it starts, begin again.
    this.session.now = 0;
    this.session.change({ start: c.start, weather: c.weather, before: c.before, winds: c.winds, starts: this.session.spec.starts.map((s) => ({ ...s, t: 0 })) });
    this.changed();
  }

  /** Looks at every cell of the fire window, over a million of them: ask when something changed, not every frame. */
  /** Change the fire's numbers and run it again. */
  setNumbers(s: Partial<Settings>) {
    // Asking for other crews during a replay means those, not the ones that really came.
    if (RESPONSE_KEYS.some((k) => s[k] !== this.numbers[k])) this.record = false;
    this.numbers = s;
    if (!saveSettings(s)) this.notice("This browser won't save your settings. They will be gone when you close the page.");
    this.session.change({ settings: s, crews: this.crews });
    this.changed();
  }

  setTags(t: Tag[]) {
    this.tags = t;
    if (!saveTags(t)) this.notice("This browser won't save your tags. Export them before you close the page.");
    this.session.change({ tags: this.simTags });
    this.changed();
  }

  /** Keep edited notes. The fire doesn't read them, so nothing runs again. */
  saveNotes() {
    if (!saveTags(this.tags)) this.notice("This browser won't save your notes. Export them before you close the page.");
  }

  /** World position to fire cell. */
  cell(x: number, z: number): [number, number] {
    const [e, n] = this.place(x, z), w = this.first.window;
    return cellAt(this.land.info, e - w.x, n - w.y);
  }

  /** Do what the current tool does at a tapped spot. */
  async tap(x: number, z: number) {
    const tool = this.tool;
    if (tool === "tag") {
      const [e, n] = this.place(x, z);
      return this.setTags([...this.tags, { id: `${Date.now()}-${this.tags.length}`, kind: this.tagKind, x: e, y: n, note: "", created: new Date().toISOString() }]);
    }
    if (!(await this.reach(x, z, tool === "fire")) || tool !== "fire") return;
    const [c, r] = this.cell(x, z);
    if (!this.session.spec.starts.length) this.view.comeTo(x, z);
    this.session.ignite(c, r);
    this.rest();
  }
}

export function presetConditions(id: string): Conditions {
  const p = PRESETS.find((x) => x.id === id) ?? EVENING;
  return { label: p.label, start: Date.parse(p.date), weather: p.weather, before: [] };
}

/** Real hours from a chosen start: the days before set how dry the fuel is. */
export function hourConditions(label: string, start: number, hours: Hour[], winds?: HourlyWinds): Conditions {
  return { label, start, winds, weather: hours.filter((x) => x.time.getTime() > start - 2 * 3600e3), before: hours.filter((x) => x.time.getTime() < start) };
}
