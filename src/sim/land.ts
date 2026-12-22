// Everything about the ground that never changes during a fire. Built once and shared by every fire on the same map.
import { TerrainWind } from "./wind.ts";

export class Land {
  readonly n: number;
  readonly cell: number;
  readonly lat: number;
  readonly lon: number;
  /** Slope as rise over run, and the map angle of steepest climb (radians, 0 = east, counter-clockwise). */
  readonly tanSlope: Float32Array;
  readonly upslope: Float32Array;
  readonly wind: TerrainWind;

  constructor(elev: Float32Array, n: number, cell: number, lat: number, lon: number) {
    this.n = n;
    this.cell = cell;
    this.lat = lat;
    this.lon = lon;
    this.tanSlope = new Float32Array(n * n);
    this.upslope = new Float32Array(n * n);
    for (let r = 0; r < n; r++) {
      const up = Math.max(0, r - 1), dn = Math.min(n - 1, r + 1);
      for (let c = 0; c < n; c++) {
        const l = Math.max(0, c - 1), q = Math.min(n - 1, c + 1), i = r * n + c;
        const gx = (elev[r * n + q] - elev[r * n + l]) / ((q - l) * cell);
        const gy = (elev[up * n + c] - elev[dn * n + c]) / ((dn - up) * cell); // row 0 is north
        this.tanSlope[i] = Math.hypot(gx, gy);
        this.upslope[i] = Math.atan2(gy, gx);
      }
    }
    this.wind = new TerrainWind(elev, n, cell);
  }
}
