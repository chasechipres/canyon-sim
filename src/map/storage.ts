// Tags and your protection plan live only in this browser. Tags can describe real people's homes, so they are never
// uploaded, never part of the site and never committed. Export them to a file to keep a copy or move them.
import { TAG_KINDS, emptyPlan, type Plan, type Tag, type TagKind } from "./scenario.ts";

const TAGS = "canyon-sim.tags.v1"; // the first version's name, so its tags still load
const PLAN = "canyon-sim.plan.v2";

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

export function planToJson(p: Plan) {
  const land: [number, number][] = [];
  p.land.forEach((v, i) => v && land.push([i, v]));
  return { land, hardened: [...p.hardened], clearEdge: [...p.clearEdge] };
}
export function planFromJson(v: unknown, cells: number): Plan {
  const p = emptyPlan(cells), j = v as Partial<ReturnType<typeof planToJson>> | null;
  for (const [i, k] of j?.land ?? []) if (i >= 0 && i < cells && k >= 0 && k <= 3) p.land[i] = k;
  for (const k of j?.hardened ?? []) p.hardened.add(k);
  for (const k of j?.clearEdge ?? []) p.clearEdge.add(k);
  return p;
}
export function loadPlan(cells: number): Plan {
  try {
    return planFromJson(read(PLAN), cells);
  } catch {
    return emptyPlan(cells);
  }
}
export const savePlan = (p: Plan) => write(PLAN, planToJson(p));
