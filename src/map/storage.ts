// Your tags and plan live only in this browser (localStorage). Tags can describe real people's homes, so they
// are never uploaded, never part of the site and never committed: export them to a file if you want a copy.
import type { Plan, Tag, TagKind } from "./scenario.ts";
import { TAG_KINDS } from "./scenario.ts";

const TAGS_KEY = "canyon-sim.tags.v1";
const PLAN_KEY = "canyon-sim.plan.v1";

export function loadTags(): Tag[] {
  try {
    const raw = localStorage.getItem(TAGS_KEY);
    if (!raw) return [];
    return validTags(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveTags(tags: Tag[]) {
  localStorage.setItem(TAGS_KEY, JSON.stringify(tags));
}

export function validTags(v: unknown): Tag[] {
  const list = Array.isArray(v) ? v : (v as { tags?: unknown })?.tags;
  if (!Array.isArray(list)) throw new Error("not a tags file");
  return list
    .filter((t) => t && typeof t.x === "number" && typeof t.y === "number" && (t.kind as string) in TAG_KINDS)
    .map((t) => ({
      id: String(t.id ?? crypto.randomUUID()),
      kind: t.kind as TagKind,
      x: t.x,
      y: t.y,
      note: String(t.note ?? "").slice(0, 200),
      created: String(t.created ?? new Date().toISOString()),
    }));
}

export function exportTags(tags: Tag[], region: string) {
  const blob = new Blob([JSON.stringify({ app: "canyon-sim", region, tags }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "canyon-sim.tags.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function loadPlan(cells: number): Plan {
  const plan: Plan = { treat: new Uint8Array(cells), hardened: new Set() };
  try {
    const raw = localStorage.getItem(PLAN_KEY);
    if (!raw) return plan;
    const p = JSON.parse(raw) as { treat: [number, number][]; hardened: number[] };
    for (const [i, v] of p.treat ?? []) if (i >= 0 && i < cells) plan.treat[i] = v;
    for (const h of p.hardened ?? []) plan.hardened.add(h);
  } catch {
    // start fresh
  }
  return plan;
}

export function savePlan(plan: Plan) {
  const treat: [number, number][] = [];
  plan.treat.forEach((v, i) => v && treat.push([i, v]));
  localStorage.setItem(PLAN_KEY, JSON.stringify({ treat, hardened: [...plan.hardened] }));
}
