// The weather model's winds for the app's own map: which part of the model to ask for, and where each fire cell falls.
import type { Meta } from "../map/decode.ts";
import type { HourlyWinds } from "../sim/windField.ts";
import type { ask } from "./feeds.ts";
import { fetchModel, modelWinds, type ModelRun } from "./hrrr.ts";

type Square = Pick<Meta, "center" | "focus" | "size_m" | "grid">;

/** Latitude and longitude of a fire cell. Flat-earth from the map's known point: under 100 m out at the corners. */
export function placeOf(m: Square): (col: number, row: number) => { lat: number; lon: number } {
  const { lat, lon } = m.center, north = 111045, east = 111320 * Math.cos((lat * Math.PI) / 180);
  return (col, row) => {
    const x = (col + 0.5) * m.grid.cell_m - m.focus[0], y = m.size_m - (row + 0.5) * m.grid.cell_m - m.focus[1];
    return { lat: lat + y / north, lon: lon + x / east };
  };
}

/** The newest model run over the map, and its winds as the fire takes them. */
export async function liveWinds(m: Square, get?: typeof ask): Promise<{ run: ModelRun; winds: HourlyWinds }> {
  const at = placeOf(m), n = m.grid.px, nw = at(0, 0), se = at(n - 1, n - 1);
  const run = await fetchModel({ south: se.lat, north: nw.lat, west: nw.lon, east: se.lon }, new Date(), get);
  return { run, winds: modelWinds(run, n, at) };
}
