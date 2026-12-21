// Turns the base map plus your changes (fuel treatments, hardened homes, private tags) into what the fire
// simulation runs on: fuel per cell, structures and hazards.
import type { MapData } from "./data.ts";
import type { Structure, Hazard } from "../fire/sim.ts";

export type TagKind = "propane" | "fuel-tank" | "woodpile" | "hay" | "vehicle" | "shed" | "water" | "lawn" | "note";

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
  propane: { label: "Propane tank", short: "P", color: "#ff5a36", effect: "Fails after a few minutes in flames and throws fire about 20 m" },
  "fuel-tank": { label: "Fuel tank", short: "F", color: "#ff2d55", effect: "Fails after several minutes in flames and throws fire about 35 m" },
  woodpile: { label: "Woodpile", short: "W", color: "#c47a2c", effect: "Heavy fuel that burns hot and long beside whatever it touches" },
  hay: { label: "Hay or brush pile", short: "H", color: "#e8c547", effect: "Dense fine fuel that catches embers easily" },
  vehicle: { label: "Vehicle, RV or boat", short: "V", color: "#8e8e93", effect: "Burns like a small building and can light what's next to it" },
  shed: { label: "Shed or outbuilding", short: "S", color: "#a2845e", effect: "A small building the map doesn't show" },
  water: { label: "Pond or water tank", short: "~", color: "#32ade6", effect: "Nothing burns within about 10 m" },
  lawn: { label: "Irrigated lawn", short: "L", color: "#34c759", effect: "Green grass that won't carry fire, about 15 m across" },
  note: { label: "Note", short: "i", color: "#af52de", effect: "Just a note; doesn't change the fire" },
};

export const TREAT_NONE = 0;
export const TREAT_CLEARED = 1;
export const TREAT_THINNED = 2;

/** Your plan: fuel treatments per sim cell and hardened buildings. Kept in this browser. */
export interface Plan {
  treat: Uint8Array;
  hardened: Set<number>;
}

export interface Scenario {
  fuel: Uint8Array;
  structures: Structure[];
  hazards: Hazard[];
  /** Grid cell -> index into data.features.buildings (or -1). */
  buildingOfStructure: number[];
}

export function cellOf(data: MapData, x: number, y: number): [number, number] {
  const { px, cell_m } = data.meta.grid;
  const S = data.meta.size_m;
  return [Math.min(px - 1, Math.max(0, Math.floor(x / cell_m))), Math.min(px - 1, Math.max(0, Math.floor((S - y) / cell_m)))];
}

export function cellCenter(data: MapData, col: number, row: number): [number, number] {
  const { cell_m } = data.meta.grid;
  return [(col + 0.5) * cell_m, data.meta.size_m - (row + 0.5) * cell_m];
}

/** Lighter version of a fuel model, as after thinning, mowing or limbing: same family, lowest load. */
export function thinned(code: number): number {
  if (code >= 101 && code <= 109) return 101; // GR1
  if (code >= 121 && code <= 124) return 121; // GS1
  if (code >= 141 && code <= 149) return 141; // SH1
  if (code >= 161 && code <= 165) return 161; // TU1
  if (code >= 181 && code <= 189) return 181; // TL1
  if (code >= 201 && code <= 204) return 181;
  return code;
}

function pointInRing(x: number, y: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

const HOME_KINDS = new Set(["yes", "house", "residential", "detached", "cabin", "semidetached_house", "farm", "bungalow"]);

/** Footprint cells for each building, worked out once. */
export function buildingCells(data: MapData): number[][] {
  const { px, cell_m } = data.meta.grid;
  return data.features.buildings.map((b) => {
    const xs = b.ring.map((p) => p[0]), ys = b.ring.map((p) => p[1]);
    const [c0, r1] = cellOf(data, Math.min(...xs), Math.min(...ys));
    const [c1, r0] = cellOf(data, Math.max(...xs), Math.max(...ys));
    const cells: number[] = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const [x, y] = cellCenter(data, c, r);
        if (pointInRing(x, y, b.ring)) cells.push(r * px + c);
      }
    }
    if (!cells.length) {
      const cx = xs.reduce((a, v) => a + v, 0) / xs.length;
      const cy = ys.reduce((a, v) => a + v, 0) / ys.length;
      const [c, r] = cellOf(data, cx, cy);
      cells.push(r * px + c);
    }
    void cell_m;
    return cells;
  });
}

export function compose(data: MapData, plan: Plan, tags: Tag[], footprints: number[][]): Scenario {
  const { px, cell_m } = data.meta.grid;
  const fuel = data.fuel.slice();
  const set = (x: number, y: number, code: number) => {
    const [c, r] = cellOf(data, x, y);
    fuel[r * px + c] = code;
  };

  // Paved and graded roads stop low surface fire (dirt tracks narrower than a cell don't).
  for (const road of data.features.roads) {
    if (road.width < 5) continue;
    for (let i = 1; i < road.line.length; i++) {
      const [x0, y0] = road.line[i - 1];
      const [x1, y1] = road.line[i];
      const len = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(len / 2));
      for (let s = 0; s <= steps; s++) {
        const x = x0 + ((x1 - x0) * s) / steps, y = y0 + ((y1 - y0) * s) / steps;
        if (x < 0 || y < 0 || x >= data.meta.size_m || y >= data.meta.size_m) continue;
        set(x, y, 91);
        if (road.width > cell_m) {
          const h = road.width / 2;
          for (const [dx, dy] of [[h, 0], [-h, 0], [0, h], [0, -h]]) {
            const xx = x + dx, yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < data.meta.size_m && yy < data.meta.size_m) set(xx, yy, 91);
          }
        }
      }
    }
  }

  // Your fuel treatments.
  for (let i = 0; i < fuel.length; i++) {
    if (plan.treat[i] === TREAT_CLEARED) fuel[i] = 99;
    else if (plan.treat[i] === TREAT_THINNED) fuel[i] = thinned(fuel[i]);
  }

  const structures: Structure[] = [];
  const buildingOfStructure: number[] = [];
  data.features.buildings.forEach((b, k) => {
    const cells = footprints[k];
    const c = cells.reduce((a, i) => a + (i % px), 0) / cells.length;
    const r = cells.reduce((a, i) => a + Math.floor(i / px), 0) / cells.length;
    structures.push({
      id: k,
      kind: HOME_KINDS.has(b.kind) && b.area >= 70 ? "home" : "outbuilding",
      cells,
      col: c,
      row: r,
      hardened: plan.hardened.has(k),
    });
    buildingOfStructure.push(k);
  });

  // Private tags.
  const hazards: Hazard[] = [];
  const disc = (x: number, y: number, radius: number, code: number) => {
    for (let dy = -radius; dy <= radius; dy += cell_m / 2) {
      for (let dx = -radius; dx <= radius; dx += cell_m / 2) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < data.meta.size_m && yy < data.meta.size_m) set(xx, yy, code);
      }
    }
  };
  for (const t of tags) {
    const [c, r] = cellOf(data, t.x, t.y);
    switch (t.kind) {
      case "propane":
        hazards.push({ kind: "propane", col: c, row: r, radius: 20, label: t.note });
        break;
      case "fuel-tank":
        hazards.push({ kind: "fuel-tank", col: c, row: r, radius: 35, label: t.note });
        break;
      case "woodpile":
        set(t.x, t.y, 203); // SB3: high load activity fuel
        break;
      case "hay":
        set(t.x, t.y, 109); // GR9: very high load grass
        break;
      case "water":
        disc(t.x, t.y, 10, 98);
        break;
      case "lawn":
        disc(t.x, t.y, 8, 93);
        break;
      case "vehicle":
      case "shed":
        structures.push({ id: -1, kind: t.kind === "vehicle" ? "vehicle" : "outbuilding", cells: [r * px + c], col: c, row: r, hardened: false });
        buildingOfStructure.push(-1);
        break;
      case "note":
        break;
    }
  }
  return { fuel, structures, hazards, buildingOfStructure };
}

/** Defensible space around a building: clear to bare ground within ~10 m (Zone 1), thin out to ~30 m (Zone 2). */
export function defensibleSpace(data: MapData, plan: Plan, cells: number[]) {
  const { px, cell_m } = data.meta.grid;
  const R = Math.ceil(30 / cell_m);
  const near = new Set(cells);
  for (const i of cells) {
    const c0 = i % px, r0 = Math.floor(i / px);
    for (let dr = -R; dr <= R; dr++) {
      for (let dc = -R; dc <= R; dc++) {
        const c = c0 + dc, r = r0 + dr;
        if (c < 0 || r < 0 || c >= px || r >= px) continue;
        const j = r * px + c;
        if (near.has(j)) continue;
        const d = Math.hypot(dc, dr) * cell_m;
        if (d <= 10) plan.treat[j] = TREAT_CLEARED;
        else if (d <= 30 && plan.treat[j] !== TREAT_CLEARED) plan.treat[j] = TREAT_THINNED;
      }
    }
  }
}

/** Paint a treatment in a circle (radius in metres) around local x, y. value 0 removes treatments. */
export function paintTreatment(data: MapData, plan: Plan, x: number, y: number, radius: number, value: number) {
  const { px, cell_m } = data.meta.grid;
  const [c0, r0] = cellOf(data, x, y);
  const R = Math.ceil(radius / cell_m);
  for (let dr = -R; dr <= R; dr++) {
    for (let dc = -R; dc <= R; dc++) {
      const c = c0 + dc, r = r0 + dr;
      if (c < 0 || r < 0 || c >= px || r >= px) continue;
      if (Math.hypot(dc, dr) * cell_m > radius + cell_m * 0.5) continue;
      plan.treat[r * px + c] = value;
    }
  }
}
