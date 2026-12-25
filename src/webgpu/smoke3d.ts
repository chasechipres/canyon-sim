// Runs the smoke and flames on the graphics card with WebGPU. Knows nothing about three.js: it's given the land as two
// pictures (land.ts) and the fire as numbers (source.ts), and draws the two together.
import { COMMON, KERNELS, OVER, OVER_IO, THIN, type Kernel } from "./shaders.ts";
import { boxFor, suits, type Reach } from "./box.ts";
import type { Air, Source } from "./source.ts";
import { NEVER } from "../sim/messages.ts";

export interface Quality {
  /** Smallest side of a cell of air, m; bigger fires get bigger cells. How many cells east, up and south: all divide by 8. */
  cell: number;
  dim: [number, number, number];
  /** Rounds of evening out the pressure. */
  rounds: number;
  /** Looks along each line of sight, and the share of full size the smoke is drawn at. */
  steps: number;
  scale: number;
  /** Drawn thin, for a phone: a small see-through picture over the land's own, with less work in each line of sight. */
  thin?: boolean;
}
export const QUALITY: Record<"phone" | "computer" | "still", Quality> = {
  phone: { cell: 34, dim: [80, 32, 80], rounds: 7, steps: 24, scale: 0.36, thin: true },
  computer: { cell: 20, dim: [128, 56, 128], rounds: 12, steps: 52, scale: 0.5 },
  still: { cell: 16, dim: [192, 88, 192], rounds: 30, steps: 150, scale: 1 }, // for pictures, not for playing
};

export interface Place {
  /** Height of the ground at world x, z. */
  heightAt(x: number, z: number): number;
  /** The simulation's solved wind near the ground, east and south, m/s. */
  windAt(x: number, z: number): [number, number];
  /** Wind high up, east and south, m/s. */
  aloft: [number, number];
  /** Extra speed in gusts, as a share of the wind. */
  gust: number;
  /** Sunshine on flat ground, W/m2: sunny afternoons stir the air deep, nights hold smoke down. */
  solar: number;
}
export interface Light {
  toSun: [number, number, number];
  sun: [number, number, number];
  sky: [number, number, number];
  bounce: [number, number, number];
  haze: [number, number, number];
  hazeK: number;
}
export interface Eye {
  at: [number, number, number];
  forward: [number, number, number];
  /** Screen to world, column by column, for depths 0 to 1 or -1 to 1: only the direction is used. */
  toWorld: ArrayLike<number>;
  far: number;
}

const SAMPLED: Record<string, [GPUTextureSampleType, GPUTextureViewDimension, string]> = {
  t2: ["float", "2d", "texture_2d<f32>"], t3: ["float", "3d", "texture_3d<f32>"], u2: ["unfilterable-float", "2d", "texture_2d<f32>"], u3: ["unfilterable-float", "3d", "texture_3d<f32>"],
};
const WRITTEN: Record<string, [GPUTextureFormat, GPUTextureViewDimension, string]> = {
  s2: ["rgba16float", "2d", "texture_storage_2d<rgba16float, write>"], s3: ["rgba16float", "3d", "texture_storage_3d<rgba16float, write>"], s3r: ["r32float", "3d", "texture_storage_3d<r32float, write>"],
};
const toHalf = (() => {
  const f = new Float32Array(1), i = new Uint32Array(f.buffer);
  return (v: number): number => {
    f[0] = v;
    const x = i[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112;
    return e <= 0 ? s : e >= 31 ? s | 0x7bff : s | (e << 10) | ((x >>> 13) & 0x3ff);
  };
})();
/** Numbers as half floats, for textures that must blend. */
const half = (a: Float32Array): Uint16Array<ArrayBuffer> => {
  const out = new Uint16Array(a.length);
  for (let k = 0; k < a.length; k++) out[k] = toHalf(a[k]);
  return out;
};
/** Cells to a side of the squares that new flames are sent in, and the shortest time between looks at which homes burn, ms. */
const PATCH = 64, ROOFS_EVERY = 150;

interface Ready {
  pipe: GPUComputePipeline;
  layout: GPUBindGroupLayout;
  group: [number, number, number];
}

export class Smoke3D {
  readonly quality: Quality;
  private readonly device: GPUDevice;
  private readonly kernels: Record<string, Ready> = {};
  private readonly u: GPUBuffer;
  private readonly numbers = new Float32Array(64);
  private readonly smooth: GPUSampler;
  private readonly repeat: GPUSampler;
  private readonly tex: Record<string, GPUTexture> = {};
  private readonly views = new Map<GPUTexture, GPUTextureView>();
  private over!: { pipe: GPURenderPipeline; layout: GPUBindGroupLayout };
  private air!: Air & { y: number };
  private source: Source | null = null;
  private place: Place | null = null;
  private airTime = 0;
  /** Seconds into the fire that the smoke has reached. */
  at = 0;
  /** Seconds of air time since the last step: the picture slides the smoke along with the wind meanwhile. */
  since = 0;
  /** Share of full size the smoke is drawn at now. */
  scale: number;
  private drawnFor = "";
  private roofsAt = NaN;
  private roofsSet = 0;
  private lookTime = 0;
  private levels = 0;
  private homes = 0;
  private times: { set: GPUQuerySet; from: GPUBuffer; to: GPUBuffer; busy: boolean } | null = null;
  /** Graphics card time, ms, where the browser tells: moving the air, and drawing. */
  readonly took = { air: NaN, draw: NaN };

  private constructor(device: GPUDevice, quality: Quality) {
    this.device = device;
    this.quality = quality;
    this.scale = quality.scale;
    this.u = device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.smooth = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    this.repeat = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
    if (device.features.has("timestamp-query")) {
      const usage = GPUBufferUsage.COPY_SRC | GPUBufferUsage.QUERY_RESOLVE;
      this.times = { set: device.createQuerySet({ type: "timestamp", count: 4 }), from: device.createBuffer({ size: 32, usage }), to: device.createBuffer({ size: 32, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), busy: false };
    }
  }

  static async make(device: GPUDevice, quality: Quality, screen: GPUTextureFormat): Promise<Smoke3D> {
    const s = new Smoke3D(device, quality);
    await Promise.all([...Object.entries(KERNELS).map(([name, k]) => s.build(name, k)), s.buildOver(screen)]);
    s.room();
    return s;
  }

  private declare(io: Kernel["io"], stage: number, extra = false): { code: string; layout: GPUBindGroupLayout } {
    const entries: GPUBindGroupLayoutEntry[] = [{ binding: 0, visibility: stage, buffer: {} }, { binding: 1, visibility: stage, sampler: {} }];
    let code = `const thin = ${!!this.quality.thin};\n${COMMON}`, b = 2;
    for (const [name, kind] of Object.entries(io)) {
      if (kind in SAMPLED) {
        const [sampleType, viewDimension, type] = SAMPLED[kind];
        entries.push({ binding: b, visibility: stage, texture: { sampleType, viewDimension } });
        code += `@group(0) @binding(${b}) var ${name}: ${type};\n`;
      } else {
        const [format, viewDimension, type] = WRITTEN[kind];
        entries.push({ binding: b, visibility: stage, storageTexture: { format, viewDimension, access: "write-only" } });
        code += `@group(0) @binding(${b}) var ${name}: ${type};\n`;
      }
      b++;
    }
    if (extra) entries.push({ binding: 20, visibility: stage, sampler: {} });
    return { code, layout: this.device.createBindGroupLayout({ entries }) };
  }
  private async build(name: string, k: Kernel) {
    const { code, layout } = this.declare(k.io, GPUShaderStage.COMPUTE, name === "smoke");
    const pipe = await this.device.createComputePipelineAsync({ layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: this.device.createShaderModule({ label: name, code: code + k.code }) } });
    this.kernels[name] = { pipe, layout, group: k.group };
  }
  private async buildOver(format: GPUTextureFormat) {
    const { code, layout } = this.declare(OVER_IO, GPUShaderStage.FRAGMENT), module = this.device.createShaderModule({ label: "over", code: code + OVER + (this.quality.thin ? THIN : "") });
    this.over = { layout, pipe: await this.device.createRenderPipelineAsync({ layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }), vertex: { module }, fragment: { module, entryPoint: this.quality.thin ? "see" : "fs", targets: [{ format }] } }) };
  }

  private make(name: string, size: number[], format: GPUTextureFormat, dimension: "2d" | "3d" = "2d", extra = 0) {
    const was = this.tex[name];
    if (was) {
      this.views.delete(was);
      was.destroy();
    }
    this.tex[name] = this.device.createTexture({ label: name, size, format, dimension, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | extra });
  }
  private view(name: string): GPUTextureView {
    const t = this.tex[name];
    let v = this.views.get(t);
    if (!v) this.views.set(t, (v = t.createView()));
    return v;
  }
  /** Textures that depend only on the quality. */
  private room() {
    const { dim } = this.quality, w = GPUTextureUsage.STORAGE_BINDING, small = dim.map((n) => n / 2);
    for (const n of ["velA", "velB", "airA", "airB", "airC", "spin"]) this.make(n, dim, "rgba16float", "3d", w);
    for (const n of ["prsA", "prsB", "div"]) this.make(n, dim, "r32float", "3d", w);
    for (const n of ["shade", "glowA", "glowB"]) this.make(n, small, "rgba16float", "3d", w);
    this.make("blocks", dim.map((n) => n / 8), "rgba16float", "3d", w);
    this.make("lumps", [64, 64, 64], "rgba16float", "3d", w);
    for (const n of ["ground", "wind", "source"]) this.make(n, [dim[0], dim[2]], "rgba16float");
  }
  private write(name: string, data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer> | Float32Array<ArrayBuffer>, w: number, h: number, x = 0, y = 0) {
    this.device.queue.writeTexture({ texture: this.tex[name], origin: [x, y] }, data, { bytesPerRow: data.byteLength / h }, [w, h]);
  }

  /** Whether the box still suits a fire that reaches this far: neither cramped nor far too big. */
  suits(e: Reach): boolean {
    const a = this.air;
    return !!a && suits({ x: a.x, z: a.z, side: a.nx * a.cell }, e, this.place!.aloft, this.least);
  }
  private get least(): number {
    return this.quality.dim[0] * this.quality.cell;
  }

  /** Put the box of air over a fire, with more room on the side the smoke will go. Air that's in both boxes is kept. */
  cover(e: Reach, place: Place, keep = true) {
    const { dim } = this.quality, { x: left, z: top, side } = boxFor(e, place.aloft, this.least), n = side / 10, cell = side / dim[0], was = this.air as Smoke3D["air"] | undefined;
    let low = Infinity;
    for (let r = 0; r < 33; r++) for (let c = 0; c < 33; c++) low = Math.min(low, place.heightAt(left + (c / 32) * side, top + (r / 32) * side));
    this.air = { x: left, z: top, y: low - 1.5 * cell, cell, nx: dim[0], nz: dim[2] };
    this.place = place;
    this.columns();
    this.reground();
    this.make("lit", [n, n], "r32float");
    this.make("look", [n, n], "rgba16float");
    this.make("roofs", [n, n], "rgba16float");
    if (this.source) this.feed(this.source, true);
    else this.write("lit", new Float32Array(n * n).fill(NEVER), n, n);
    if (!was || !keep) return;
    const enc = this.device.createCommandEncoder(), p = enc.beginComputePass(), k = cell / was.cell;
    this.moved = [(left - was.x) / was.cell, (this.air.y - was.y) / was.cell, (top - was.z) / was.cell, k];
    this.uniforms({});
    this.run(p, "shift", ["velA", "airA", "ground", "wind", "velB", "airB"], dim);
    p.end();
    this.swap("velA", "velB");
    this.swap("airA", "airB");
    for (const t of ["prsA", "glowA"]) this.wipe(t);
    this.device.queue.submit([enc.finish()]);
  }
  private moved = [0, 0, 0, 1];

  /** The ground again: flames need it finer than the air does, split in two so half floats keep it to a few centimetres. */
  reground() {
    const { x: left, z: top, cell, nx } = this.air, side = nx * cell, place = this.place!, m = Math.min(512, Math.round(side / 5)), high = new Float32Array(4 * m * m);
    for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) {
      const y = place.heightAt(left + ((c + 0.5) / m) * side, top + ((r + 0.5) / m) * side), coarse = Math.round(y / 16) * 16;
      high.set([coarse, y - coarse], 4 * (r * m + c));
    }
    if (this.tex.high?.width !== m) this.make("high", [m, m], "rgba16float");
    this.write("high", half(high), m, m);
  }

  /** The wind changed. */
  blow(place: Place) {
    this.place = place;
    if (this.air) this.columns();
  }
  /** What each column of air stands on, and the simulation's wind there. */
  private columns() {
    const { x: left, z: top, y: floor, cell, nx, nz } = this.air, place = this.place!, h = new Float32Array(nx * nz);
    const at = (c: number, r: number) => h[Math.min(nz - 1, Math.max(0, r)) * nx + Math.min(nx - 1, Math.max(0, c))];
    for (let r = 0; r < nz; r++) for (let c = 0; c < nx; c++) h[r * nx + c] = place.heightAt(left + (c + 0.5) * cell, top + (r + 0.5) * cell) - floor;
    const ground = new Float32Array(4 * nx * nz), wind = new Float32Array(4 * nx * nz);
    for (let r = 0; r < nz; r++) for (let c = 0; c < nx; c++) {
      const k = 4 * (r * nx + c), gx = (at(c + 1, r) - at(c - 1, r)) / (2 * cell), gz = (at(c, r + 1) - at(c, r - 1)) / (2 * cell);
      ground.set([at(c, r) / cell, gx, gz, Math.max(at(c, r), at(c + 1, r), at(c - 1, r), at(c, r + 1), at(c, r - 1)) / cell], k);
      wind.set([...place.windAt(left + (c + 0.5) * cell, top + (r + 0.5) * cell), gx, gz], k);
    }
    this.write("ground", half(ground), nx, nz);
    this.write("wind", half(wind), nx, nz);
  }

  /** Clear the air and start again at this moment of the fire. */
  start(source: Source, at: number) {
    this.at = at;
    this.airTime = this.since = 0;
    this.feed(source);
    this.setSource();
    const enc = this.device.createCommandEncoder(), p = enc.beginComputePass();
    this.uniforms({});
    this.run(p, "begin", ["ground", "wind", "velA", "airA"], this.quality.dim);
    this.run(p, "lumps", ["lumps"], [64, 64, 64]);
    p.end();
    for (const n of ["prsA", "glowA"]) this.wipe(n);
    this.device.queue.submit([enc.finish()]);
  }
  /** What the graphics card has for each fire cell of the box: when it caught, and its flames as half floats. */
  private lit = new Float32Array(0);
  private look = new Uint16Array(0);
  /** The fire has run on, or changed: use this one from now. Only squares of the box where something changed are sent. */
  feed(source: Source, every = this.source !== source) {
    const n = this.tex.lit.width, across = Math.ceil(n / PATCH), stale = new Uint8Array(across * across), { x, z } = this.air;
    this.source = source;
    if (every) {
      this.roofsAt = NaN;
      if (this.lit.length !== n * n) [this.lit, this.look] = [new Float32Array(n * n), new Uint16Array(4 * n * n)];
      this.lit.fill(NEVER);
      this.look.fill(0);
    }
    const { lit, look } = this;
    source.flames({ x, z, cell: 10, nx: n, nz: n }, every, (i, when, tall, strong, front) => {
      lit[i] = when;
      look[4 * i] = toHalf(tall);
      look[4 * i + 1] = toHalf(strong);
      look[4 * i + 2] = toHalf(front);
      stale[((i / n / PATCH) | 0) * across + (((i % n) / PATCH) | 0)] = 1;
    });
    if (every) {
      this.write("lit", lit, n, n);
      this.write("look", look, n, n);
      return;
    }
    stale.forEach((yes, k) => {
      if (!yes) return;
      const c = (k % across) * PATCH, r = ((k / across) | 0) * PATCH, w = Math.min(PATCH, n - c), h = Math.min(PATCH, n - r), when = new Float32Array(w * h), how = new Uint16Array(4 * w * h);
      for (let q = 0; q < h; q++) {
        const at = (r + q) * n + c;
        when.set(lit.subarray(at, at + w), q * w);
        how.set(look.subarray(4 * at, 4 * (at + w)), 4 * q * w);
      }
      this.write("lit", when, w, h, c, r);
      this.write("look", how, w, h, c, r);
    });
  }
  /** Free the graphics card. */
  end() {
    Object.values(this.tex).forEach((t) => t.destroy());
    this.device.destroy();
  }
  private wipe(name: string) {
    const t = this.tex[name], per = t.format === "r32float" ? 4 : 8, { width, height, depthOrArrayLayers: d } = t;
    this.device.queue.writeTexture({ texture: t }, new Uint8Array(width * height * d * per), { bytesPerRow: width * per, rowsPerImage: height }, [width, height, d]);
  }
  private setSource() {
    const { nx, nz } = this.air, s = new Float32Array(4 * nx * nz);
    this.source!.into(this.air, this.at, s);
    this.write("source", half(s), nx, nz);
  }

  private uniforms(c: { dt?: number; light?: Light; eye?: Eye }) {
    const n = this.numbers, q = this.quality, p = this.place!;
    n.set([this.air.x, this.air.y, this.air.z, this.air.cell, ...q.dim, c.dt ?? 0], 0);
    n[11] = this.airTime;
    n[15] = this.at;
    // A sunny day mixes the air for kilometres; at night warm smoke stops a few hundred metres up.
    const day = Math.min(1, p.solar / 500);
    n[19] = 0.012 - 0.0105 * day;
    n[23] = 350 + 1000 * day;
    n.set([...p.aloft, p.gust, this.lookTime], 24);
    n[31] = q.steps;
    if (c.light) {
      const l = c.light;
      n.set(l.toSun, 8);
      n.set(l.sun, 12);
      n.set(l.sky, 16);
      n.set(l.bounce, 20);
      n.set([...l.haze, l.hazeK], 52);
    }
    if (c.eye) {
      n.set(c.eye.at, 28);
      n.set(c.eye.toWorld, 32);
      n.set([...c.eye.forward, c.eye.far], 48);
    }
    n[56] = 9; // strength of the eddies the grid is too coarse for (estimate)
    n[57] = this.since;
    n.set(this.moved, 60);
    this.device.queue.writeBuffer(this.u, 0, n);
  }

  private bind(layout: GPUBindGroupLayout, names: string[], extra = false): GPUBindGroup {
    const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer: this.u } }, { binding: 1, resource: this.smooth }, ...names.map((n, k) => ({ binding: k + 2, resource: this.view(n) }))];
    if (extra) entries.push({ binding: 20, resource: this.repeat });
    return this.device.createBindGroup({ layout, entries });
  }
  private run(p: GPUComputePassEncoder, name: string, names: string[], size: readonly number[]) {
    const k = this.kernels[name];
    p.setPipeline(k.pipe);
    p.setBindGroup(0, this.bind(k.layout, names, name === "smoke"));
    p.dispatchWorkgroups(Math.ceil(size[0] / k.group[0]), Math.ceil(size[1] / k.group[1]), Math.ceil((size[2] ?? 1) / k.group[2]));
  }
  private swap(a: string, b: string) {
    [this.tex[a], this.tex[b]] = [this.tex[b], this.tex[a]];
  }

  /** Move the air on by dt seconds, with the fire burning as it does at `at`. It can be done in three parts, on pictures that
   * follow each other: what's drawn in between is the air of the last whole step, slid along with the wind. */
  step(dt: number, at: number, light: Light, part?: 0 | 1 | 2) {
    const D = this.quality.dim, S = D.map((n) => n / 2), all = part === undefined, enc = this.device.createCommandEncoder();
    if (all || part === 2) {
      this.at = at;
      this.airTime += dt;
      this.since = 0;
      this.setSource();
    }
    this.uniforms({ dt, light });
    const p = enc.beginComputePass(this.stamp(0));
    if (all || part === 0) {
      this.run(p, "spin", ["velA", "spin"], D);
      this.run(p, "push", ["velA", "airA", "spin", "ground", "wind", "velB"], D);
      this.run(p, "gather", ["velB", "div"], D);
    }
    if (all || part === 1) {
      for (let k = 0; k < this.quality.rounds; k++) {
        this.run(p, "press", ["prsA", "div", "ground", "prsB"], D);
        this.swap("prsA", "prsB");
      }
      this.run(p, "even", ["velB", "prsA", "ground", "velA"], D);
    }
    if (all || part === 2) {
      this.run(p, "carry", ["velA", "airA", "airB"], D);
      this.run(p, "settle", ["velA", "airA", "airB", "ground", "source", "airC"], D);
      this.swap("airA", "airC");
      this.run(p, "shade", ["airA", "ground", "shade"], S);
      this.run(p, "blocks", ["shade", "blocks"], D.map((n) => n / 8));
      for (let k = 0; k < 4; k++) {
        this.run(p, "glow", ["glowA", "shade", "ground", "source", "glowB"], S);
        this.swap("glowA", "glowB");
      }
    }
    p.end();
    this.device.queue.submit([enc.finish()]);
  }

  /** The size the smoke is drawn at, for a view this big. */
  small(w: number, h: number): [number, number] {
    return [Math.max(8, Math.round(w * this.scale)), Math.max(8, Math.round(h * this.scale))];
  }
  /** The land's colours and distances at that size, one picture above the other, top row first. */
  land(both: Uint8Array<ArrayBuffer>) {
    const { width: w, height: h } = this.tex.flame;
    this.write("colour", both.subarray(0, 4 * w * h), w, h);
    this.write("depth", both.subarray(4 * w * h), w, h);
  }
  /** The land's two pictures, to be filled in by whoever has them, at this size. */
  pictures(w: number, h: number): { colour: GPUTexture; depth: GPUTexture } {
    const sizes = [w, h, ...this.small(w, h)].join();
    if (this.drawnFor !== sizes) {
      this.drawnFor = sizes;
      const s = GPUTextureUsage.STORAGE_BINDING, [sw, sh] = this.small(w, h);
      for (const n of ["colour", "depth"]) this.make(n, this.quality.thin ? [sw, sh] : [w, h], "rgba8unorm", "2d", GPUTextureUsage.RENDER_ATTACHMENT);
      for (const n of ["flame", "flameAt", "rough", "smoke", "fire"]) this.make(n, [sw, sh], "rgba16float", "2d", s);
      this.levels = 5;
      for (let k = 1; k <= this.levels; k++) for (const n of ["down", "up"]) this.make(n + k, [Math.max(1, sw >> k), Math.max(1, sh >> k)], "rgba16float", "2d", s);
    }
    return { colour: this.tex.colour, depth: this.tex.depth };
  }

  /** Draw it all. `look` is seconds for the flicker of flames. */
  draw(to: GPUTextureView, light: Light, eye: Eye, look: number) {
    this.lookTime = look;
    this.uniforms({ light, eye });
    const clock = performance.now();
    if (this.source && !(Math.abs(this.at - this.roofsAt) < 15 || !Number.isNaN(this.roofsAt) && clock - this.roofsSet < ROOFS_EVERY)) {
      const n = this.tex.roofs.width, a = new Float32Array(4 * n * n), count = this.source.roofs({ x: this.air.x, z: this.air.z, cell: 10, nx: n, nz: n }, this.at, a);
      if (count || this.homes) this.write("roofs", half(a), n, n);
      this.homes = count;
      this.roofsAt = this.at;
      this.roofsSet = clock;
    }
    const enc = this.device.createCommandEncoder(), p = enc.beginComputePass(this.stamp(2)), f = this.tex.flame;
    const size = [f.width, f.height];
    this.run(p, "flames", ["depth", "high", "lit", "look", "roofs", "wind", "source", "flame", "flameAt"], size);
    this.run(p, "smoke", ["velA", "airA", "ground", "shade", "glowA", "blocks", "lumps", "flame", "flameAt", "rough", "fire"], size);
    this.run(p, "soften", ["rough", "fire", "smoke"], size);
    for (let k = 1; k <= this.levels; k++) this.run(p, "shrink", [k === 1 ? "fire" : `down${k - 1}`, `down${k}`], [this.tex[`down${k}`].width, this.tex[`down${k}`].height]);
    for (let k = this.levels - 1; k >= 1; k--) this.run(p, "spread", [k === this.levels - 1 ? `down${k + 1}` : `up${k + 1}`, `down${k}`, `up${k}`], [this.tex[`up${k}`].width, this.tex[`up${k}`].height]);
    p.end();
    const r = enc.beginRenderPass({ colorAttachments: [{ view: to, loadOp: "clear", storeOp: "store" }] });
    r.setPipeline(this.over.pipe);
    r.setBindGroup(0, this.bind(this.over.layout, ["colour", "depth", "smoke", "fire", "up1", "shade", "glowA"]));
    r.draw(3);
    r.end();
    const t = this.times;
    if (t && !t.busy) {
      enc.resolveQuerySet(t.set, 0, 4, t.from, 0);
      enc.copyBufferToBuffer(t.from, 0, t.to, 0, 32);
    }
    this.device.queue.submit([enc.finish()]);
    if (t && !t.busy) {
      t.busy = true;
      void t.to.mapAsync(GPUMapMode.READ).then(() => {
        const v = new BigUint64Array(t.to.getMappedRange());
        Object.assign(this.took, { air: Number(v[1] - v[0]) / 1e6, draw: Number(v[3] - v[2]) / 1e6 });
        t.to.unmap();
        t.busy = false;
      }, () => {});
    }
  }
  private stamp(k: number): GPUComputePassDescriptor {
    return this.times ? { timestampWrites: { querySet: this.times.set, beginningOfPassWriteIndex: k, endOfPassWriteIndex: k + 1 } } : {};
  }
}
