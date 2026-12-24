// Fetches a real past fire for the page to replay: the very files the scoring script reads, about 1.4 MB, only when asked for.
import type { Meta } from "./decode.ts";
import { mapFetch } from "./files.ts";
import { pastFire, type ModelWinds, type PastFire, type PastFiles, type Replay } from "./pastFire.ts";
import { unzip } from "./tiles.ts";
import type { Report } from "../sim/response.ts";

const FILES: Record<string, Record<"fire" | "ground" | "weather" | "winds" | "response" | "source", string>> = {
  "parleys-canyon-2021": {
    fire: new URL("../../replays/parleys-canyon-2021/fire.json", import.meta.url).href,
    ground: new URL("../../replays/parleys-canyon-2021/ground.bin.gz", import.meta.url).href,
    weather: new URL("../../replays/parleys-canyon-2021/weather.json", import.meta.url).href,
    winds: new URL("../../replays/parleys-canyon-2021/winds.json", import.meta.url).href,
    response: new URL("../../replays/parleys-canyon-2021/response.json", import.meta.url).href,
    source: new URL("../../replays/parleys-canyon-2021/source.json", import.meta.url).href,
  },
};

export async function loadPast(id: string, meta: Meta): Promise<PastFire> {
  const files = FILES[id];
  if (!files || !meta.corner_utm) throw new Error("there's no such fire on this map");
  const get = async (url: string) => {
    const r = await mapFetch(url);
    if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
    return r;
  };
  const json = async <T>(url: string) => (await (await get(url)).json()) as T;
  const [fire, packed, weather, winds, response, source] = await Promise.all([
    json<Replay>(files.fire), get(files.ground).then(async (r) => new Uint8Array(await r.arrayBuffer())), json<PastFiles["weather"]>(files.weather),
    json<ModelWinds>(files.winds), json<{ reports: Report[] }>(files.response), json<{ first_crew_min?: number }>(files.source),
  ]);
  // Some hosts undo the gzip on the way.
  const ground = packed[0] === 0x1f && packed[1] === 0x8b ? await unzip(packed) : packed;
  return pastFire({ fire, ground, weather, winds, reports: response.reports, crewMinutes: source.first_crew_min }, meta.corner_utm);
}
