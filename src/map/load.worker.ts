// Unpacks the big map files away from the page, so the view stays smooth while detail arrives.
import { decodeElevation, decodeTrees, type Meta } from "./decode.ts";

export interface Ground {
  px: number;
  /** Height above the lowest point of the map, m. */
  height: Float32Array;
  /** Surface direction per pixel, packed: x and z of the normal, 0..255. */
  normals: Uint8Array;
}

/** Slope at every pixel, for lighting finer than the mesh. */
export function bakeNormals(h: Float32Array, px: number, metres: number): Uint8Array {
  const out = new Uint8Array(px * px * 2);
  for (let r = 0; r < px; r++) {
    const up = Math.max(0, r - 1) * px, dn = Math.min(px - 1, r + 1) * px;
    for (let c = 0; c < px; c++) {
      const gx = (h[r * px + Math.min(px - 1, c + 1)] - h[r * px + Math.max(0, c - 1)]) / (2 * metres);
      const gz = (h[dn + c] - h[up + c]) / (2 * metres);
      const len = Math.sqrt(gx * gx + gz * gz + 1), k = 2 * (r * px + c);
      out[k] = Math.round((0.5 - (0.5 * gx) / len) * 255);
      out[k + 1] = Math.round((0.5 - (0.5 * gz) / len) * 255);
    }
  }
  return out;
}

const get = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
  return r.arrayBuffer();
};

export type LoadJob = { what: "ground"; url: string; meta: Meta; size: number; base: number; step: number } | { what: "trees"; url: string };

if (typeof document === "undefined" && typeof self !== "undefined" && "postMessage" in self) {
  self.onmessage = async (e: MessageEvent<LoadJob & { id: number }>) => {
    const job = e.data;
    const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
    try {
      const buf = await get(job.url);
      if (job.what === "trees") {
        const t = decodeTrees(buf);
        post({ id: job.id, ok: t }, [t.x.buffer, t.y.buffer, t.height.buffer, t.radius.buffer] as Transferable[]);
        return;
      }
      const height = decodeElevation(new Uint8Array(buf), job.base - job.meta.dem.min_m, job.step);
      const px = Math.sqrt(height.length), normals = bakeNormals(height, px, job.size / px);
      post({ id: job.id, ok: { px, height, normals } satisfies Ground }, [height.buffer, normals.buffer] as Transferable[]);
    } catch (err) {
      post({ id: job.id, error: (err as Error).message });
    }
  };
}
