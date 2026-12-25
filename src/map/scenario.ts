// Turns the base map, a protection plan and private tags into what the fire runs on.
import type { Features, Grids } from "./decode.ts";
import type { Hazard, Structure } from "../sim/fire.ts";
import type { Box } from "../sim/messages.ts";

export type TagKind = "propane" | "fuel-tank" | "woodpile" | "hay" | "vehicle" | "shed" | "water" | "lawn" | "note";

/** Something the map doesn't know. Private: see storage.ts. */
export interface Tag {
  id: string;
  kind: TagKind;
  /** Local metres: x east, y north from the south-west corner. */
  x: number;
  y: number;
  note: string;
  created: string;
}

export const TAG_KINDS: Record<TagKind, { label: string; short: string; color: string; effect: string }> = {
  propane: { label: "Propane tank", short: "P", color: "#ff6b4a", effect: "In a fire it vents burning gas after a few minutes, or bursts" },
  "fuel-tank": { label: "Fuel tank", short: "F", color: "#ff4d79", effect: "Takes longer to fail, and throws burning fuel" },
  woodpile: { label: "Woodpile", short: "W", color: "#d08b45", effect: "Burns hot and long beside whatever it touches" },
  hay: { label: "Hay or brush pile", short: "H", color: "#e8c547", effect: "Catches embers easily and flares up" },
  vehicle: { label: "Vehicle, RV or boat", short: "V", color: "#a9adb8", effect: "Burns like a small building" },
  shed: { label: "Shed or outbuilding", short: "S", color: "#b59a73", effect: "A small building the map doesn't show" },
  water: { label: "Pond or water tank", short: "~", color: "#4db8ea", effect: "Nothing burns within 10 m" },
  lawn: { label: "Watered lawn", short: "L", color: "#58c96b", effect: "Green grass that won't carry fire, about 16 m across" },
  note: { label: "Note", short: "i", color: "#b98ae0", effect: "Only a note; doesn't change the fire" },
};

export const AS_IS = 0;
/** Cut to bare ground: a fuel break. */
export const CLEARED = 1;
/** Mowed, limbed up and spaced out. */
export const THINNED = 2;
/** Yard: short grass, no brush, trees limbed up high. */
export const MOWED = 3;

export interface Plan {
  /** AS_IS, CLEARED, THINNED or MOWED per cell. */
  land: Uint8Array;
  /** Building numbers (index in features.buildings). */
  hardened: Set<number>;
  clearEdge: Set<number>;
}

export const emptyPlan = (cells: number): Plan => ({ land: new Uint8Array(cells), hardened: new Set(), clearEdge: new Set() });
export const copyPlan = (p: Plan): Plan => ({ land: p.land.slice(), hardened: new Set(p.hardened), clearEdge: new Set(p.clearEdge) });

/** The size of a fire window. */
export interface MapInfo {
  /** East to west and north to south, m. */
  wide: number;
  tall: number;
  /** Cells east to west and north to south, and the side of one, m. */
  n: number;
  rows: number;
  cell: number;
}

export function cellAt(m: MapInfo, x: number, y: number): [number, number] {
  const f = (v: number, most: number) => Math.min(most - 1, Math.max(0, Math.floor(v / m.cell)));
  return [f(x, m.n), f(m.tall - y, m.rows)];
}

/** The same fuel after thinning or limbing up: the lightest of its family. Cut brush becomes grass with low shrubs, as it grows back. */
export function thinned(code: number): number {
  if (code >= 101 && code <= 109) return 101;
  if (code >= 121 && code <= 124) return 121;
  if (code >= 142 && code <= 149) return 121;
  if (code >= 161 && code <= 165) return 161;
  if (code >= 181 && code <= 204) return 181;
  return code;
}

function inside(x: number, y: number, ring: [number, number][]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

const HOME_KINDS = new Set(["yes", "house", "residential", "detached", "cabin", "semidetached_house", "farm", "bungalow"]);

/** Buildings as the fire sees them, in the same order as features.buildings. */
export function baseStructures(f: Features, m: MapInfo): Structure[] {
  return f.buildings.map((b) => {
    const xs = b.ring.map((p) => p[0]), ys = b.ring.map((p) => p[1]);
    const cx = xs.reduce((a, v) => a + v, 0) / xs.length, cy = ys.reduce((a, v) => a + v, 0) / ys.length;
    const [c0, r1] = cellAt(m, Math.min(...xs), Math.min(...ys)), [c1, r0] = cellAt(m, Math.max(...xs), Math.max(...ys));
    const cells: number[] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      if (inside((c + 0.5) * m.cell, m.tall - (r + 0.5) * m.cell, b.ring)) cells.push(r * m.n + c);
    }
    const [c, r] = cellAt(m, cx, cy);
    if (!cells.length) cells.push(r * m.n + c);
    // The maps rarely say what a building is. Take anything the size of a small house or bigger for a home.
    const home = HOME_KINDS.has(b.kind) && b.area >= 70;
    return { kind: home ? "home" as const : "outbuilding" as const, cells, col: cx / m.cell - 0.5, row: (m.tall - cy) / m.cell - 0.5, hardened: false, clearEdge: false };
  });
}

/** Cells under paved and graded roads: how wide the road is there, m, or 0. Tracks are too narrow to stop a fire. */
export function roadCells(f: Features, m: MapInfo): Uint8Array {
  const out = new Uint8Array(m.n * m.rows);
  for (const road of f.roads) {
    if (road.width < 5) continue;
    const half = Math.max(0, road.width / 2 - m.cell * 0.4);
    for (let i = 1; i < road.line.length; i++) {
      const [x0, y0] = road.line[i - 1], [x1, y1] = road.line[i];
      const len = Math.hypot(x1 - x0, y1 - y0) || 1, steps = Math.ceil(len / 2);
      const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      for (let s = 0; s <= steps; s++) {
        for (const o of half ? [-half, 0, half] : [0]) {
          const x = x0 + ((x1 - x0) * s) / steps + nx * o, y = y0 + ((y1 - y0) * s) / steps + ny * o;
          if (x < 0 || y < 0 || x >= m.wide || y >= m.tall) continue;
          const [c, r] = cellAt(m, x, y);
          out[r * m.n + c] = Math.max(out[r * m.n + c], Math.min(255, Math.round(road.width)));
        }
      }
    }
  }
  return out;
}

export interface Base {
  info: MapInfo;
  grids: Grids;
  structures: Structure[];
  roads: Uint8Array;
}

export interface Scene {
  fuel: Uint8Array;
  tallCover: Uint8Array;
  tallHeight: Float32Array;
  canopyBase: Float32Array;
  canopyDensity: Float32Array;
  /** The map's buildings first, in order, then tagged sheds and vehicles. */
  structures: Structure[];
  hazards: Hazard[];
}

export function compose(base: Base, plan: Plan, tags: Tag[]): Scene {
  const { info: m, grids } = base;
  // Only a plan changes the trees. Without one they're the map's own: a big window has no room to spare for a second copy.
  const planned = plan.land.some((p) => p), own = <T extends Uint8Array | Float32Array>(a: T) => (planned ? (a.slice() as T) : a);
  const fuel = grids.fuel.slice(), tallCover = own(grids.tallCover), canopyBase = own(grids.canopyBase), canopyDensity = own(grids.canopyDensity);
  for (let i = 0; i < fuel.length; i++) {
    if (base.roads[i]) fuel[i] = 91;
    const p = plan.land[i];
    if (p === CLEARED) {
      fuel[i] = 99;
      tallCover[i] = 0;
      canopyDensity[i] = 0;
    } else if (p === MOWED) {
      if (fuel[i] > 101 || fuel[i] < 91) fuel[i] = 101;
      tallCover[i] = Math.round(tallCover[i] * 0.5);
      canopyDensity[i] = 0;
    } else if (p === THINNED) {
      // Trees spaced apart and limbed up: a crown fire drops to the ground (estimate: half the crown fuel, 2 m higher).
      fuel[i] = thinned(fuel[i]);
      tallCover[i] = Math.round(tallCover[i] * 0.6);
      canopyDensity[i] *= 0.5;
      canopyBase[i] += 2;
    }
  }
  const structures: Structure[] = base.structures.map((s, k) => ({ ...s, hardened: plan.hardened.has(k), clearEdge: plan.clearEdge.has(k) }));
  const hazards: Hazard[] = [];
  const under = new Set(structures.flatMap((s) => s.cells));
  const put = (x: number, y: number, radius: number, code: number) => {
    const [c0, r0] = cellAt(m, x, y), R = Math.ceil(radius / m.cell);
    for (let r = r0 - R; r <= r0 + R; r++) for (let c = c0 - R; c <= c0 + R; c++) {
      if (c < 0 || r < 0 || c >= m.n || r >= m.rows) continue;
      if ((c !== c0 || r !== r0) && Math.hypot((c + 0.5) * m.cell - x, m.tall - (r + 0.5) * m.cell - y) > radius) continue;
      fuel[r * m.n + c] = code;
    }
  };
  for (const t of tags) {
    const [col, row] = cellAt(m, t.x, t.y);
    switch (t.kind) {
      case "propane": case "fuel-tank": hazards.push({ kind: t.kind, col, row }); break;
      case "woodpile": put(t.x, t.y, 0, 203); break; // SB3: heavy cut wood
      case "hay": put(t.x, t.y, 0, 109); break; // GR9: very heavy grass
      case "water": put(t.x, t.y, 10, 98); break;
      case "lawn": put(t.x, t.y, 8, 93); break;
      case "vehicle": case "shed": {
        const i = row * m.n + col;
        if (under.has(i)) break; // already part of a building
        under.add(i);
        structures.push({ kind: t.kind === "vehicle" ? "vehicle" : "outbuilding", cells: [i], col, row, hardened: false, clearEdge: false });
        break;
      }
      case "note": break;
    }
  }
  return { fuel, tallCover, tallHeight: grids.tallHeight, canopyBase, canopyDensity, structures, hazards };
}

/** Paint a treatment in a circle around x, y. Returns the square of cells it's in. */
export function paint(m: MapInfo, plan: Plan, x: number, y: number, radius: number, what: number): Box {
  const [c0, r0] = cellAt(m, x, y), R = Math.ceil(radius / m.cell);
  const left = Math.max(0, c0 - R), right = Math.min(m.n - 1, c0 + R), top = Math.max(0, r0 - R), bottom = Math.min(m.rows - 1, r0 + R);
  for (let r = top; r <= bottom; r++) {
    for (let c = left; c <= right; c++) {
      if (Math.hypot(c - c0, r - r0) * m.cell <= radius) plan.land[r * m.n + c] = what;
    }
  }
  return { c: left, r: top, w: right - left + 1, h: bottom - top + 1 };
}

/** Defensible space: mowed within 10 m of the walls, thinned to 30 m (Utah and NFPA home ignition zones). */
export function defend(m: MapInfo, plan: Plan, s: Structure) {
  const R = Math.ceil(30 / m.cell);
  for (const i of s.cells) {
    const c0 = i % m.n, r0 = Math.floor(i / m.n);
    for (let r = Math.max(0, r0 - R); r <= Math.min(m.rows - 1, r0 + R); r++) {
      for (let c = Math.max(0, c0 - R); c <= Math.min(m.n - 1, c0 + R); c++) {
        const d = Math.hypot(c - c0, r - r0) * m.cell, j = r * m.n + c;
        if (plan.land[j] === CLEARED) continue;
        if (d <= 10) plan.land[j] = MOWED;
        else if (d <= 30 && plan.land[j] !== MOWED) plan.land[j] = THINNED;
      }
    }
  }
}
