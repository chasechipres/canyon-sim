// Tags and your protection plan live only in this browser. Tags can describe real people's homes, so they are never
// uploaded, never part of the site and never committed. Export them to a file to keep a copy or move them.
import { TAG_KINDS, cellAt, emptyPlan, type MapInfo, type Plan, type Tag, type TagKind } from "./scenario.ts";
import { readSettings, type Settings } from "../sim/settings.ts";

const TAGS = "canyon-sim.tags.v1"; // the first version's name, so its tags still load
const SETTINGS = "canyon-sim.settings.v1";
const PLAN = "canyon-sim.plan.v3", OLD_PLAN = "canyon-sim.plan.v2";

const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};
/** False when the browser won't store it (private window, full disk). */
const write = (key: string, v: unknown): boolean => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
};

/** Keep only what is really a tag on this map. Throws if there's no list of tags at all. */
export function readTags(v: unknown, size: number): Tag[] {
  const list = Array.isArray(v) ? v : (v as { tags?: unknown } | null)?.tags;
  if (!Array.isArray(list)) throw new Error("That file has no map tags in it");
  const on = (x: unknown) => typeof x === "number" && x >= 0 && x <= size;
  return list
    .filter((t) => t && on(t.x) && on(t.y) && Object.hasOwn(TAG_KINDS, String(t.kind)))
    .map((t, k) => ({ id: String(t.id ?? `${Date.now()}-${k}`), kind: t.kind as TagKind, x: t.x, y: t.y, note: String(t.note ?? "").slice(0, 200), created: String(t.created ?? "") }));
}

export function loadTags(size: number): Tag[] {
  try {
    return readTags(read(TAGS) ?? [], size);
  } catch {
    return [];
  }
}
export const saveTags = (tags: Tag[]) => write(TAGS, tags);

/** Add tags from a file to the ones here; the file wins where both have the same tag. */
export function mergeTags(have: Tag[], add: Tag[]): Tag[] {
  const ids = new Set(add.map((t) => t.id));
  return [...have.filter((t) => !ids.has(t.id)), ...add];
}

/** What a plan needs to know about the map: its grid, and the middle of each building in local metres. */
export interface PlanMap {
  info: MapInfo;
  buildings: [number, number][];
}

/** Plans are saved by place, in metres from the south-west corner, so they still fit when the map grows or is rebuilt. */
export function planToJson(p: Plan, { info: m, buildings }: PlanMap) {
  const land: [number, number, number][] = [];
  p.land.forEach((v, i) => v && land.push([((i % m.n) + 0.5) * m.cell, m.size - (((i / m.n) | 0) + 0.5) * m.cell, v]));
  const at = (set: Set<number>) => [...set].filter((k) => buildings[k]).map((k): [number, number] => [Math.round(buildings[k][0]), Math.round(buildings[k][1])]);
  return { land, hardened: at(p.hardened), clearEdge: at(p.clearEdge) };
}
export function planFromJson(v: unknown, { info: m, buildings }: PlanMap): Plan {
  const p = emptyPlan(m.n ** 2), j = v as Partial<ReturnType<typeof planToJson>> | null;
  for (const [x, y, k] of j?.land ?? []) {
    if (!(x >= 0 && y >= 0 && x <= m.size && y <= m.size && k >= 0 && k <= 3)) continue;
    const [c, r] = cellAt(m, x, y);
    p.land[r * m.n + c] = k;
  }
  const find = (list: [number, number][] | undefined, set: Set<number>) => {
    for (const [x, y] of list ?? []) {
      let best = -1, bd = 15; // the same building, even if its outline was redrawn
      buildings.forEach(([bx, by], k) => {
        const d = Math.hypot(bx - x, by - y);
        if (d < bd) [best, bd] = [k, d];
      });
      if (best >= 0) set.add(best);
    }
  };
  find(j?.hardened, p.hardened);
  find(j?.clearEdge, p.clearEdge);
  return p;
}
/** Plans saved before the map grew count cells on a 5 km square with the same south-west corner. Buildings were kept by
 * their place in a list that has since changed, so only painted ground carries over. */
export function fromOldPlan(v: unknown): unknown {
  const land = (v as { land?: [number, number][] } | null)?.land ?? [];
  return { land: land.map(([i, k]) => [((i % 500) + 0.5) * 10, 5000 - (((i / 500) | 0) + 0.5) * 10, k]) };
}
export function loadPlan(map: PlanMap): Plan {
  try {
    return planFromJson(read(PLAN) ?? fromOldPlan(read(OLD_PLAN)), map);
  } catch {
    return emptyPlan(map.info.n ** 2);
  }
}
export const savePlan = (p: Plan, map: PlanMap) => write(PLAN, planToJson(p, map));

export const loadSettings = (): Partial<Settings> => readSettings(read(SETTINGS));
export const saveSettings = (s: Partial<Settings>) => write(SETTINGS, s);
