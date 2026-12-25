// Tags live only in this browser. Tags can describe real people's homes, so they are never
// uploaded, never part of the site and never committed. Export them to a file to keep a copy or move them.
import type { Meta } from "./decode.ts";
import { TAG_KINDS, type Tag, type TagKind } from "./scenario.ts";
import { readSettings, type Settings } from "../sim/settings.ts";

const TAGS = "canyon-sim.tags.v1"; // the first version's name, so its tags still load
const SETTINGS = "canyon-sim.settings.v1";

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
export function readTags(v: unknown, [west, south, east, north]: Meta["whole"]): Tag[] {
  const list = Array.isArray(v) ? v : (v as { tags?: unknown } | null)?.tags;
  if (!Array.isArray(list)) throw new Error("That file has no map tags in it");
  const on = (x: unknown, low: number, high: number) => typeof x === "number" && x >= low && x <= high;
  return list
    .filter((t) => t && on(t.x, west, east) && on(t.y, south, north) && Object.hasOwn(TAG_KINDS, String(t.kind)))
    .map((t, k) => ({ id: String(t.id ?? `${Date.now()}-${k}`), kind: t.kind as TagKind, x: t.x, y: t.y, note: String(t.note ?? "").slice(0, 200), created: String(t.created ?? "") }));
}

export function loadTags(whole: Meta["whole"]): Tag[] {
  try {
    return readTags(read(TAGS) ?? [], whole);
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

export const loadSettings = (): Partial<Settings> => readSettings(read(SETTINGS));
export const saveSettings = (s: Partial<Settings>) => write(SETTINGS, s);
