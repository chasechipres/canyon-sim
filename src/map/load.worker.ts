// Unpacks the big map files away from the page, so the view stays smooth while detail arrives.
import { mapFetch } from "./files.ts";
import { decodeGround, decodeTrees, tileNormals, tileRelief, unzip, type TileGround, type TileTrees } from "./tiles.ts";

/** Ground ready to draw: heights in metres above sea level, and the lit slope at every corner. And how the land bends. */
export interface Ground extends TileGround {
  normals: Uint8Array;
  relief: Uint8Array;
}

export type LoadJob = { what: "ground"; url: string; side: number } | { what: "trees"; url: string; base: number };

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
      const b = await get(job.url);
      if (job.what === "trees") {
        const t: TileTrees = decodeTrees(await unzip(b), job.base);
        post({ id: job.id, ok: t }, [t.x, t.y, t.ground, t.height, t.radius, t.kind, t.rgb].map((a) => a.buffer));
        return;
      }
      const g = decodeGround(await unzip(b)), normals = tileNormals(g, job.side), relief = tileRelief(g.px, normals);
      post({ id: job.id, ok: { ...g, normals, relief } satisfies Ground }, [g.height, normals, relief].map((a) => a.buffer) as Transferable[]);
    } catch (err) {
      post({ id: job.id, error: (err as Error).message });
    }
  };
}
