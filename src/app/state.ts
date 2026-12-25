// What the app knows, and the changes the panels can make. Panels listen for "change" and redraw themselves.
import type { FirstLook } from "../map/load.ts";
import type { PastHere } from "../map/loadPast.ts";
import type { PastFire } from "../map/pastFire.ts";
import { loadPlan, loadSettings, loadTags, savePlan, saveSettings, saveTags, type PlanMap } from "../map/storage.ts";
import { AS_IS, CLEARED, MOWED, THINNED, baseStructures, cellAt, defend, emptyPlan, paint, roadCells, type Base, type Plan, type Tag, type TagKind } from "../map/scenario.ts";
import type { View } from "../scene/view.ts";
import type { Box, WindField } from "../sim/messages.ts";
import type { Settings } from "../sim/settings.ts";
import type { Moment } from "../sim/story.ts";
import type { Weather } from "../sim/weather.ts";
import type { HourlyWinds } from "../sim/windField.ts";
import type { Hour } from "../weather/feeds.ts";
import { EVENING, PRESETS } from "../weather/presets.ts";
import type { PastPick } from "./replay.ts";
import type { Session } from "./session.ts";
import { loadWindow } from "../map/load.ts";
import { infoOf, inWindow, wellInside, windowAt } from "../map/window.ts";

/** What a tap does. "none" just looks. */
export type Tool = "none" | "fire" | "look" | "harden" | "edge" | "space" | "thin" | "break" | "undo" | "tag";
export const BRUSHES: ReadonlySet<Tool> = new Set<Tool>(["thin", "break", "undo"]);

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
  private places!: PlanMap;
  plan!: Plan;
  /** All of them, by place on the whole map. */
  tags: Tag[];
  /** The fire's numbers that have been changed from normal. */
  numbers: Partial<Settings>;
  /** Whether the plan is in force. Turning it off and on shows the same fire with and without it. */
  usePlan = true;
  tool: Tool = "fire";
  tagKind: TagKind = "propane";
  brush = 25;
  fuelShown = false;
  /** How strongly the fuel map and the plan are laid on the ground, 0..1. */
  fades = { fuel: 0.75, plan: 1 };
  /** What has happened in the fire, for the Fire tab's list and the timeline, which works it out. */
  moments: Moment[] = [];
  /** Before the camera goes somewhere, for whatever is holding it. */
  onGo: () => void = () => {};
  /** Go to a moment and its place. The timeline adds a note there. */
  showMoment: (m: Moment) => void = (m) => void this.goTo(m);
  conditions: Conditions;
  wind: WindField | null = null;
  /** The real fire being replayed. */
  past: PastFire | null = null;
  here: PastHere | null = null;
  private pick: PastPick | null = null;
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

  /** Work out homes, roads and the saved plan for the window in `first`. */
  settle() {
    const { meta, features, window: corner } = this.first, info = infoOf(meta, corner), { cell } = info;
    this.land = { info, structures: baseStructures(features, info), roads: roadCells(features, info) };
    this.homes = this.land.structures.filter((s) => s.kind === "home").length;
    this.places = { corner, info, buildings: this.land.structures.map((s) => [(s.col + 0.5) * cell, info.tall - (s.row + 0.5) * cell]) };
    this.plan = loadPlan(this.places);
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
      this.session.move(to, { start: at, weather, before, plan: this.usePlan ? this.plan : emptyPlan(this.plan.land.length), tags: this.simTags });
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
  private was: { conditions: Conditions; usePlan: boolean } | null = null;
  /** Go to where a real fire was, on the land as it was, and start it as it started. */
  async openReplay(pick: PastPick): Promise<void> {
    if (this.moving || this.past) return;
    this.moving = true;
    this.notice(`Getting the ${pick.name} ready…`);
    try {
      const { meta } = this.first, { loadPast, placed } = await import("../map/loadPast.ts"), past = await loadPast(pick.id, meta), window = windowAt(meta, past.starts[0].x, past.starts[0].y);
      this.first = await loadWindow(meta, window);
      this.settle();
      this.was = { conditions: this.conditions, usePlan: this.usePlan };
      Object.assign(this, { past, here: placed(past, window, this.land.info), pick, record: true, usePlan: false }); // as it happened, without anyone's plan
      this.view.setWindow(this.first);
      await this.view.setEdge(this.here!.edge.map((ring) => ring.map(([e, n]) => this.world(e, n))));
      this.startReplay(true);
      this.flyToReplay();
      this.notice("The blue line is where the real fire ended");
    } catch (err) {
      this.notice(`Couldn't load that fire: ${(err as Error).message}. Try again.`);
    } finally {
      this.moving = false;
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
    const spec = { start, weather, before, winds, starts, crews: this.crews, tags: this.simTags, plan: this.usePlan ? this.plan : emptyPlan(this.plan.land.length) };
    if (fresh) this.session.move(w, spec, p);
    else {
      this.session.now = 0;
      this.session.change(spec);
    }
    this.session.playing = true;
    this.changed();
  }
  private get crews() {
    const p = this.past;
    return p && this.record ? { reports: p.reports, firstMinutes: p.crewMinutes, from: this.pick!.early * 60 } : undefined;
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
    this.view.flyTo(stand(e / count + 350, n / count + 4100 * tall, 2100 * tall), stand(e / count + 500, n / count - 500, 0));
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
      this.session.move(home, { start, weather, before, winds, plan: this.usePlan ? this.plan : emptyPlan(this.plan.land.length), tags: this.simTags });
      this.view.flyHome();
      this.changed();
    } catch (err) {
      this.notice(`Couldn't go back: ${(err as Error).message}. Try again.`);
    } finally {
      this.moving = false;
    }
  }
  /** The replay is over: today's weather and plan again. */
  private forget() {
    if (!this.past) return;
    this.past = this.here = this.pick = null;
    void this.view.setEdge([]);
    if (this.was) {
      this.conditions = { ...this.was.conditions, winds: undefined };
      this.usePlan = this.was.usePlan;
    }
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

  /** Hold the clock just after something happened, and look at where. */
  async goTo({ t, col, row }: Pick<Moment, "t" | "col" | "row">) {
    this.session.playing = false;
    this.session.seek(Math.ceil(t / 60) * 60);
    if (col === undefined || row === undefined) return;
    this.onGo();
    const at = this.cellWorld(col, row);
    await this.view.terrain.under(...at);
    this.view.lookAt(...at, 700);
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
  get planEmpty(): boolean {
    const { hardened, clearEdge, land } = this.plan;
    if (hardened.size || clearEdge.size) return false;
    for (let i = 0; i < land.length; i++) if (land[i] !== AS_IS) return false;
    return true;
  }
  /** Save the plan and run the fire again with it. */
  setPlan(p: Plan) {
    this.plan = p;
    this.usePlan = true;
    if (!savePlan(p, this.places)) this.notice("This browser won't save your plan. It will be gone when you close the page.");
    this.runPlan();
  }
  runPlan() {
    this.session.change({ plan: this.usePlan ? this.plan : emptyPlan(this.plan.land.length) });
    this.changed();
  }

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
    if (!(await this.reach(x, z, tool === "fire"))) return;
    switch (tool) {
      case "fire": {
        const [c, r] = this.cell(x, z);
        this.session.ignite(c, r);
        this.rest();
        return;
      }
      case "harden": case "edge": case "space": {
        const k = this.view.buildings.pick(x, z);
        if (k < 0) return this.notice("Tap right on a building");
        const p = this.plan, set = tool === "harden" ? p.hardened : p.clearEdge;
        if (tool === "space") {
          defend(this.land.info, p, this.land.structures[k]);
          set.add(k);
          this.notice("Defensible space added around that building");
        } else {
          const had = set.delete(k);
          if (!had) set.add(k);
          this.notice(`${tool === "harden" ? (had ? "No longer hardened" : "Hardened: Class A roof, ember-proof vents, boxed-in eaves") : had ? "First 5 feet no longer cleared" : "First 5 feet cleared"}`);
        }
        this.setPlan(p);
        return;
      }
      default:
        return;
    }
  }
  /** Paint with the brush, without running the fire yet. Returns the cells it touched. */
  stroke(x: number, z: number): Box {
    const [e, n] = this.place(x, z), w = this.first.window, what = this.tool === "thin" ? THINNED : this.tool === "break" ? CLEARED : AS_IS;
    return paint(this.land.info, this.plan, e - w.x, n - w.y, this.brush, what);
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
export const LAND_COLORS: Record<number, [number, number, number, number]> = { [CLEARED]: [226, 205, 170, 175], [THINNED]: [112, 200, 178, 120], [MOWED]: [176, 224, 120, 140] };
