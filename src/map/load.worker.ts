// Unpacks the big map files away from the page, so the view stays smooth while detail arrives.
import { decodeElevation } from "./decode.ts";
import { mapFetch, picture } from "./files.ts";
import { decodeGround, decodeTrees, tileNormals, unzip, type TileGround, type TileTrees } from "./tiles.ts";

/** Ground ready to draw: heights in metres above sea level, and the lit slope at every corner. */
export interface Ground extends TileGround {
  normals: Uint8Array;
}

export type LoadJob = { what: "photo"; url: string } | { what: "ground"; url: string; side: number } | { what: "trees"; url: string; base: number } | { what: "around"; url: string; side: number; base: number; step: number };

const get = async (url: string) => {
  const r = await mapFetch(url);
  if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
};

if (typeof document === "undefined" && typeof self !== "undefined" && "postMessage" in self) {
  self.onmessage = async (e: MessageEvent<LoadJob & { id: number }>) => {
    const job = e.data;
    const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
    try {
      if (job.what === "photo") {
        const photo = await picture(job.url);
        return post({ id: job.id, ok: photo }, [photo]);
      }
      const b = await get(job.url);
      if (job.what === "trees") {
        const t: TileTrees = decodeTrees(await unzip(b), job.base);
        post({ id: job.id, ok: t }, [t.x, t.y, t.ground, t.height, t.radius, t.kind, t.rgb].map((a) => a.buffer));
        return;
      }
      let g: TileGround;
      if (job.what === "ground") g = decodeGround(await unzip(b));
      else {
        // The hills around come as a picture of cell middles. Treat its inner cells as corners.
        const height = decodeElevation(b, job.base, job.step);
        g = { px: Math.sqrt(height.length) - 3, height };
      }
      const normals = tileNormals(g, job.side);
      post({ id: job.id, ok: { ...g, normals } satisfies Ground }, [g.height.buffer, normals.buffer] as Transferable[]);
    } catch (err) {
      post({ id: job.id, error: (err as Error).message });
    }
  };
}
