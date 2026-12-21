// Loads the prepared map data from public/data (see scripts/prep_data.py).
import { decode } from "fast-png";

export interface Meta {
  region: string;
  size_m: number;
  extent_utm: [number, number, number, number];
  center: { lat: number; lon: number };
  grid: { px: number; cell_m: number };
  dem: { px: number; base_m: number; step_m: number; min_m: number; max_m: number };
  photo: { px: number };
  sources: Record<string, { name: string; fetched: string }>;
}

export interface Building {
  id: number;
  kind: string;
  /** Footprint in local metres: x east, y north, from the south-west corner. */
  ring: [number, number][];
  area: number;
  height: number;
}

export interface Features {
  buildings: Building[];
  roads: { id: number; kind: string; name: string; width: number; line: [number, number][] }[];
  streams: { id: number; kind: string; name: string; line: [number, number][] }[];
}

export interface MapData {
  meta: Meta;
  /** Elevation in metres, dem.px squared, row 0 north. */
  dem: Float32Array;
  photo: HTMLImageElement;
  fuel: Uint8Array;
  canopyCover: Uint8Array;
  canopyHeight: Uint8Array;
  features: Features;
}

const url = (f: string) => `${import.meta.env.BASE_URL}data/${f}`;

async function png(f: string) {
  const res = await fetch(url(f));
  if (!res.ok) throw new Error(`couldn't load ${f} (${res.status})`);
  return decode(new Uint8Array(await res.arrayBuffer()));
}

function image(f: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`couldn't load ${f}`));
    img.src = url(f);
  });
}

export async function loadMap(progress: (what: string) => void): Promise<MapData> {
  progress("map info");
  const meta: Meta = await (await fetch(url("meta.json"))).json();
  progress("elevation");
  const [demPng, photo, fuelPng, canopyPng, features] = await Promise.all([
    png("dem.png"),
    image("photo.jpg").then((p) => (progress("aerial photo"), p)),
    png("fuel.png"),
    png("canopy.png"),
    fetch(url("features.json")).then((r) => r.json() as Promise<Features>),
  ]);
  const dem = new Float32Array(demPng.width * demPng.height);
  const src = demPng.data as Uint16Array;
  for (let i = 0; i < dem.length; i++) dem[i] = meta.dem.base_m + src[i] * meta.dem.step_m;
  const n = fuelPng.width;
  const fuel = new Uint8Array(n * n);
  const fsrc = fuelPng.data;
  const fch = fuelPng.channels;
  for (let i = 0; i < n * n; i++) fuel[i] = fsrc[i * fch];
  const canopyCover = new Uint8Array(n * n);
  const canopyHeight = new Uint8Array(n * n);
  const cch = canopyPng.channels;
  for (let i = 0; i < n * n; i++) {
    canopyCover[i] = canopyPng.data[i * cch];
    canopyHeight[i] = canopyPng.data[i * cch + 1];
  }
  return { meta, dem, photo, fuel, canopyCover, canopyHeight, features };
}

/** Bilinear elevation at local metres (x east, y north). */
export function heightAt(data: MapData, x: number, y: number): number {
  const { px } = data.meta.dem;
  const S = data.meta.size_m;
  const fx = Math.min(px - 1.001, Math.max(0, (x / S) * px - 0.5));
  const fy = Math.min(px - 1.001, Math.max(0, ((S - y) / S) * px - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  const d = data.dem;
  const a = d[y0 * px + x0], b = d[y0 * px + x0 + 1], c = d[(y0 + 1) * px + x0], e = d[(y0 + 1) * px + x0 + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + e * tx) * ty;
}
