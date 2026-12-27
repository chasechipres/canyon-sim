// Pictures on the graphics card: photos and other textures as they're first needed, and the ones the app draws into for later use.
import * as THREE from "three-itself";
import type { Kind } from "./glsl.ts";

const USE = { copyTo: 0x02, copyFrom: 0x01, look: 0x04, draw: 0x10 };
type Named = THREE.Texture & { isDataTexture?: boolean; isDataArrayTexture?: boolean; isDepthTexture?: boolean; isRenderTargetTexture?: boolean; compareFunction?: number | null };
export interface Picture { view: GPUTextureView; sampler: GPUSampler; kind: Kind; /** Numbers this exact can't be blended on every device. */ exact: boolean; id: number }
/** A picture the app draws into. */
export interface Canvas {
  width: number;
  height: number;
  format: GPUTextureFormat | null;
  /** Dots taken for each pixel, to smooth edges. */
  samples: number;
  colour: GPUTexture | null;
  colourView: GPUTextureView | null;
  many: GPUTextureView | null;
  depth: GPUTexture | null;
  depthView: GPUTextureView | null;
  depthFormat: GPUTextureFormat | null;
  all: GPUTexture[];
  /** Its smaller versions are out of date. */
  stale: boolean;
  /** Something has been drawn into it. */
  used: boolean;
}

/** Which kind of numbers a texture holds. */
function formatOf(t: THREE.Texture): GPUTextureFormat {
  if (t.type === THREE.FloatType) return t.format === THREE.RedFormat ? "r32float" : "rgba32float";
  if (t.type === THREE.HalfFloatType) return t.format === THREE.RGFormat ? "rg16float" : t.format === THREE.RedFormat ? "r16float" : "rgba16float";
  if (t.format === THREE.RedFormat) return "r8unorm";
  if (t.format === THREE.RGFormat) return "rg8unorm";
  return t.colorSpace === THREE.SRGBColorSpace ? "rgba8unorm-srgb" : "rgba8unorm";
}
const smooth = (f: number) => f === THREE.LinearFilter || f === THREE.LinearMipmapLinearFilter || f === THREE.LinearMipmapNearestFilter;
const mipped = (f: number) => f !== THREE.LinearFilter && f !== THREE.NearestFilter;
const wrap = (w: number): GPUAddressMode => (w === THREE.RepeatWrapping ? "repeat" : w === THREE.MirroredRepeatWrapping ? "mirror-repeat" : "clamp-to-edge");
const COMPARE: Record<number, GPUCompareFunction> = { [THREE.LessEqualCompare]: "less-equal", [THREE.LessCompare]: "less", [THREE.GreaterEqualCompare]: "greater-equal", [THREE.GreaterCompare]: "greater" };

const SHRINK = `@group(0) @binding(0) var big: texture_2d<f32>;
@group(0) @binding(1) var smooth_: sampler;
struct Across { @builtin(position) at: vec4f, @location(0) uv: vec2f }
@vertex fn vertex(@builtin(vertex_index) k: u32) -> Across { let p = vec2f(f32((k << 1u) & 2u), f32(k & 2u)); return Across(vec4f(p * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), p); }
@fragment fn fragment(in: Across) -> @location(0) vec4f { return textureSampleLevel(big, smooth_, in.uv, 0.0); }`;

export class Pictures {
  private readonly device: GPUDevice;
  /** Before anything can be put on the card, what's drawn so far has to be on its way: this gives the pen that draws. */
  private readonly pen: () => GPUCommandEncoder;
  private readonly bin: (what: { destroy: () => void }) => void;
  private readonly got = new WeakMap<THREE.Texture, { texture: GPUTexture; version: number; picture: Picture; levels: number }>();
  private readonly canvases = new WeakMap<THREE.RenderTarget, Canvas>();
  /** Whose distances a depth texture holds. */
  private readonly owners = new WeakMap<THREE.Texture, THREE.RenderTarget>();
  private readonly looks = new WeakMap<THREE.Texture, { picture: Picture; canvas: Canvas }>();
  private readonly samplers = new Map<string, GPUSampler>();
  private readonly shrinkers = new Map<GPUTextureFormat, GPURenderPipeline>();
  private shrinkCode: GPUShaderModule | null = null;
  private readonly blanks = new Map<Kind, Picture>();
  private next = 1;
  readonly count = { textures: 0 };

  constructor(device: GPUDevice, pen: () => GPUCommandEncoder, bin: (what: { destroy: () => void }) => void) {
    this.device = device;
    this.pen = pen;
    this.bin = bin;
  }

  private sampler(t: THREE.Texture, exact: boolean): GPUSampler {
    const d = t as Named, compare = d.isDepthTexture && d.compareFunction ? COMPARE[d.compareFunction] : undefined, min = smooth(t.minFilter) && !exact, mag = smooth(t.magFilter) && !exact, between = min && mipped(t.minFilter) && t.minFilter !== THREE.LinearMipmapNearestFilter;
    const most = min && mag && between ? Math.max(1, t.anisotropy) : 1, key = [wrap(t.wrapS), wrap(t.wrapT), min, mag, between, mipped(t.minFilter), most, compare].join();
    let s = this.samplers.get(key);
    if (!s) this.samplers.set(key, (s = this.device.createSampler({
      addressModeU: wrap(t.wrapS), addressModeV: wrap(t.wrapT), minFilter: min ? "linear" : "nearest", magFilter: mag ? "linear" : "nearest", mipmapFilter: between ? "linear" : "nearest",
      lodMaxClamp: mipped(t.minFilter) ? 32 : 0, maxAnisotropy: most, ...(compare && { compare }),
    })));
    return s;
  }

  /** What stands behind a sampler: this picture, or a black dot while there's none. */
  look(t: THREE.Texture | null | undefined, kind: Kind = "flat"): Picture {
    if (!t) return this.blank(kind);
    const target = (t as Named).isRenderTargetTexture ? (t as THREE.Texture & { renderTarget: THREE.RenderTarget }).renderTarget : (t as Named).isDepthTexture ? this.owners.get(t) : null;
    if (target) return this.drawn(t, target);
    if ((t as Named).isDepthTexture) return this.blank((t as Named).compareFunction ? "shade" : "depth");
    const had = this.got.get(t);
    if (had && (had.version === t.version || !t.image)) return had.picture;
    if (!t.image || t.version === 0) return this.blank((t as Named).isDataArrayTexture ? "stack" : "flat");
    return this.send(t);
  }
  /** Put a texture on the card now, before it's needed. */
  send(t: THREE.Texture): Picture {
    const { device } = this, d = t as Named, image = t.image as { width: number; height: number; depth?: number; data?: ArrayBufferView<ArrayBuffer> }, { width, height } = image, layers = d.isDataArrayTexture ? image.depth! : 1, format = formatOf(t), data = image.data;
    const levels = t.generateMipmaps && mipped(t.minFilter) ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1, exact = format.endsWith("32float");
    let had = this.got.get(t);
    if (had && (had.texture.width !== width || had.texture.height !== height || had.texture.format !== format || had.texture.depthOrArrayLayers !== layers)) {
      this.bin(had.texture);
      this.got.delete(t);
      had = undefined;
    }
    if (!had) {
      const texture = device.createTexture({ size: [width, height, layers], format, mipLevelCount: levels, usage: USE.copyTo | USE.look | (levels > 1 || !data ? USE.draw : 0) });
      had = { texture, version: 0, levels, picture: { view: texture.createView({ dimension: d.isDataArrayTexture ? "2d-array" : "2d" }), sampler: this.sampler(t, exact), kind: d.isDataArrayTexture ? "stack" : "flat", exact, id: this.next++ } };
      if (!this.got.has(t)) t.addEventListener("dispose", this.forget);
      this.got.set(t, had);
      this.count.textures++;
    }
    if (data) device.queue.writeTexture({ texture: had.texture }, data, { bytesPerRow: data.byteLength / (height * layers), rowsPerImage: height }, [width, height, layers]);
    else device.queue.copyExternalImageToTexture({ source: t.image as ImageBitmap, flipY: t.flipY }, { texture: had.texture, premultipliedAlpha: t.premultiplyAlpha }, [width, height]);
    if (levels > 1) {
      // By itself and at once: it may not wait for a picture that could be drawn from it.
      const pen = device.createCommandEncoder();
      this.shrink(pen, had.texture);
      device.queue.submit([pen.finish()]);
    }
    had.version = t.version;
    t.onUpdate?.(t);
    return had.picture;
  }
  private readonly forget = (e: { target: THREE.Texture }) => {
    const had = this.got.get(e.target);
    e.target.removeEventListener("dispose", this.forget);
    if (!had) return;
    this.bin(had.texture);
    this.got.delete(e.target);
    this.count.textures--;
  };

  private blank(kind: Kind): Picture {
    let p = this.blanks.get(kind);
    if (p) return p;
    const deep = kind !== "flat" && kind !== "stack", samples = kind === "depths" ? 4 : 1, texture = this.device.createTexture({ size: [1, 1, 1], format: deep ? "depth32float" : "rgba8unorm", sampleCount: samples, usage: USE.look | USE.draw | (deep ? 0 : USE.copyTo) });
    if (!deep) this.device.queue.writeTexture({ texture }, new Uint8Array([0, 0, 0, 255]), { bytesPerRow: 4 }, [1, 1]);
    else { // as far as can be: nothing stands in the light
      const pen = this.device.createCommandEncoder();
      pen.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: texture.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" } }).end();
      this.device.queue.submit([pen.finish()]);
    }
    p = { view: texture.createView({ dimension: kind === "stack" ? "2d-array" : "2d" }), sampler: this.device.createSampler(kind === "shade" ? { compare: "less-equal", minFilter: "linear", magFilter: "linear" } : {}), kind, exact: false, id: this.next++ };
    this.blanks.set(kind, p);
    return p;
  }

  // ------------------------------------------------------------------------------------------------ drawn into
  canvas(target: THREE.RenderTarget): Canvas {
    let c = this.canvases.get(target);
    if (c && c.width === target.width && c.height === target.height && !!target.depthTexture === (c.depth !== null && this.owners.get(target.depthTexture!) === target)) return c;
    if (c) this.lose(target, c);
    const { device } = this, { width, height, texture: t } = target, size = [width, height], format = formatOf(t), samples = target.samples > 1 ? 4 : 1, all: GPUTexture[] = [];
    const make = (d: Omit<GPUTextureDescriptor, "size">) => {
      const x = device.createTexture({ size, ...d });
      all.push(x);
      return x;
    };
    // A shadow is only distances: three.js keeps a picture of its colours too, which nobody looks at.
    const shadow = !!(target.depthTexture as Named | null)?.compareFunction, levels = t.generateMipmaps && mipped(t.minFilter) ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1;
    const colour = shadow ? null : make({ format, mipLevelCount: levels, usage: USE.look | USE.draw | USE.copyFrom }), depth = target.depthBuffer || target.depthTexture ? make({ format: "depth32float", sampleCount: samples, usage: USE.draw | (target.depthTexture ? USE.look : 0) }) : null;
    c = {
      width, height, format: shadow ? null : format, samples, colour, colourView: colour?.createView({ mipLevelCount: 1 }) ?? null, many: samples > 1 && !shadow ? make({ format, sampleCount: samples, usage: USE.draw }).createView() : null,
      depth, depthView: depth?.createView() ?? null, depthFormat: depth && "depth32float", all, stale: false, used: false,
    };
    this.canvases.set(target, c);
    if (target.depthTexture) this.owners.set(target.depthTexture, target);
    target.addEventListener("dispose", this.close);
    return c;
  }
  private readonly close = (e: { target: THREE.RenderTarget }) => {
    const c = this.canvases.get(e.target);
    if (c) this.lose(e.target, c);
  };
  private lose(target: THREE.RenderTarget, c: Canvas) {
    target.removeEventListener("dispose", this.close);
    for (const t of c.all) this.bin(t);
    this.canvases.delete(target);
  }
  private drawn(t: THREE.Texture, target: THREE.RenderTarget): Picture {
    const c = this.canvas(target), had = this.looks.get(t);
    if (had?.canvas === c) {
      if (c.stale && t === target.texture) this.freshen(c);
      return had.picture;
    }
    const deep = t === target.depthTexture, kind: Kind = !deep ? "flat" : (t as Named).compareFunction ? "shade" : c.samples > 1 ? "depths" : "depth", exact = !deep && c.format!.endsWith("32float");
    const picture: Picture = { view: (deep ? c.depth! : c.colour!).createView(), sampler: this.sampler(t, exact), kind, exact, id: this.next++ };
    this.looks.set(t, { picture, canvas: c });
    if (c.stale && !deep) this.freshen(c);
    return picture;
  }
  /** Make its smaller versions again. Only when somebody looks: the sky is painted in strips, and only the whole of it counts. */
  private freshen(c: Canvas) {
    c.stale = false;
    if (c.colour!.mipLevelCount > 1) this.shrink(this.pen(), c.colour!);
  }

  private shrink(pen: GPUCommandEncoder, texture: GPUTexture) {
    const { device } = this, { format, mipLevelCount: levels, depthOrArrayLayers: layers } = texture;
    this.shrinkCode ??= device.createShaderModule({ code: SHRINK });
    let pipeline = this.shrinkers.get(format);
    if (!pipeline) this.shrinkers.set(format, (pipeline = device.createRenderPipeline({ layout: "auto", vertex: { module: this.shrinkCode, entryPoint: "vertex" }, fragment: { module: this.shrinkCode, entryPoint: "fragment", targets: [{ format }] } })));
    const sampler = this.soft ??= device.createSampler({ minFilter: "linear", magFilter: "linear" });
    for (let layer = 0; layer < layers; layer++) for (let level = 1; level < levels; level++) {
      const at = (l: number) => texture.createView({ dimension: "2d", baseMipLevel: l, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 }), pass = pen.beginRenderPass({ colorAttachments: [{ view: at(level), loadOp: "clear", storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: at(level - 1) }, { binding: 1, resource: sampler }] }));
      pass.draw(3);
      pass.end();
    }
  }
  private soft: GPUSampler | null = null;
}
