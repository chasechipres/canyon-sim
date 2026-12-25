// Everything about the ground that never changes during a fire. Built once and shared by every fire on the same map.
import { TerrainWind } from "./wind.ts";

export class Land {
  /** Cells east to west, and north to south. */
  readonly n: number;
  readonly rows: number;
  readonly cell: number;
  readonly lat: number;
  readonly lon: number;
  /** Slope as rise over run, and the map angle of steepest climb (radians, 0 = east, counter-clockwise). */
  readonly tanSlope: Float32Array;
  readonly upslope: Float32Array;
  readonly wind: TerrainWind;
  /** Where the window this one grew from starts in it, and its size, in cells. Luck goes by a cell's place in that one, so
   * it's the same after growing. The whole of it, if it hasn't grown. */
  readonly first: { c: number; r: number; n: number; rows: number };

  /** @param grew the smaller window's land, how many cells further east and south it starts here, and the map's squares, in
   * cells: its wind is kept as it was, so a fire carries on the same. */
  constructor(elev: Float32Array, n: number, cell: number, lat: number, lon: number, grew?: { land: Land; dc: number; dr: number; square: number }) {
    const rows = elev.length / n;
    this.n = n;
    this.rows = rows;
    this.cell = cell;
    this.lat = lat;
    this.lon = lon;
    this.tanSlope = new Float32Array(n * rows);
    this.upslope = new Float32Array(n * rows);
    for (let r = 0; r < rows; r++) {
      const up = Math.max(0, r - 1), dn = Math.min(rows - 1, r + 1);
      for (let c = 0; c < n; c++) {
        const l = Math.max(0, c - 1), q = Math.min(n - 1, c + 1), i = r * n + c;
        const gx = (elev[r * n + q] - elev[r * n + l]) / ((q - l) * cell);
        const gy = (elev[up * n + c] - elev[dn * n + c]) / ((dn - up) * cell); // row 0 is north
        this.tanSlope[i] = Math.hypot(gx, gy);
        this.upslope[i] = Math.atan2(gy, gx);
      }
    }
    if (grew) {
      const { land, dc, dr, square } = grew, { first } = land;
      this.first = { ...first, c: first.c + dc, r: first.r + dr };
      this.wind = land.wind.wider(elev, n, cell, dc, dr, square, Math.min(first.n, first.rows));
    } else {
      this.first = { c: 0, r: 0, n, rows };
      this.wind = new TerrainWind(elev, n, cell);
    }
  }
}
