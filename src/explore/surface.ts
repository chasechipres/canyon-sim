// The height of the ground as it's drawn. What stands on it is seen from a few metres away, so a hand's width matters: the picture's
// ground is coarser than the map's, and the film look lays an evened-out road on top.
import type { View } from "../scene/view.ts";

export function surfaceAt({ terrain: t, roadside }: View, x: number, z: number): number {
  const road = roadside?.group.parent && roadside.group.visible ? roadside.heightAt(x, z) : null;
  if (road !== null) return road;
  const c = ((x - t.edge.west) / t.fineSide) | 0, r = ((z - t.edge.north) / t.fineSide) | 0, tile = t.best[r * t.across + c];
  if (!tile?.mesh) return t.heightAt(x, z);
  const n = t.segments, y = tile.mesh.geometry.getAttribute("position").array, u = Math.min(n - 1e-3, Math.max(0, ((x - tile.left) / tile.side) * n)), v = Math.min(n - 1e-3, Math.max(0, ((z - tile.top) / tile.side) * n));
  const i = u | 0, j = v | 0, p = u - i, q = v - j, at = (a: number, b: number) => y[3 * ((j + b) * (n + 1) + i + a) + 1];
  // Each cell is two triangles, split from the north-east corner to the south-west one.
  return p + q < 1 ? at(0, 0) + p * (at(1, 0) - at(0, 0)) + q * (at(0, 1) - at(0, 0)) : at(1, 1) + (1 - p) * (at(0, 1) - at(1, 1)) + (1 - q) * (at(1, 0) - at(1, 1));
}
