// Turns the base map and private tags into what the fire runs on.
import type { Features, Grids } from "./decode.ts";
import type { Hazard, Structure } from "../sim/fire.ts";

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
    return { kind: home ? "home" as const : "outbuilding" as const, cells, col: cx / m.cell - 0.5, row: (m.tall - cy) / m.cell - 0.5 };
  });
}

/** Cells under paved and graded roads. Tracks are narrower than a cell and don't stop a fire. */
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
          out[r * m.n + c] = 1;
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

export function compose(base: Base, tags: Tag[]): Scene {
  const { info: m, grids: { tallCover, tallHeight, canopyBase, canopyDensity, ...grids } } = base, fuel = grids.fuel.slice();
  for (let i = 0; i < fuel.length; i++) if (base.roads[i]) fuel[i] = 91;
  const structures = [...base.structures];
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
        structures.push({ kind: t.kind === "vehicle" ? "vehicle" : "outbuilding", cells: [i], col, row });
        break;
      }
      case "note": break;
    }
  }
  return { fuel, tallCover, tallHeight, canopyBase, canopyDensity, structures, hazards };
}
