// The radio towers on Lewis Peak and the equipment sheds under them (data/masts.json). The lidar has them, but the map's own files
// leave towers out and don't say which buildings aren't homes. scripts/masts.py looks for more. No browser or three.js here.
import listed from "../../data/masts.json" with { type: "json" };
import type { Building, Meta, Roof } from "./decode.ts";

export interface Mast {
  at: number[];
  /** Metres above sea level, and above the ground. */
  ground: number;
  top: number;
  /** How much of that is a thin aerial on top, m. */
  whip?: number;
  /** Width of a side at the bottom and the top, m. */
  foot: number;
  head: number;
  /** Height, the way it points in degrees from north, and width. */
  dishes: number[][];
  /** Height of a ring of antennas, and how far it stands out. */
  frames: number[][];
}
const here = (meta: Meta) => String(meta.corner_utm) === String(listed.corner_utm);
export const mastsOn = (meta: Meta): Mast[] => (here(meta) ? listed.masts : []);

/** A building this near a tower is there for the tower, m. By eye: on Lewis Peak the furthest is 18 m off. */
const BESIDE = 25;
/** Pale grey, by eye, like the sheds in the photo. */
const PALE = [196, 198, 196];

const squareAt = ({ whole: [west, , , north], square_m }: Meta, x: number, y: number) => `${Math.floor((x - west) / square_m)}-${Math.floor((north - y) / square_m)}`;

/** The outlines of what stands in a square for a car to go round: its buildings, the sheds and the towers' feet. */
export function standing(meta: Meta, square: string, buildings: Building[]): Pick<Building, "ring" | "kind">[] {
  const feet = mastsOn(meta).filter(({ at: [x, y] }) => squareAt(meta, x, y) === square).map(({ at: [x, y], foot }) => {
    const h = foot / 2;
    return { kind: "mast", ring: [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]] as [number, number][] };
  });
  return [...withSheds(meta, square, buildings, []).buildings, ...feet];
}

/** A square's buildings and roofs with the sheds that no map has, all sheds marked as such: they get no windows, lights or decks. */
export function withSheds(meta: Meta, square: string, buildings: Building[], roofs: Roof[]): { buildings: Building[]; roofs: Roof[] } {
  const masts = mastsOn(meta);
  if (!masts.length) return { buildings, roofs };
  const out = buildings.map((b) => {
    const [x, y] = [0, 1].map((i) => b.ring.reduce((s, p) => s + p[i], 0) / b.ring.length);
    return masts.some(({ at }) => Math.hypot(at[0] - x, at[1] - y) < BESIDE) ? { ...b, kind: "shed" } : b;
  });
  const tops = [...roofs];
  listed.sheds.forEach(({ at: [x, y], size: [long, wide], turn, tall, ground }, k) => {
    if (squareAt(meta, x, y) !== square) return;
    const c = Math.cos((turn * Math.PI) / 180), s = Math.sin((turn * Math.PI) / 180);
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]): [number, number] => [x + (u * long * c - v * wide * s) / 2, y + (u * long * s + v * wide * c) / 2]);
    // Numbered clear of every map's own.
    out.push({ id: -2_000_001 - k, kind: "shed", ring, area: long * wide, height: tall, floor: ground, rgb: PALE });
    tops.push({ b: out.length - 1, xy: ring.flat().map((v) => v * 100), faces: [{ c: [0, 1, 2, 3], h: Array(4).fill(tall * 100), rgb: PALE }], off: 0 });
  });
  return { buildings: out, roofs: tops };
}
