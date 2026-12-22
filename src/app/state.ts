// What the app knows, and the changes the panels can make. Panels listen for "change" and redraw themselves.
import type { FirstLook } from "../map/load.ts";
import { loadPlan, loadSettings, loadTags, savePlan, saveSettings, saveTags, type PlanMap } from "../map/storage.ts";
import { AS_IS, CLEARED, MOWED, THINNED, baseStructures, cellAt, defend, emptyPlan, paint, roadCells, type Base, type Plan, type Tag, type TagKind } from "../map/scenario.ts";
import type { View } from "../scene/view.ts";
import type { Box, WindField } from "../sim/messages.ts";
import type { Settings } from "../sim/settings.ts";
import type { Weather } from "../sim/weather.ts";
import type { HourlyWinds } from "../sim/windField.ts";
import type { Hour } from "../weather/feeds.ts";
import { PRESETS } from "../weather/presets.ts";
import type { Session } from "./session.ts";

export type Tool = "fire" | "look" | "harden" | "edge" | "space" | "thin" | "break" | "undo" | "tag";
export const BRUSHES: ReadonlySet<Tool> = new Set<Tool>(["thin", "break", "undo"]);

export interface Conditions {
  label: string;
  start: number;
  weather: Weather | Hour[];
  before: Hour[];
  /** A wind for each part of the map, when the weather model gave one. */
  winds?: HourlyWinds;
}

export class App {
  readonly first: FirstLook;
  readonly view: View;
  readonly session: Session;
  readonly land: Pick<Base, "info" | "structures" | "roads">;
  readonly homes: number;
  private readonly places: PlanMap;
  plan: Plan;
  tags: Tag[];
  /** The fire's numbers that have been changed from normal. */
  numbers: Partial<Settings>;
  /** Whether the plan is in force. Turning it off and on shows the same fire with and without it. */
  usePlan = true;
  tool: Tool = "fire";
  tagKind: TagKind = "propane";
  brush = 25;
  fuelShown = false;
  conditions: Conditions;
  wind: WindField | null = null;
  private readonly hearers = new Set<() => void>();
  private noticeEnds = 0;
  onNotice: (text: string) => void = () => {};

  constructor(first: FirstLook, view: View, session: Session) {
    this.first = first;
    this.view = view;
    this.session = session;
    const { px: n, cell_m: cell } = first.meta.grid, info = { n, cell, size: first.meta.size_m };
    this.land = { info, structures: baseStructures(first.features, info), roads: roadCells(first.features, info) };
    this.homes = this.land.structures.filter((s) => s.kind === "home").length;
    this.places = { info, buildings: this.land.structures.map((s) => [(s.col + 0.5) * cell, info.size - (s.row + 0.5) * cell]) };
    this.plan = loadPlan(this.places);
    this.tags = loadTags(first.meta.size_m);
    this.numbers = loadSettings();
    this.conditions = presetConditions(PRESETS[1].id);
  }

  on(f: () => void) {
    this.hearers.add(f);
  }
  changed() {
    this.hearers.forEach((f) => f());
  }
  /** A short message near the top of the screen. */
  notice(text: string) {
    this.noticeEnds = performance.now() + 5000;
    this.onNotice(text);
  }
  tickNotice() {
    if (this.noticeEnds && performance.now() > this.noticeEnds) {
      this.noticeEnds = 0;
      this.onNotice("");
    }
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

  get planEmpty(): boolean {
    return !this.plan.hardened.size && !this.plan.clearEdge.size && !this.plan.land.some((v) => v !== AS_IS);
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
    this.numbers = s;
    if (!saveSettings(s)) this.notice("This browser won't save your settings. They will be gone when you close the page.");
    this.session.change({ settings: s });
    this.changed();
  }

  setTags(t: Tag[]) {
    this.tags = t;
    if (!saveTags(t)) this.notice("This browser won't save your tags. Export them before you close the page.");
    this.session.change({ tags: t });
    this.changed();
  }

  /** Keep edited notes. The fire doesn't read them, so nothing runs again. */
  saveNotes() {
    if (!saveTags(this.tags)) this.notice("This browser won't save your notes. Export them before you close the page.");
  }

  /** World position to fire cell. */
  cell(x: number, z: number): [number, number] {
    const S = this.land.info.size;
    return cellAt(this.land.info, x + S / 2, S / 2 - z);
  }

  /** Do what the current tool does at a tapped spot. */
  tap(x: number, z: number) {
    const { info } = this.land, S = info.size;
    switch (this.tool) {
      case "fire": {
        const [c, r] = this.cell(x, z);
        this.session.ignite(c, r);
        this.changed();
        return;
      }
      case "tag":
        this.setTags([...this.tags, { id: `${Date.now()}-${this.tags.length}`, kind: this.tagKind, x: x + S / 2, y: S / 2 - z, note: "", created: new Date().toISOString() }]);
        return;
      case "harden": case "edge": case "space": {
        const k = this.view.buildings.pick(x, z);
        if (k < 0) return this.notice("Tap right on a building");
        const p = this.plan, set = this.tool === "harden" ? p.hardened : p.clearEdge;
        if (this.tool === "space") {
          defend(info, p, this.land.structures[k]);
          set.add(k);
          this.notice("Defensible space added around that building");
        } else {
          const had = set.delete(k);
          if (!had) set.add(k);
          this.notice(`${this.tool === "harden" ? (had ? "No longer hardened" : "Hardened: Class A roof, ember-proof vents, boxed-in eaves") : had ? "First 5 feet no longer cleared" : "First 5 feet cleared"}`);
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
    const S = this.land.info.size, what = this.tool === "thin" ? THINNED : this.tool === "break" ? CLEARED : AS_IS;
    return paint(this.land.info, this.plan, x + S / 2, S / 2 - z, this.brush, what);
  }
}

export function presetConditions(id: string): Conditions {
  const p = PRESETS.find((x) => x.id === id) ?? PRESETS[1];
  return { label: p.label, start: Date.parse(p.date), weather: p.weather, before: [] };
}

/** Real hours from a chosen start: the days before set how dry the fuel is. */
export function hourConditions(label: string, start: number, hours: Hour[], winds?: HourlyWinds): Conditions {
  return { label, start, winds, weather: hours.filter((x) => x.time.getTime() > start - 2 * 3600e3), before: hours.filter((x) => x.time.getTime() < start) };
}
export const LAND_COLORS: Record<number, [number, number, number, number]> = { [CLEARED]: [226, 205, 170, 175], [THINNED]: [112, 200, 178, 120], [MOWED]: [176, 224, 120, 140] };
