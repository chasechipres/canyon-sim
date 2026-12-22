// Runs the smoke and flames on the graphics card with WebGPU. Knows nothing about three.js: it's given the land as two
// pictures (land.ts) and the fire as numbers (source.ts), and draws the two together.
import { COMMON, KERNELS, OVER, OVER_IO, type Kernel } from "./shaders.ts";
import type { Air, Source } from "./source.ts";

export interface Quality {
  /** Smallest side of a cell of air, m; bigger fires get bigger cells. How many cells east, up and south: all divide by 8. */
  cell: number;
  dim: [number, number, number];
  /** Rounds of evening out the pressure. */
  rounds: number;
  /** Looks along each line of sight, and the share of full size the smoke is drawn at. */
  steps: number;
  scale: number;
}
export const QUALITY: Record<"phone" | "computer" | "still", Quality> = {
  phone: { cell: 32, dim: [96, 40, 96], rounds: 14, steps: 44, scale: 0.4 },
  computer: { cell: 20, dim: [160, 72, 160], rounds: 22, steps: 72, scale: 0.5 },
  still: { cell: 16, dim: [192, 88, 192], rounds: 30, steps: 150, scale: 1 },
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
const half = (() => {
  const f = new Float32Array(1), i = new Uint32Array(f.buffer);
  /** Numbers as half floats, for textures that must blend. */
  return (a: Float32Array): Uint16Array<ArrayBuffer> => {
    const out = new Uint16Array(a.length);
    for (let k = 0; k < a.length; k++) {
      f[0] = a[k];
      const x = i[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112;
      out[k] = e <= 0 ? s : e >= 31 ? s | 0x7bff : s | (e << 10) | ((x >>> 13) & 0x3ff);
    }
    return out;
  };
})();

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
  private lookTime = 0;
  private levels = 0;
  private times: { set: GPUQuerySet; from: GPUBuffer; to: GPUBuffer; busy: boolean } | null = null;
  /** Graphics card time, ms, where the browser tells: moving the air, and drawing. */
  readonly took = { air: NaN, draw: NaN };

  private constructor(device: GPUDevice, quality: Quality) {
    this.device = device;
    this.quality = quality;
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
    let code = COMMON, b = 2;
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
    const { code, layout } = this.declare(OVER_IO, GPUShaderStage.FRAGMENT), module = this.device.createShaderModule({ label: "over", code: code + OVER });
    this.over = { layout, pipe: await this.device.createRenderPipelineAsync({ layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }), vertex: { module }, fragment: { module, targets: [{ format }] } }) };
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
    this.make("lumps", [64, 64, 64], "rgba16float", "3d", w);
    for (const n of ["ground", "wind", "source"]) this.make(n, [dim[0], dim[2]], "rgba16float");
  }
  private write(name: string, data: Uint16Array<ArrayBuffer> | Float32Array<ArrayBuffer>, w: number, h: number) {
    this.device.queue.writeTexture({ texture: this.tex[name] }, data, { bytesPerRow: data.byteLength / h }, [w, h]);
  }

  /** Put the box of air over a fire that reaches from x0 to x1 and z0 to z1, with more room on the side the smoke will go. */
  cover(e: { x0: number; x1: number; z0: number; z1: number }, place: Place) {
    const { dim } = this.quality, x = (e.x0 + e.x1) / 2, z = (e.z0 + e.z1) / 2;
    // A whole number of the fire's 10 m cells across, so flames stand exactly on them.
    const n = Math.round(Math.max(dim[0] * this.quality.cell, 1.25 * Math.max(e.x1 - e.x0, e.z1 - e.z0) + 1400) / 10), side = 10 * n, cell = side / dim[0], speed = Math.hypot(...place.aloft) || 1, ahead = 0.2 * side;
    const left = Math.round((x + (place.aloft[0] / speed) * ahead - side / 2) / 10) * 10, top = Math.round((z + (place.aloft[1] / speed) * ahead - side / 2) / 10) * 10;
    let low = Infinity;
    for (let r = 0; r < 33; r++) for (let c = 0; c < 33; c++) low = Math.min(low, place.heightAt(left + (c / 32) * side, top + (r / 32) * side));
    this.air = { x: left, z: top, y: low - 1.5 * cell, cell, nx: dim[0], nz: dim[2] };
    this.place = place;
    const [nx, , nz] = dim, h = new Float32Array(nx * nz), at = (c: number, r: number) => h[Math.min(nz - 1, Math.max(0, r)) * nx + Math.min(nx - 1, Math.max(0, c))];
    for (let r = 0; r < nz; r++) for (let c = 0; c < nx; c++) h[r * nx + c] = place.heightAt(left + (c + 0.5) * cell, top + (r + 0.5) * cell) - this.air.y;
    const ground = new Float32Array(4 * nx * nz), wind = new Float32Array(4 * nx * nz);
    for (let r = 0; r < nz; r++) for (let c = 0; c < nx; c++) {
      const k = 4 * (r * nx + c), gx = (at(c + 1, r) - at(c - 1, r)) / (2 * cell), gz = (at(c, r + 1) - at(c, r - 1)) / (2 * cell);
      ground.set([h[r * nx + c] / cell, gx, gz], k);
      wind.set([...place.windAt(left + (c + 0.5) * cell, top + (r + 0.5) * cell), gx, gz], k);
    }
    this.write("ground", half(ground), nx, nz);
    this.write("wind", half(wind), nx, nz);
    // Finer ground for flames to stand on, split in two so half floats keep it to a few centimetres.
    const m = Math.min(1024, Math.round(side / 5)), high = new Float32Array(4 * m * m);
    for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) {
      const y = place.heightAt(left + ((c + 0.5) / m) * side, top + ((r + 0.5) / m) * side), coarse = Math.round(y / 16) * 16;
      high.set([coarse, y - coarse], 4 * (r * m + c));
    }
    this.make("high", [m, m], "rgba16float");
    this.make("lit", [n, n], "r32float");
    this.make("look", [n, n], "rgba32float");
    this.write("high", half(high), m, m);
  }

  /** Clear the air and start again, `lead` seconds before the moment to show. */
  start(source: Source, at: number, lead: number) {
    this.source = source;
    this.at = at - lead;
    this.airTime = 0;
    this.setSource();
    const enc = this.device.createCommandEncoder(), p = enc.beginComputePass();
    this.uniforms({});
    this.run(p, "begin", ["ground", "wind", "velA", "airA"], this.quality.dim);
    this.run(p, "lumps", ["lumps"], [64, 64, 64]);
    p.end();
    for (const n of ["prsA", "glowA"]) this.wipe(n);
    this.device.queue.submit([enc.finish()]);
  }
  /** The fire has run on, or changed: use this one from now. */
  feed(source: Source) {
    this.source = source;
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

  /** Move the air on by dt seconds, with the fire burning as it did then. */
  step(dt: number) {
    const D = this.quality.dim;
    this.at += dt;
    this.airTime += dt;
    this.setSource();
    this.uniforms({ dt });
    const enc = this.device.createCommandEncoder(), p = enc.beginComputePass(this.stamp(0));
    this.run(p, "spin", ["velA", "spin"], D);
    this.run(p, "push", ["velA", "airA", "spin", "ground", "wind", "velB"], D);
    this.run(p, "gather", ["velB", "div"], D);
    for (let k = 0; k < this.quality.rounds; k++) {
      this.run(p, "press", ["prsA", "div", "ground", "prsB"], D);
      this.swap("prsA", "prsB");
    }
    this.run(p, "even", ["velB", "prsA", "ground", "velA"], D);
    this.run(p, "carry", ["velA", "airA", "airB"], D);
    this.run(p, "settle", ["velA", "airA", "airB", "ground", "source", "airC"], D);
    this.swap("airA", "airC");
    p.end();
    this.device.queue.submit([enc.finish()]);
  }

  /** The land's two pictures, to be filled in by whoever has them, at this size. */
  pictures(w: number, h: number): { colour: GPUTexture; depth: GPUTexture } {
    const was = this.tex.colour;
    if (!was || was.width !== w || was.height !== h) {
      const s = GPUTextureUsage.STORAGE_BINDING, sw = Math.max(8, Math.round(w * this.quality.scale)), sh = Math.max(8, Math.round(h * this.quality.scale));
      for (const n of ["colour", "depth"]) this.make(n, [w, h], "rgba8unorm", "2d", GPUTextureUsage.RENDER_ATTACHMENT);
      for (const n of ["flame", "flameAt", "smoke", "fire"]) this.make(n, [sw, sh], "rgba16float", "2d", s);
      this.levels = 5;
      for (let k = 1; k <= this.levels; k++) for (const n of ["down", "up"]) this.make(n + k, [Math.max(1, sw >> k), Math.max(1, sh >> k)], "rgba16float", "2d", s);
    }
    return { colour: this.tex.colour, depth: this.tex.depth };
  }

  /** Draw it all. `look` is seconds for the flicker of flames. */
  draw(to: GPUTextureView, light: Light, eye: Eye, look: number) {
    this.lookTime = look;
    this.uniforms({ light, eye });
    if (this.source && this.air) {
      const n = this.tex.lit.width, lit = new Float32Array(n * n), info = new Float32Array(4 * n * n);
      this.source.flames({ x: this.air.x, z: this.air.z, cell: 10, nx: n, nz: n }, this.at, lit, info);
      this.write("lit", lit, n, n);
      this.write("look", info, n, n);
    }
    const S = this.quality.dim.map((n) => n / 2), enc = this.device.createCommandEncoder(), p = enc.beginComputePass(this.stamp(2)), f = this.tex.flame;
    this.run(p, "shade", ["airA", "ground", "shade"], S);
    for (let k = 0; k < 6; k++) {
      this.run(p, "glow", ["glowA", "shade", "ground", "source", "glowB"], S);
      this.swap("glowA", "glowB");
    }
    const size = [f.width, f.height];
    this.run(p, "flames", ["depth", "high", "lit", "look", "wind", "source", "flame", "flameAt"], size);
    this.run(p, "smoke", ["velA", "airA", "ground", "shade", "glowA", "lumps", "flame", "flameAt", "smoke", "fire"], size);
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
