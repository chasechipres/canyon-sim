// Drawing code that's ready when the page opens. Turning the app's shaders into WebGPU's and having the card make its programs from them takes
// long, and the page only finds out what it needs as it goes, one round after the other. So a real browser opens the finished site once
// (scripts/webgpu_ahead.mjs) and what it needed is put beside the page. The page has all of it made while the map is still on its way.
// It's only ever a head start: each piece is known by the very shader it was made from, so whatever changed since is made in the page.
import { mapFetch } from "../map/files.ts";
import type { Program } from "./glsl.ts";

/** What a pipeline is besides its shader. The screen's own format differs between devices, so it's written as "canvas". */
export type Asked = Pick<GPURenderPipelineDescriptor, "primitive" | "multisample" | "depthStencil"> & {
  flipY: number;
  buffers: GPUVertexBufferLayout[];
  /** Null without a second half. */
  targets: (Omit<GPUColorTargetState, "format"> & { format: GPUTextureFormat | "canvas" })[] | null;
};
/** One shader and all it's used for, as the renderer knows it. */
export interface Known { sign: string; program: Program; entries: GPUBindGroupLayoutEntry[]; asked: string[] }
/** The same in the file. Shaders have most of their words in common, so each piece is there once. */
export interface File { pieces: string[]; codes: (Omit<Known, "program"> & { program: Omit<Program, "vertex" | "fragment"> & { vertex: number[]; fragment: number[] } })[] }

/** A short name for a long text: 53 bits, so two of a few hundred don't share one. */
export function signOf(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let k = 0; k < s.length; k++) {
    const c = s.charCodeAt(k);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export function pack(known: Known[]): File {
  const pieces = new Map<string, number>(), cut = (s: string) => s.split(/(?<=\n}\n)/).map((x) => {
    let k = pieces.get(x);
    if (k === undefined) pieces.set(x, (k = pieces.size));
    return k;
  });
  const codes = known.map((c) => ({ ...c, program: { ...c.program, vertex: cut(c.program.vertex), fragment: cut(c.program.fragment) } }));
  return { pieces: [...pieces.keys()], codes };
}
export function unpack({ pieces, codes }: File): Known[] {
  const join = (list: number[]) => list.map((k) => pieces[k]).join("");
  return codes.map((c) => ({ ...c, program: { ...c.program, vertex: join(c.program.vertex), fragment: join(c.program.fragment) } }));
}

/** How a pipeline gets made for a shader. */
type Make = (known: Known, asked: Asked) => Promise<GPURenderPipeline>;
interface Early { known: Known; asked: string; made: Promise<GPURenderPipeline> | null; ready: GPURenderPipeline | null; /** The page made it itself. */ late: boolean }

/** What was put beside the page, being made a few at a time and in the order it was needed in then. */
export class Ahead {
  private readonly codes = new Map<string, Known>();
  private readonly all = new Map<string, Early>();
  private waiting: Early[] = [];
  private busy = 0;
  private readonly make: Make;
  private readonly most: number;
  private readonly had: (sign: string, asked: string) => boolean;
  /** `had`: whether the page has made one itself by now. `most`: how many to make at once. More are done sooner, but a browser that makes them
   * one by one shows no new picture meanwhile. */
  constructor(make: Make, had: (sign: string, asked: string) => boolean, most = 8) {
    this.make = make;
    this.had = had;
    this.most = most;
  }

  /** Fetch it. Without it the page makes everything itself. */
  async from(url: string): Promise<void> {
    try {
      const r = await mapFetch(url);
      if (r.ok) this.take(await r.json() as File);
    } catch { /* not there, or not what it should be */ }
  }
  take(file: File) {
    for (const known of unpack(file)) {
      this.codes.set(known.sign, known);
      for (const asked of known.asked) {
        if (this.had(known.sign, asked)) continue; // the page was quicker than the network
        const e: Early = { known, asked, made: null, ready: null, late: false };
        this.all.set(`${known.sign} ${asked}`, e);
        this.waiting.push(e);
      }
    }
    this.next();
  }
  private next() {
    while (this.busy < this.most && this.waiting.length) {
      const e = this.waiting.shift()!;
      if (!e.made && !e.late) this.start(e);
    }
  }
  private start(e: Early): Promise<GPURenderPipeline> {
    this.busy++;
    const done = () => {
      this.busy--;
      this.next();
    };
    e.made = this.make(e.known, JSON.parse(e.asked) as Asked);
    e.made.then((x) => {
      e.ready = x;
      done();
    }, done);
    return e.made;
  }

  /** The shader made from this source, if it's here. */
  code(sign: string): Known | null {
    return this.codes.get(sign) ?? null;
  }
  /** A pipeline, done or on its way. What's asked for goes before what isn't yet. Whoever can't wait (`now`) is quicker without one that
   * hasn't been started. */
  pipeline(sign: string, asked: string, now: boolean): { ready: GPURenderPipeline | null; made: Promise<GPURenderPipeline> } | null {
    const e = this.all.get(`${sign} ${asked}`);
    if (!e || (now && !e.ready)) {
      if (e) e.late = true;
      return null;
    }
    return { ready: e.ready, made: e.made ?? this.start(e) };
  }
}
