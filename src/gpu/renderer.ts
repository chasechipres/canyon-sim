// Draws the app's scenes with WebGPU. It answers to those parts of three.js's WebGLRenderer that the app uses, so everything else, from the
// trees to the film look, is the same code in both versions of the site. It's written for what's slow in such a scene: many separate
// things with little to say about each. All their numbers go to the card in one piece a picture, things that never move share theirs, shadows
// are drawn as distances alone, and code is made beside the page while what it's for keeps its old look.
import * as THREE from "three-itself";
import { getDFGLUT } from "three/src/renderers/shaders/DFGLUTData.js";
import { Ahead, pack, signOf, type Asked, type File, type Known } from "./ahead.ts";
import { assemble, keyOf, refresh, type Around, type Uniforms } from "./assemble.ts";
import { theCard } from "./device.ts";
import { PICTURE, SUNS, THING, toWgsl, type Field, type Kind, type Program } from "./glsl.ts";
import { Pictures, type Canvas, type Picture } from "./pictures.ts";

const VERTEX = 1, FRAGMENT = 2, BUFFER = { copyTo: 0x08, index: 0x10, vertex: 0x20, uniform: 0x40, read: 0x01 };
/** Uniforms start at multiples of this, which every device allows. */
const STEP = 256;
const DEPTH: GPUTextureFormat = "depth32float";
type Thing = THREE.Mesh & { isPoints?: boolean; isLine?: boolean; isLineSegments?: boolean; isInstancedMesh?: boolean; isSprite?: boolean; count: number; instanceMatrix: THREE.InstancedBufferAttribute; instanceColor: THREE.InstancedBufferAttribute | null; customDepthMaterial?: THREE.Material };
type Attribute = THREE.BufferAttribute & { isInterleavedBufferAttribute?: boolean; data?: THREE.InterleavedBuffer; isInstancedBufferAttribute?: boolean };

/** Numbers of a shape on the card. */
interface Store { buffer: GPUBuffer; version: number; format: GPUVertexFormat; stride: number; way: "f" | "i" | "u"; /** Numbers there are for each corner here, and are kept for it on the card. */ from: number; to: number }
/** A pipeline, or word of when it'll be there. */
interface Made { ready: GPURenderPipeline | null; coming: Promise<void> | null }
/** One shader, for all materials that come to the same. */
interface Code extends Omit<Known, "asked"> {
  id: number;
  vertex: GPUShaderModule;
  fragment: GPUShaderModule;
  /** Whether its second half decides if there's anything there at all: shadows can do without it otherwise. */
  cuts: boolean;
  own: GPUBindGroupLayout;
  layout: GPUPipelineLayout;
  pipelines: Map<number, Made>;
  /** The same by what was asked for, as many a key comes to the same in the end. */
  same: Map<string, Made>;
}
/** A material together with its shader. */
interface Dressed {
  code: Code;
  uniforms: Uniforms;
  write: { at: number; field: Field; from: { value: unknown } }[];
  pictures: { from: { value: unknown }; kind: Kind; exact: boolean }[];
  /** Its pictures as they were last looked up, and the group the card knows them by. */
  found: Picture[];
  group: GPUBindGroup | null;
  room: number;
  others: Map<string, GPUBindGroup>;
  /** Where its numbers are now, and since when. */
  at: number;
  since: number;
}
/** What it was dressed for last: nearly always the same as now. */
interface Last { mood: number; form: number; side: number; flags: number; dressed: Dressed }
interface Mood { id: number; around: Omit<Around, "instanced" | "tinted" | "has"> }
interface Item { id: number; object: Thing; geometry: THREE.BufferGeometry; material: THREE.Material; groupOrder: number; renderOrder: number; z: number; group: null }
/** What pictures are drawn into: how, and which. */
interface Onto { id: number; format: GPUTextureFormat | null; samples: number; depth: GPUTextureFormat | null; screen: boolean; width: number; height: number; canvas: Canvas | null }
interface Ready { pipeline: GPURenderPipeline; dressed: Dressed; own: GPUBindGroup | null; stores: Store[]; index: { buffer: GPUBuffer; format: GPUIndexFormat } | null; thing: number; first: number; count: number; instances: number; /** Which of the instances: from, how many, and so on. */ runs: number[] | null; points: boolean }
interface Lit { suns: THREE.DirectionalLight[]; skies: THREE.HemisphereLight[]; ambient: THREE.Color; shadows: THREE.DirectionalLight[] }

interface Numbers { f: Float32Array<ArrayBuffer>; u: Uint32Array<ArrayBuffer>; buffer: GPUBuffer; used: number; id: number; things: GPUBindGroup }

const v3 = new THREE.Vector3(), v4 = new THREE.Vector4(), m3 = new THREE.Matrix3(), m4 = new THREE.Matrix4(), hue = new THREE.Color();
const FACTOR: Record<number, GPUBlendFactor> = { [THREE.ZeroFactor]: "zero", [THREE.OneFactor]: "one", [THREE.SrcColorFactor]: "src", [THREE.OneMinusSrcColorFactor]: "one-minus-src", [THREE.SrcAlphaFactor]: "src-alpha", [THREE.OneMinusSrcAlphaFactor]: "one-minus-src-alpha", [THREE.DstColorFactor]: "dst", [THREE.OneMinusDstColorFactor]: "one-minus-dst", [THREE.DstAlphaFactor]: "dst-alpha", [THREE.OneMinusDstAlphaFactor]: "one-minus-dst-alpha" };
const NEARER: Record<number, GPUCompareFunction> = { [THREE.NeverDepth]: "never", [THREE.AlwaysDepth]: "always", [THREE.LessDepth]: "less", [THREE.LessEqualDepth]: "less-equal", [THREE.EqualDepth]: "equal", [THREE.GreaterEqualDepth]: "greater-equal", [THREE.GreaterDepth]: "greater", [THREE.NotEqualDepth]: "not-equal" };

/** How to put what a material draws over what's there. */
function blend(m: THREE.Material): GPUBlendState | undefined {
  const of = (srcFactor: GPUBlendFactor, dstFactor: GPUBlendFactor): GPUBlendComponent => ({ operation: "add", srcFactor, dstFactor });
  if (m.blending === THREE.NoBlending || (m.blending === THREE.NormalBlending && !m.transparent)) return undefined;
  if (m.blending === THREE.CustomBlending) return { color: of(FACTOR[m.blendSrc], FACTOR[m.blendDst]), alpha: of(FACTOR[m.blendSrcAlpha ?? m.blendSrc], FACTOR[m.blendDstAlpha ?? m.blendDst]) };
  const src = m.premultipliedAlpha ? "one" : "src-alpha";
  if (m.blending === THREE.AdditiveBlending) return { color: of(src, "one"), alpha: of("one", "one") };
  return { color: of(src, "one-minus-src-alpha"), alpha: of("one", "one-minus-src-alpha") };
}

export class GpuRenderer {
  readonly domElement: HTMLCanvasElement;
  readonly shadowMap = { enabled: false, type: THREE.PCFShadowMap as THREE.ShadowMapType, autoUpdate: true, needsUpdate: false };
  readonly info = { render: { calls: 0, triangles: 0, frame: 0 }, memory: { geometries: 0 } };
  toneMapping: THREE.ToneMapping = THREE.NoToneMapping;
  toneMappingExposure = 1;
  outputColorSpace = THREE.SRGBColorSpace;
  autoClear = true;
  autoClearColor = true;
  autoClearDepth = true;

  private readonly device: GPUDevice;
  private readonly context: GPUCanvasContext;
  private readonly screenFormat: GPUTextureFormat;
  private readonly samples: number;
  private readonly pictures: Pictures;
  private readonly wide = new THREE.Vector2(300, 150);
  private ratio = 1;
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly back = { colour: new THREE.Color(0), alpha: 1 };
  /** What to wipe the picture with before anything else is drawn into it, if it's to be. */
  private wipe: GPUColorDict | null = null;
  private nearFirst: ((a: Item, b: Item) => number) | null = null;

  constructor(o: { antialias?: boolean; canvas?: HTMLCanvasElement } = {}) {
    const { device, canvas } = theCard();
    this.device = device;
    this.domElement = o.canvas ?? document.createElement("canvas");
    this.context = this.domElement.getContext("webgpu")!;
    this.context.configure({ device, format: canvas, alphaMode: "opaque" });
    this.screenFormat = canvas;
    this.samples = o.antialias ? 4 : 1;
    this.pictures = new Pictures(device, () => this.pen(), (x) => this.bin.push(x));
    const see = VERTEX | FRAGMENT;
    this.pictureLayout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: see, buffer: { hasDynamicOffset: true, minBindingSize: PICTURE.size } },
      ...Array.from({ length: SUNS }, (_, k): GPUBindGroupLayoutEntry => ({ binding: k + 1, visibility: FRAGMENT, texture: { sampleType: "depth" } })),
      { binding: SUNS + 1, visibility: FRAGMENT, sampler: { type: "comparison" } }, { binding: SUNS + 2, visibility: FRAGMENT, texture: {} }, { binding: SUNS + 3, visibility: FRAGMENT, sampler: {} }] });
    this.thingLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: see, buffer: { hasDynamicOffset: true, minBindingSize: THING.size } }] });
    this.none = device.createBindGroupLayout({ entries: [] });
    this.nothing = device.createBindGroup({ layout: this.none, entries: [] });
    this.numbers = this.room(1 << 20);
    this.full = [];
    this.ahead = new Ahead((known, asked) => device.createRenderPipelineAsync(this.recipe(this.coded(known), asked)), (sign, asked) => !!this.signed.get(sign)?.same.has(asked));
    void this.ahead.from(new URL(`ahead/${this.samples > 1 ? "phone" : "computer"}.json`, document.baseURI).href);
  }

  // ------------------------------------------------------------------------------------------------ settings
  setSize(w: number, h: number) {
    this.wide.set(w, h);
    Object.assign(this.domElement, { width: Math.floor(w * this.ratio), height: Math.floor(h * this.ratio) });
    Object.assign(this.domElement.style, { width: `${w}px`, height: `${h}px` });
  }
  setPixelRatio(r: number) {
    this.ratio = r;
    this.setSize(this.wide.x, this.wide.y);
  }
  getPixelRatio(): number {
    return this.ratio;
  }
  getSize(out: THREE.Vector2): THREE.Vector2 {
    return out.copy(this.wide);
  }
  setOpaqueSort(f: ((a: never, b: never) => number) | null) {
    this.nearFirst = f as typeof this.nearFirst;
  }
  setClearColor(c: THREE.ColorRepresentation, alpha = 1) {
    this.back.colour.set(c);
    this.back.alpha = alpha;
  }
  getClearColor(out: THREE.Color): THREE.Color {
    return out.copy(this.back.colour);
  }
  setClearAlpha(a: number) {
    this.back.alpha = a;
  }
  getClearAlpha(): number {
    return this.back.alpha;
  }
  setRenderTarget(t: THREE.WebGLRenderTarget | null) {
    if (t !== this.target) this.settle();
    this.target = t;
  }
  getRenderTarget(): THREE.WebGLRenderTarget | null {
    return this.target;
  }
  private get backdrop(): GPUColorDict {
    const { colour: c, alpha: a } = this.back;
    return { r: c.r, g: c.g, b: c.b, a };
  }
  clear() {
    this.wipe = this.backdrop;
  }
  clearDepth() { /* every picture starts with its own distances */ }
  private coming = 0;
  setAnimationLoop(f: ((t: number) => void) | null) {
    cancelAnimationFrame(this.coming);
    const step = (t: number) => {
      this.coming = requestAnimationFrame(step);
      f!(t);
    };
    if (f) this.coming = requestAnimationFrame(step);
  }
  initTexture(t: THREE.Texture) {
    this.pictures.look(t);
  }
  dispose() {
    this.setAnimationLoop(null);
  }

  // ------------------------------------------------------------------------------------------------ sending work to the card
  private encoder: GPUCommandEncoder | null = null;
  private open: { pass: GPURenderPassEncoder; onto: Onto; target: THREE.WebGLRenderTarget | null } | null = null;
  private bin: { destroy: () => void }[] = [];
  private readonly none: GPUBindGroupLayout;
  private readonly nothing: GPUBindGroup;
  /** The numbers of everything that's drawn, in a few big pieces here and on the card. */
  private numbers: Numbers;
  /** Pieces that are full, and ones to use again. */
  private full: Numbers[];
  private readonly empty: Numbers[] = [];
  private pieces = 0;
  private room(bytes: number): Numbers {
    const f = new Float32Array(bytes / 4), buffer = this.device.createBuffer({ size: bytes, usage: BUFFER.uniform | BUFFER.copyTo });
    return { f, u: new Uint32Array(f.buffer), buffer, used: 0, id: ++this.pieces, things: this.device.createBindGroup({ layout: this.thingLayout, entries: [{ binding: 0, resource: { buffer, size: THING.size } }] }) };
  }
  private take(bytes: number): number {
    const at = this.numbers.used;
    this.numbers.used += Math.ceil(bytes / STEP) * STEP;
    return at;
  }
  /** Make sure this many things more fit in one piece. */
  private spacious(things: number) {
    const { numbers } = this, need = numbers.used + 64 * STEP + things * (THING.size + 3 * STEP);
    if (need <= numbers.buffer.size) return;
    this.full.push(numbers);
    const k = this.empty.findIndex((x) => x.buffer.size >= need);
    this.numbers = k < 0 ? this.room(Math.max(1 << 20, 2 ** Math.ceil(Math.log2(need)))) : this.empty.splice(k, 1)[0];
  }
  private pen(): GPUCommandEncoder {
    this.end();
    if (!this.encoder) {
      this.encoder = this.device.createCommandEncoder();
      queueMicrotask(() => this.flush());
    }
    return this.encoder;
  }
  private end() {
    this.open?.pass.end();
    this.open = null;
  }
  /** Send everything drawn so far on its way. */
  flush() {
    this.end();
    const { encoder } = this;
    if (encoder) {
      for (const n of [...this.full, this.numbers]) if (n.used) this.device.queue.writeBuffer(n.buffer, 0, n.f, 0, n.used / 4);
      this.encoder = null;
      this.device.queue.submit([encoder.finish()]);
    }
    this.empty.push(...this.full);
    this.full = [];
    for (const n of [...this.empty, this.numbers]) n.used = 0;
    if (this.bin.length) {
      for (const x of this.bin) x.destroy();
      this.bin = [];
    }
  }
  /** Whoever clears and draws nothing still wants it cleared. */
  private settle() {
    if (!this.wipe) return;
    this.begin(this.onto(true), this.wipe);
    this.end();
  }

  private readonly ontos = new Map<string, number>();
  /** What's drawn into now. One picture over the whole of the screen needs no smooth edges and no distances (`flat`). And a picture with
   * smooth edges is only that while it's being drawn: what's laid over it later goes on the finished one. */
  private onto(flat = false): Onto {
    const { target } = this;
    let o: Omit<Onto, "id">;
    if (!target) o = { format: this.screenFormat, samples: flat ? 1 : this.samples, depth: flat ? null : DEPTH, screen: true, width: this.domElement.width, height: this.domElement.height, canvas: null };
    else {
      const c = this.pictures.canvas(target), over = c.samples > 1 && c.used && !this.wipe && !this.autoClear && this.open?.target !== target;
      o = { format: c.format, samples: over ? 1 : c.samples, depth: over ? null : c.depthFormat, screen: false, width: c.width, height: c.height, canvas: c };
    }
    return this.known(o);
  }
  private known(o: Omit<Onto, "id">): Onto {
    const key = `${o.format}${o.samples}${o.depth}${o.screen}`;
    let id = this.ontos.get(key);
    if (id === undefined) this.ontos.set(key, (id = this.ontos.size));
    return { id, ...o };
  }
  /** What the screen needs beside itself: its distances, and four dots a pixel. */
  private screen: { w: number; h: number; all: GPUTexture[]; many: GPUTextureView | null; depth: GPUTextureView } | null = null;
  private beside(w: number, h: number) {
    if (this.screen?.w === w && this.screen.h === h) return this.screen;
    if (this.screen) this.bin.push(...this.screen.all);
    const make = (format: GPUTextureFormat) => this.device.createTexture({ size: [w, h], format, sampleCount: this.samples, usage: 0x10 }), depth = make(DEPTH), many = this.samples > 1 ? make(this.screenFormat) : null;
    return (this.screen = { w, h, all: many ? [depth, many] : [depth], many: many && many.createView(), depth: depth.createView() });
  }
  private begin(onto: Onto, wipe: GPUColorDict | null): GPURenderPassEncoder {
    const { target, open } = this;
    if (open && open.target === target && !wipe && open.onto.samples === onto.samples) return open.pass;
    const pen = this.pen(), c = onto.canvas, clearValue = wipe ?? this.backdrop;
    this.wipe = null;
    let colour: GPURenderPassColorAttachment | null = null, depth: GPUTextureView | null = null, keep = false;
    const into = (view: GPUTextureView, many: GPUTextureView | null, fresh: boolean): GPURenderPassColorAttachment => onto.samples > 1 ? { view: many!, resolveTarget: view, loadOp: "clear", storeOp: "discard", clearValue } : { view, loadOp: fresh ? "clear" : "load", storeOp: "store", clearValue };
    if (!c) {
      const b = onto.depth ? this.beside(onto.width, onto.height) : null;
      colour = into(this.context.getCurrentTexture().createView(), b && b.many, true);
      depth = b && b.depth;
    } else {
      if (c.format) colour = into(c.colourView!, c.many, !!wipe || !c.used);
      depth = onto.depth && c.depthView;
      keep = !!target!.depthTexture;
      c.used = c.stale = true;
    }
    const pass = pen.beginRenderPass({ colorAttachments: colour ? [colour] : [], ...(depth && { depthStencilAttachment: { view: depth, depthLoadOp: "clear", depthStoreOp: keep ? "store" : "discard", depthClearValue: 1 } }) });
    this.open = { pass, onto, target };
    return pass;
  }

  // ------------------------------------------------------------------------------------------------ shapes
  private readonly stores = new WeakMap<object, Store>();
  private readonly indices = new WeakMap<object, { buffer: GPUBuffer; format: GPUIndexFormat; version: number }>();
  /** What shapes have at their corners, and a number for each such set. */
  private readonly forms = new WeakMap<THREE.BufferGeometry, { many: number; id: number }>();
  private readonly sets = new Map<string, number>();
  private form(g: THREE.BufferGeometry): number {
    let f = this.forms.get(g), many = 0;
    for (const _ in g.attributes) many++;
    if (!f || f.many !== many) {
      if (!f) {
        g.addEventListener("dispose", this.dropShape);
        this.info.memory.geometries++;
      }
      const key = Object.entries(g.attributes as Record<string, Attribute>).map(([n, a]) => `${n} ${a.array.constructor.name} ${a.itemSize} ${a.normalized} ${!!a.isInstancedBufferAttribute}`).sort().join();
      let id = this.sets.get(key);
      if (id === undefined) this.sets.set(key, (id = this.sets.size));
      this.forms.set(g, (f = { many, id }));
    }
    return f.id;
  }
  private readonly dropShape = (e: { target: THREE.BufferGeometry }) => {
    const g = e.target;
    g.removeEventListener("dispose", this.dropShape);
    this.forms.delete(g);
    this.info.memory.geometries--;
    for (const a of [...Object.values(g.attributes), ...(g.index ? [g.index] : [])]) this.drop(a as Attribute);
  };
  private drop(a: object) {
    for (const map of [this.stores, this.indices]) {
      const s = map.get(a);
      if (s) this.bin.push(s.buffer);
      map.delete(a);
    }
  }
  private store(a: Attribute): Store {
    const of = a.isInterleavedBufferAttribute ? a.data! : a, had = this.stores.get(a);
    if (had && had.version === of.version) return had;
    const { queue } = this.device, array = a.array as Float32Array<ArrayBuffer>, n = a.itemSize, size = array.BYTES_PER_ELEMENT, to = size === 4 ? n : size === 2 ? Math.ceil(n / 2) * 2 : 4, spread = a.isInterleavedBufferAttribute || to !== n;
    /** Corners `from` up to `end`, in the way the card wants them: WebGPU has no rows of three bytes. */
    const lay = (from: number, end: number) => {
      const out = new (array.constructor as Float32ArrayConstructor)((end - from) * to), step = a.isInterleavedBufferAttribute ? a.data!.stride : n, off = a.isInterleavedBufferAttribute ? (a as unknown as THREE.InterleavedBufferAttribute).offset : 0;
      for (let k = from, o = 0; k < end; k++, o += to) for (let j = 0; j < n; j++) out[o + j] = array[k * step + off + j];
      return out;
    };
    const bytes = Math.max(4, Math.ceil((a.count * to * size) / 4) * 4);
    if (had && had.buffer.size >= bytes) {
      const ranges = a.updateRanges?.length ? a.updateRanges : [{ start: 0, count: a.count * n }];
      for (const { start, count } of ranges) {
        const from = Math.floor(start / n), end = Math.min(a.count, Math.ceil((start + count) / n));
        if (end <= from) continue;
        if (spread) queue.writeBuffer(had.buffer, from * to * size, lay(from, end));
        else {
          const first = Math.floor((from * n * size) / 4) * 4, last = Math.min(array.byteLength, Math.ceil((end * n * size) / 4) * 4);
          queue.writeBuffer(had.buffer, first, array.buffer, array.byteOffset + first, Math.floor((last - first) / 4) * 4);
        }
      }
      a.clearUpdateRanges?.();
      had.version = of.version;
      return had;
    }
    if (had) this.bin.push(had.buffer);
    const buffer = this.device.createBuffer({ size: bytes, usage: BUFFER.vertex | BUFFER.copyTo, mappedAtCreation: true }), data = spread ? lay(0, a.count) : array;
    new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, Math.min(bytes, data.byteLength)));
    buffer.unmap();
    a.clearUpdateRanges?.();
    a.onUploadCallback?.();
    const way = wayOf(a), whole = array.constructor.name, base = size === 4 ? (whole === "Float32Array" ? "float32" : way === "i" ? "sint32" : "uint32") : `${whole.startsWith("Uint") ? (a.normalized ? "unorm" : "uint") : a.normalized ? "snorm" : "sint"}${8 * size}`;
    const s: Store = { buffer, version: of.version, format: `${base}${to > 1 ? `x${to}` : ""}` as GPUVertexFormat, stride: to * size, way, from: n, to };
    this.stores.set(a, s);
    return s;
  }
  private index(a: THREE.BufferAttribute) {
    let had = this.indices.get(a);
    if (had?.version === a.version) return had;
    if (had) this.bin.push(had.buffer);
    const array = a.array as Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, data = array.BYTES_PER_ELEMENT === 1 ? new Uint16Array(array) : array, buffer = this.device.createBuffer({ size: Math.max(4, Math.ceil(data.byteLength / 4) * 4), usage: BUFFER.index | BUFFER.copyTo, mappedAtCreation: true });
    new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    buffer.unmap();
    a.onUploadCallback?.();
    this.indices.set(a, (had = { buffer, format: data.BYTES_PER_ELEMENT === 4 ? "uint32" : "uint16", version: a.version }));
    return had;
  }

  // ------------------------------------------------------------------------------------------------ materials
  private readonly codes = new Map<string, Code>();
  /** The same by what they were made from. */
  private readonly signed = new Map<string, Code>();
  /** Shaders and pipelines that were found out about before the page was opened. */
  private readonly ahead: Ahead;
  private readonly pictureLayout: GPUBindGroupLayout;
  private readonly thingLayout: GPUBindGroupLayout;
  private readonly wardrobe = new WeakMap<THREE.Material, { version: number; last: Last | null; by: Map<string, Dressed>; /** From before it changed, to draw with until its new shader is made. */ old: Map<string, Dressed> | null }>();
  /** Counts up with every scene drawn. */
  private turn = 0;
  /** What scenes are like as far as shaders care: how many lights, fog, onto the screen or not. A number for each. */
  private readonly moods = new Map<string, number>();
  private mood(onto: Onto, lit: Lit, fog: boolean): Mood {
    const shadows = this.shadowMap.enabled ? lit.shadows.length : 0, key = [lit.suns.length, lit.skies.length, shadows, fog, onto.screen, onto.screen && this.toneMapping].join();
    let id = this.moods.get(key);
    if (id === undefined) this.moods.set(key, (id = this.moods.size));
    return { id, around: { suns: lit.suns.length, shadows, skies: lit.skies.length, fog, screen: onto.screen, toneMapping: this.toneMapping } };
  }

  private dress(o: Thing, g: THREE.BufferGeometry, m: THREE.Material, mood: Mood): { now: Dressed; before: Dressed | null } {
    const x = m as THREE.MeshStandardMaterial, form = this.form(g), flags = +!!o.isInstancedMesh | (+!!(o.isInstancedMesh && o.instanceColor) << 1) | (+!!o.isPoints << 2) | (+(x.alphaTest > 0) << 3) | (+!!x.map << 4);
    let w = this.wardrobe.get(m);
    if (!w) this.wardrobe.set(m, (w = { version: m.version, last: null, by: new Map(), old: null }));
    if (w.version !== m.version) {
      if (w.by.size) w.old = w.by;
      Object.assign(w, { by: new Map(), last: null, version: m.version });
    }
    const { last } = w;
    if (last && last.mood === mood.id && last.form === form && last.side === m.side && last.flags === flags && this.fits(last.dressed)) return { now: last.dressed, before: w.old && (w.old.get([mood.id, form, m.side, flags].join()) ?? null) };
    const key = [mood.id, form, m.side, flags].join();
    let d = w.by.get(key);
    if (!d || !this.fits(d)) w.by.set(key, (d = this.make(o, g, m, { ...mood.around, instanced: !!(flags & 1), tinted: !!(flags & 2), has: (n) => n in g.attributes }, form)));
    w.last = { mood: mood.id, form, side: m.side, flags, dressed: d };
    return { now: d, before: w.old?.get(key) ?? null };
  }
  /** Look its pictures up again. False if one is of another sort than its shader was made for. */
  private fits(d: Dressed): boolean {
    if (d.since === this.turn) return true;
    for (let k = 0; k < d.pictures.length; k++) {
      const p = d.pictures[k], now = this.pictures.look(p.from.value as THREE.Texture | null, p.kind);
      if (p.from.value && (now.kind !== p.kind || now.exact !== p.exact)) return false;
      if (d.found[k] !== now) {
        d.found[k] = now;
        d.group = null;
      }
    }
    return true;
  }
  private make(o: Thing, g: THREE.BufferGeometry, m: THREE.Material, around: Around, form: number): Dressed {
    const source = assemble(m, around), { uniforms: u } = source;
    refresh(m, u);
    const kinds = new Map<string, Picture>();
    for (const [, names] of `${source.vertex}\n${source.fragment}`.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?sampler\w+\s+([^;[]+);/g)) for (const n of names.split(",").map((x) => x.trim())) if (u[n]?.value) kinds.set(n, this.pictures.look(u[n].value as THREE.Texture));
    const key = [keyOf(m, around), form, +!!o.isPoints, ...[...kinds].map(([n, p]) => `${n}${p.kind}${+p.exact}`)].join("|");
    let code = this.codes.get(key);
    if (!code) {
      const has = { ...g.attributes, ...(o.isInstancedMesh && { instanceMatrix: o.instanceMatrix, instanceColor: o.instanceColor }) } as Record<string, Attribute | null>;
      const options = { points: !!o.isPoints, kind: (n: string) => kinds.get(n)?.kind, attribute: (n: string) => (has[n] ? wayOf(has[n]) : null) };
      const sign = signOf([source.vertex, source.fragment, options.points, ...[...kinds].map(([n, p]) => `${n}${p.kind}${+p.exact}`), ...Object.keys(has).filter((n) => has[n]).sort().map((n) => n + options.attribute(n))].join("|"));
      code = this.signed.get(sign);
      if (!code) {
        const early = this.ahead.code(sign);
        code = this.coded(early ?? (() => {
          const program = toWgsl(source.vertex, source.fragment, options);
          return { sign, program, entries: bindings(program, kinds) };
        })());
      }
      this.codes.set(key, code);
    }
    const d: Dressed = {
      code, uniforms: u, found: [], group: null, room: 0, others: new Map(), at: 0, since: 0,
      write: code.program.own.fields.map((field) => ({ field, at: field.offset / 4, from: u[field.name] ?? { value: 0 } })),
      pictures: code.program.textures.map(({ name, kind }) => ({ kind, from: u[name] ?? { value: null }, exact: kinds.get(name)?.exact ?? false })),
    };
    this.fits(d);
    return d;
  }
  /** The card's side of a shader. */
  private coded(k: Omit<Known, "asked">): Code {
    let code = this.signed.get(k.sign);
    if (code) return code;
    const { device } = this, { program, entries, sign } = k, own = entries.length ? device.createBindGroupLayout({ entries }) : this.none;
    code = {
      id: this.signed.size, sign, program, entries, own, cuts: /\bdiscard;|gl_FragDepth/.test(program.fragment), pipelines: new Map(), same: new Map(),
      vertex: this.module(program.vertex), fragment: this.module(program.fragment),
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.pictureLayout, own, this.thingLayout] }),
    };
    this.signed.set(sign, code);
    return code;
  }
  /** Many materials differ in one half only. */
  private readonly modules = new Map<string, GPUShaderModule>();
  private module(code: string): GPUShaderModule {
    let m = this.modules.get(code);
    if (!m) this.modules.set(code, (m = this.device.createShaderModule({ code })));
    return m;
  }
  /** All shaders so far and what they were used for, to be put beside the page for the next one who opens it. */
  kept(): File {
    return pack([...this.signed.values()].filter((c) => c.same.size).map(({ sign, program, entries, same }) => ({ sign, program, entries, asked: [...same.keys()] })));
  }
  /** What a material asks of the card besides its shader, as a number. */
  private readonly rares = new Map<string, number>([["", 0]]);
  private ask(m: THREE.Material, o: Thing, mirrored: boolean): number {
    let rare = 0;
    if (m.polygonOffset || m.blending === THREE.CustomBlending) {
      const key = [m.polygonOffset && [m.polygonOffsetUnits, m.polygonOffsetFactor], m.blending === THREE.CustomBlending && [m.blendSrc, m.blendDst, m.blendSrcAlpha, m.blendDstAlpha]].join();
      rare = this.rares.get(key) ?? this.rares.size;
      this.rares.set(key, rare);
    }
    return m.side | (+mirrored << 2) | (m.blending << 3) | (+m.transparent << 6) | (+m.premultipliedAlpha << 7) | (+m.depthTest << 8) | (+m.depthWrite << 9) | (m.depthFunc << 10) | (+m.colorWrite << 13) | (+m.alphaToCoverage << 14) | (+!!o.isLine << 15) | (+!!o.isLineSegments << 16) | (rare << 17);
  }
  /** The card's own program for a shader, for one kind of shape drawn into one kind of picture. Null while it's being made. */
  private pipeline(code: Code, m: THREE.Material, o: Thing, g: THREE.BufferGeometry, stores: Store[], onto: Onto, now: boolean): GPURenderPipeline | null {
    const mirrored = !!o.isMesh && o.matrixWorld.determinant() < 0, key = this.ask(m, o, mirrored) + 2 ** 24 * (onto.id + 64 * this.form(g));
    let p = code.pipelines.get(key);
    if (p && (p.ready || !now)) return p.ready;
    const instanced = (name: string) => o.isPoints || name === "instanceMatrix" || name === "instanceColor" || !!(g.attributes[name] as Attribute | undefined)?.isInstancedBufferAttribute, shade = !onto.format;
    const what: Asked = {
      flipY: onto.screen ? 1 : -1,
      buffers: stores.map((s, k): GPUVertexBufferLayout => {
        const { name, type, location } = code.program.attributes[k];
        return { arrayStride: s.stride, stepMode: instanced(name) ? "instance" : "vertex", attributes: type === "mat4" ? [0, 1, 2, 3].map((q) => ({ shaderLocation: location + q, offset: 16 * q, format: "float32x4" })) : [{ shaderLocation: location, offset: 0, format: s.format }] };
      }),
      // Pictures drawn into are upside down here, and so is what counts as the front.
      primitive: { topology: o.isLineSegments ? "line-list" : o.isLine ? "line-strip" : "triangle-list", frontFace: onto.screen !== mirrored ? "ccw" : "cw", cullMode: m.side === THREE.DoubleSide || o.isPoints ? "none" : m.side === THREE.BackSide ? "front" : "back" },
      multisample: { count: onto.samples, alphaToCoverageEnabled: m.alphaToCoverage && onto.samples > 1 },
      ...(onto.depth && { depthStencil: { format: onto.depth, depthCompare: m.depthTest ? NEARER[m.depthFunc] : "always", depthWriteEnabled: m.depthTest && m.depthWrite, ...(m.polygonOffset && !o.isLine && !o.isPoints && { depthBias: m.polygonOffsetUnits, depthBiasSlopeScale: m.polygonOffsetFactor }) } }),
      targets: shade ? (code.cuts ? [] : null) : [{ format: onto.screen ? "canvas" : onto.format!, blend: blend(m), writeMask: m.colorWrite ? 0xf : 0 }],
    }, asked = JSON.stringify(what);
    p = code.same.get(asked);
    if (!p) {
      const early = this.ahead.pipeline(code.sign, asked, now), made: Made = (p = { ready: early?.ready ?? null, coming: null });
      if (!p.ready && !now) p.coming = (early?.made ?? this.device.createRenderPipelineAsync(this.recipe(code, what))).then((x) => { made.ready = x; }, (e: Error) => console.error(`the WebGPU version couldn't make a shader: ${e.message}`));
      code.same.set(asked, p);
    }
    if (now) p.ready ??= this.device.createRenderPipeline(this.recipe(code, what));
    code.pipelines.set(key, p);
    return p.ready;
  }
  private recipe(code: Pick<Code, "layout" | "vertex" | "fragment">, { flipY, buffers, targets, ...rest }: Asked): GPURenderPipelineDescriptor {
    return {
      ...rest, layout: code.layout, vertex: { module: code.vertex, constants: { flipY }, buffers },
      ...(targets && { fragment: { module: code.fragment, constants: { flipY }, targets: targets.map((t) => ({ ...t, format: t.format === "canvas" ? this.screenFormat : t.format })) } }),
    };
  }

  /** Lay a material's numbers out for the card, once for each scene, and have the group of its pictures ready. */
  private lay(d: Dressed, m: THREE.Material) {
    const { size } = d.code.program.own, { f, u, id } = this.numbers;
    if (d.since !== this.turn) {
      d.since = this.turn;
      if (size) {
        refresh(m, d.uniforms);
        d.at = this.take(size);
        for (const { at, field, from } of d.write) put(f, u, d.at / 4 + at, field, from.value);
      }
    }
    if (d.group && (d.room === id || !size)) return;
    const { code } = d, key = [size && id, ...d.found.map((p) => p.id)].join();
    let g = d.others.get(key);
    if (!g) {
      const entries: GPUBindGroupEntry[] = size ? [{ binding: 0, resource: { buffer: this.numbers.buffer, size } }] : [];
      code.program.textures.forEach(({ binding, kind }, k) => {
        entries.push({ binding, resource: d.found[k].view });
        if (kind !== "depth" && kind !== "depths") entries.push({ binding: binding + 1, resource: d.found[k].sampler });
      });
      if (d.others.size > 8) d.others.clear(); // pictures that take turns are two or three
      d.others.set(key, (g = this.device.createBindGroup({ layout: code.own, entries })));
    }
    d.group = g;
    d.room = id;
  }

  // ------------------------------------------------------------------------------------------------ one picture
  private readonly frustum = new THREE.Frustum();
  private readonly seen = new THREE.Matrix4();
  private solid: Item[] = [];
  private clear_: Item[] = [];
  private readonly spare: Item[] = [];
  private spent = 0;
  private lit: Lit = { suns: [], skies: [], ambient: new THREE.Color(0), shadows: [] };

  private gather(o: THREE.Object3D, camera: THREE.Camera, order: number) {
    if (!o.visible) return;
    if (o.layers.test(camera.layers)) {
      const t = o as Thing & { isGroup?: boolean; isLight?: boolean };
      if (t.isGroup) order = o.renderOrder;
      else if (t.isLight) this.light(o as THREE.Light);
      else if (t.isMesh || t.isLine || t.isPoints || t.isSprite) {
        if (!t.frustumCulled || t.intersectsFrustum(this.frustum)) {
          const g = t.geometry, m = t.material as THREE.Material, s = t as Thing & { boundingSphere?: THREE.Sphere | null };
          if (s.boundingSphere === null) (t as unknown as THREE.InstancedMesh).computeBoundingSphere();
          if (s.boundingSphere === undefined && !g.boundingSphere) g.computeBoundingSphere();
          v4.copy((s.boundingSphere ?? g.boundingSphere!).center as unknown as THREE.Vector4).setW(1).applyMatrix4(t.matrixWorld).applyMatrix4(this.seen);
          if (m.visible) {
            const item = (this.spare[this.spent] ??= {} as Item);
            this.spent++;
            Object.assign(item, { id: o.id, object: t, geometry: g, material: m, groupOrder: order, renderOrder: o.renderOrder, z: v4.z, group: null });
            (m.transparent ? this.clear_ : this.solid).push(item);
          }
        }
      }
    }
    for (const c of o.children) this.gather(c, camera, order);
  }
  private light(l: THREE.Light) {
    const { lit } = this, d = l as THREE.DirectionalLight & { isDirectionalLight?: boolean; isHemisphereLight?: boolean; isAmbientLight?: boolean };
    if (d.isDirectionalLight) {
      if (lit.suns.length === SUNS) throw new Error("the WebGPU version can't draw this many suns");
      if (l.castShadow) lit.suns.splice(lit.shadows.push(d) - 1, 0, d); // those with shadows come first
      else lit.suns.push(d);
    } else if (d.isHemisphereLight) lit.skies.push(l as unknown as THREE.HemisphereLight);
    else if (d.isAmbientLight) lit.ambient.add(hue.copy(l.color).multiplyScalar(l.intensity));
    else throw new Error(`the WebGPU version can't draw a ${l.type} yet`);
  }

  /** Numbers for the whole picture: where the camera is, and every light. */
  private describe(camera: THREE.Camera, onto: Onto, lit: Lit, fog: THREE.FogExp2 | null): number {
    const at = this.take(PICTURE.size), { f, u } = this.numbers, view = camera.matrixWorldInverse, set = (name: string, value: unknown) => put(f, u, (at + PLACE[name].offset) / 4, PLACE[name], value);
    set("projectionMatrix", camera.projectionMatrix);
    set("viewMatrix", view);
    set("cameraPosition", v3.setFromMatrixPosition(camera.matrixWorld));
    set("isOrthographic", (camera as THREE.OrthographicCamera).isOrthographicCamera === true);
    set("toneMappingExposure", this.toneMappingExposure);
    set("viewport", v4.set(onto.width, onto.height, 0, 0));
    set("ambientLightColor", lit.ambient);
    f.fill(0, (at + PLACE.lightProbe.offset) / 4, (at + PLACE.lightProbe.offset) / 4 + 36);
    if (fog) {
      set("fogColor", fog.color);
      set("fogDensity", fog.density);
    }
    const facing = (l: THREE.Object3D, target: THREE.Object3D | null, o: number) => {
      v3.setFromMatrixPosition(l.matrixWorld);
      if (target) v3.sub(m4v.setFromMatrixPosition(target.matrixWorld));
      v3.transformDirection(view).toArray(f, o);
    }, shine = (c: THREE.Color, by: number, o: number) => f.set([c.r * by, c.g * by, c.b * by], o);
    lit.suns.forEach((l, k) => {
      const o = (at + PLACE.directionalLights.offset) / 4 + 8 * k;
      facing(l, l.target, o);
      shine(l.color, l.intensity, o + 4);
      if (!l.castShadow) return;
      const s = l.shadow;
      f.set([s.intensity, s.bias, s.normalBias, s.radius, s.mapSize.x, s.mapSize.y], (at + PLACE.directionalLightShadows.offset) / 4 + 8 * k);
      f.set(s.matrix.elements, (at + PLACE.directionalShadowMatrix.offset) / 4 + 16 * k);
    });
    lit.skies.forEach((l, k) => {
      const o = (at + PLACE.hemisphereLights.offset) / 4 + 12 * k;
      facing(l, null, o);
      shine(l.color, l.intensity, o + 4);
      shine(l.groundColor, l.intensity, o + 8);
    });
    return at;
  }
  private readonly pictureGroups = new Map<string, GPUBindGroup>();
  private whole(lit: Lit, shading: boolean): GPUBindGroup {
    const found = Array.from({ length: SUNS }, (_, k) => this.pictures.look(shading ? null : lit.shadows[k]?.shadow.map?.depthTexture, "shade")), key = `${this.numbers.id} ${found.map((p) => p.id).join()}`;
    let g = this.pictureGroups.get(key);
    if (g) return g;
    if (this.pictureGroups.size > 12) this.pictureGroups.clear();
    const dfg = this.pictures.look(getDFGLUT()), compare = this.pictures.look(null, "shade").sampler;
    g = this.device.createBindGroup({ layout: this.pictureLayout, entries: [{ binding: 0, resource: { buffer: this.numbers.buffer, size: PICTURE.size } }, ...found.map((p, k) => ({ binding: k + 1, resource: p.view })), { binding: SUNS + 1, resource: compare }, { binding: SUNS + 2, resource: dfg.view }, { binding: SUNS + 3, resource: dfg.sampler }] });
    this.pictureGroups.set(key, g);
    return g;
  }
  /** Things that stand where they were made, as nearly all here do, share their numbers. */
  private readonly standing = { turn: 0, at: [-1, -1] };
  private place(o: Thing, view: THREE.Matrix4): number {
    const w = o.matrixWorld.elements, still = w[12] === 0 && w[13] === 0 && w[14] === 0 && w[0] === 1 && w[5] === 1 && w[10] === 1 && w[1] === 0 && w[2] === 0 && w[4] === 0 && w[6] === 0 && w[8] === 0 && w[9] === 0, s = this.standing, k = +o.receiveShadow;
    if (s.turn !== this.turn) Object.assign(s, { turn: this.turn, at: [-1, -1] });
    if (still && s.at[k] >= 0) return s.at[k];
    const at = this.take(THING.size), { f, u } = this.numbers;
    f.set(w, at / 4);
    m4.multiplyMatrices(view, o.matrixWorld).toArray(f, at / 4 + 16);
    put(f, u, at / 4 + 32, SPOT.normalMatrix, m3.getNormalMatrix(m4));
    u[(at + SPOT.receiveShadow.offset) / 4] = k;
    if (still) s.at[k] = at;
    return at;
  }

  private readonly ball = new THREE.Sphere();
  /** Which of its instances are in the picture, for things that say where each one is: the trees close by are all around the camera, and
   * most of them behind it. */
  private seenOf(o: Thing, instances: number, reach: THREE.Frustum): number[] | null {
    const where = o.userData.ball as ((i: number, out: THREE.Sphere) => void) | undefined;
    if (!where) return null;
    const runs: number[] = [];
    for (let i = 0; i < instances; i++) {
      where(i, this.ball);
      if (!reach.intersectsSphere(this.ball)) continue;
      const n = runs.length;
      if (n && runs[n - 2] + runs[n - 1] === i) runs[n - 1]++;
      else runs.push(i, 1);
    }
    return runs;
  }
  /** Everything the card needs to draw one thing, or null if there's nothing of it to draw, or nothing to draw it with yet. With `ahead`
   * only its shader is wanted. */
  private prepare(o: Thing, g: THREE.BufferGeometry, m: THREE.Material, onto: Onto, mood: Mood, view: THREE.Matrix4, reach: THREE.Frustum, now: boolean, ahead = false): Ready | null {
    const instances = o.isInstancedMesh ? o.count : (g as THREE.InstancedBufferGeometry).isInstancedBufferGeometry ? Math.min((g as THREE.InstancedBufferGeometry).instanceCount, instancesIn(g)) : 1, { drawRange: r, index: ix } = g;
    const first = Math.max(0, r.start), count = Math.min(first + r.count, ix ? ix.count : g.attributes.position?.count ?? 0) - first, some = instances > 0 && count > 0;
    if (!some && !ahead) return null;
    const runs = ahead ? null : this.seenOf(o, instances, reach);
    if (runs && !runs.length) return null;
    const { now: want, before } = this.dress(o, g, m, mood);
    let stores: Store[] = [], d = want;
    const get = (wait: boolean) => {
      stores = d.code.program.attributes.map(({ name }) => this.store((name === "instanceMatrix" ? o.instanceMatrix : name === "instanceColor" ? o.instanceColor : g.attributes[name]) as Attribute));
      return this.pipeline(d.code, m, o, g, stores, onto, wait);
    };
    let pipeline = get(now);
    if (!pipeline && before && !ahead && this.fits(before)) {
      d = before;
      pipeline = get(false);
    }
    if (!pipeline && !ahead) this.late = true;
    if (!pipeline || !some || ahead) return null;
    this.lay(d, m);
    return { pipeline, dressed: d, own: d.group, stores, index: ix && this.index(ix), thing: this.place(o, view), first, count, instances, runs, points: !!o.isPoints };
  }
  private draw(pass: GPURenderPassEncoder, list: Ready[], at: number, whole: GPUBindGroup) {
    const { things } = this.numbers, bound: GPUBuffer[] = [], { render: told } = this.info;
    pass.setBindGroup(0, whole, [at]);
    let pipeline: GPURenderPipeline | null = null, own: GPUBindGroup | null = null, numbers = -1, thing = -1, index: GPUBuffer | null = null;
    for (const r of list) {
      if (r.pipeline !== pipeline) pass.setPipeline((pipeline = r.pipeline));
      const { size } = r.dressed.code.program.own;
      if (r.own !== own || r.dressed.at !== numbers) pass.setBindGroup(1, (own = r.own!), size ? [(numbers = r.dressed.at)] : []);
      if (r.thing !== thing) pass.setBindGroup(2, things, [(thing = r.thing)]);
      for (let k = 0; k < r.stores.length; k++) if (r.stores[k].buffer !== bound[k]) pass.setVertexBuffer(k, (bound[k] = r.stores[k].buffer));
      if (r.points) pass.draw(6, r.count, 0, r.first);
      else if (r.index) {
        if (r.index.buffer !== index) pass.setIndexBuffer((index = r.index.buffer), r.index.format);
        if (r.runs) for (let k = 0; k < r.runs.length; k += 2) pass.drawIndexed(r.count, r.runs[k + 1], r.first, 0, r.runs[k]);
        else pass.drawIndexed(r.count, r.instances, r.first);
      } else if (r.runs) for (let k = 0; k < r.runs.length; k += 2) pass.draw(r.count, r.runs[k + 1], r.first, r.runs[k]);
      else pass.draw(r.count, r.instances, r.first);
      const many = r.runs ? r.runs.reduce((a, n, k) => a + (k % 2 ? n : 0), 0) : r.instances;
      told.calls += r.runs ? r.runs.length / 2 : 1;
      told.triangles += r.points ? 2 * r.count : Math.floor(r.count / 3) * many;
    }
  }

  /** The canyon has been drawn, and what it was drawn into. */
  private started: Onto | null = null;
  /** Something was left out of the last scene, because its shader is still being made. */
  private late = false;
  render(scene: THREE.Object3D, camera: THREE.Camera) {
    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    if (!camera.parent && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
    this.seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.seen);
    const solid: Item[] = (this.solid = []), clear: Item[] = (this.clear_ = []), lit: Lit = (this.lit = { suns: [], skies: [], ambient: new THREE.Color(0), shadows: [] });
    this.spent = 0;
    this.gather(scene, camera, 0);
    solid.sort(this.nearFirst ?? ((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.material.id - b.material.id || a.z - b.z || a.id - b.id));
    clear.sort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || b.z - a.z || a.id - b.id);
    this.info.render.frame++;
    this.info.render.calls = this.info.render.triangles = 0;
    this.shade(scene, camera, lit);

    const { target } = this, items = [...solid, ...clear], wipe = this.wipe ?? (this.autoClear && !target?.scissorTest ? this.backdrop : null), onto = this.onto(items.length === 1 && !items[0].material.depthTest), view = camera.matrixWorldInverse;
    // The canyon goes on moving while a shader is made. Anything drawn once, like the pictures of far trees, waits for it.
    const now = !lit.suns.length || !this.started, mood = this.mood(onto, lit, !!(scene as THREE.Scene).fog);
    if (lit.suns.length) this.started = onto;
    this.spacious(items.length);
    this.turn++;
    const ready: Ready[] = [];
    for (const { object: o, geometry: g, material: m } of items) {
      o.onBeforeRender(this as unknown as THREE.WebGLRenderer, scene as THREE.Scene, camera, g, m, null as never);
      const add = () => {
        const r = this.prepare(o, g, m, onto, mood, view, this.frustum, now);
        if (r) ready.push(r);
      };
      if (m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) { // its far side first
        m.side = THREE.BackSide;
        add();
        m.side = THREE.FrontSide;
        add();
        m.side = THREE.DoubleSide;
      } else add();
    }
    const at = this.describe(camera, onto, lit, ((scene as THREE.Scene).fog as THREE.FogExp2 | null) ?? null), whole = this.whole(lit, false), pass = this.begin(onto, wipe);
    this.view(pass, onto);
    this.draw(pass, ready, at, whole);
    if (!target) this.flush();
  }
  private view(pass: GPURenderPassEncoder, onto: Onto) {
    const { target } = this;
    if (!target) return;
    const v = target.viewport, s = target.scissor, w = Math.min(v.z, onto.width - v.x), h = Math.min(v.w, onto.height - v.y);
    pass.setViewport(v.x, v.y, w, h, 0, 1);
    if (target.scissorTest) pass.setScissorRect(s.x, s.y, Math.min(s.z, onto.width - s.x), Math.min(s.w, onto.height - s.y));
    else pass.setScissorRect(0, 0, onto.width, onto.height);
  }

  // ------------------------------------------------------------------------------------------------ shadows, as in WebGLShadowMap.js
  private readonly depth = new THREE.MeshDepthMaterial();
  private readonly depths = new WeakMap<THREE.Material, THREE.MeshDepthMaterial>();
  private depthOf(o: Thing, m: THREE.MeshStandardMaterial): THREE.MeshDepthMaterial {
    let d = o.customDepthMaterial as THREE.MeshDepthMaterial | undefined;
    if (!d) {
      d = this.depth;
      if ((m.map && m.alphaTest > 0) || m.alphaToCoverage) {
        d = this.depths.get(m);
        if (!d) this.depths.set(m, (d = this.depth.clone()));
      }
    }
    d.visible = m.visible;
    d.side = m.shadowSide ?? (m.side === THREE.FrontSide ? THREE.BackSide : m.side === THREE.BackSide ? THREE.FrontSide : THREE.DoubleSide);
    d.alphaTest = m.alphaToCoverage ? 0.5 : m.alphaTest;
    d.map = m.map;
    return d;
  }
  private shade(scene: THREE.Object3D, camera: THREE.Camera, lit: Lit) {
    if (!this.shadowMap.enabled) return;
    const was = this.target, dark: Lit = { suns: [], skies: [], ambient: new THREE.Color(0), shadows: [] };
    for (const light of lit.shadows) {
      const s = light.shadow;
      if (!s.autoUpdate && !s.needsUpdate) continue;
      if (!s.map) {
        s.map = new THREE.WebGLRenderTarget(s.mapSize.x, s.mapSize.y);
        const t = (s.map.depthTexture = new THREE.DepthTexture(s.mapSize.x, s.mapSize.y));
        t.compareFunction = THREE.LessEqualCompare;
        t.minFilter = t.magFilter = THREE.LinearFilter;
        s.camera.updateProjectionMatrix();
      }
      s.map.setSize(s.mapSize.x, s.mapSize.y);
      s.updateMatrices(light);
      const cam = s.camera as THREE.Camera, reach = s.getFrustum(), casters: Thing[] = [], list: Ready[] = [], { wipe } = this, me = this as unknown as THREE.WebGLRenderer;
      const visit = (x: THREE.Object3D) => {
        const o = x as Thing;
        if (!o.visible) return;
        if (o.castShadow && (o.isMesh || o.isLine || o.isPoints) && o.layers.test(camera.layers) && (!o.frustumCulled || o.intersectsFrustum(reach)) && (o.material as THREE.Material).visible) casters.push(o);
        for (const c of o.children) visit(c);
      };
      visit(scene);
      this.target = s.map as THREE.WebGLRenderTarget;
      this.wipe = null;
      this.spacious(casters.length);
      this.turn++;
      this.late = false;
      const onto = this.onto(), mood = this.mood(onto, dark, false);
      for (const o of casters) {
        const g = o.geometry, d = this.depthOf(o, o.material as THREE.MeshStandardMaterial);
        o.onBeforeShadow(me, o as never, camera, cam, g, d, null as never);
        const r = this.prepare(o, g, d, onto, mood, cam.matrixWorldInverse, reach, !this.started);
        if (r) list.push(r);
        o.onAfterShadow(me, o as never, camera, cam, g, d, null as never);
      }
      const at = this.describe(cam, onto, dark, null), pass = this.begin(onto, this.backdrop);
      this.view(pass, onto);
      this.draw(pass, list, at, this.whole(dark, true));
      this.end();
      this.target = was;
      this.wipe = wipe;
      s.needsUpdate = this.late; // then once more
    }
  }

  // ------------------------------------------------------------------------------------------------ ahead of time, and back again
  /** Have the shaders for something made, for how things are lit in `around`. */
  async compileAsync(what: THREE.Object3D, _camera: THREE.Camera, around: THREE.Object3D | null = null): Promise<THREE.Object3D> {
    this.lit = { suns: [], skies: [], ambient: new THREE.Color(0), shadows: [] };
    (around ?? what).traverseVisible((o) => { if ((o as THREE.Light).isLight) this.light(o as THREE.Light); });
    // Asked for the screen, it's for wherever the canyon was last drawn: with the film look on, that's a picture first.
    const flat = !this.lit.suns.length, onto = this.target ? this.onto() : flat ? this.onto(true) : this.started ?? this.onto(), mood = this.mood(onto, this.lit, !!((around ?? what) as THREE.Scene).fog);
    const shade = this.known({ format: null, samples: 1, depth: DEPTH, screen: false, width: 1, height: 1, canvas: null }), dark = this.mood(shade, { suns: [], skies: [], ambient: hue, shadows: [] }, false);
    this.turn++;
    what.traverse((x) => {
      const o = x as Thing;
      if ((o.isMesh || o.isLine || o.isPoints || o.isSprite) && o.geometry.attributes.position) {
        const m = o.material as THREE.MeshStandardMaterial;
        if ((m as unknown as THREE.MeshDepthMaterial).isMeshDepthMaterial) this.prepare(o, o.geometry, m, shade, dark, m4, this.frustum, false, true);
        else {
          this.prepare(o, o.geometry, m, onto, mood, m4, this.frustum, false, true);
          if (o.castShadow) this.prepare(o, o.geometry, this.depthOf(o, m), shade, dark, m4, this.frustum, false, true);
        }
      }
    });
    await this.made();
    return what;
  }
  /** Every shader that's being made is done. */
  async made(): Promise<void> {
    await Promise.all([...this.codes.values()].flatMap((c) => [...c.pipelines.values()].map((p) => p.coming)));
  }
  async readRenderTargetPixelsAsync(target: THREE.WebGLRenderTarget, x: number, y: number, w: number, h: number, out: Float32Array | Uint8Array): Promise<typeof out> {
    const c = this.pictures.canvas(target), row = w * 4 * out.BYTES_PER_ELEMENT, wide = Math.ceil(row / 256) * 256, buffer = this.device.createBuffer({ size: wide * h, usage: BUFFER.read | BUFFER.copyTo });
    this.pen().copyTextureToBuffer({ texture: c.colour!, origin: [x, y] }, { buffer, bytesPerRow: wide }, [w, h]);
    this.flush();
    await buffer.mapAsync(1);
    const all = buffer.getMappedRange();
    for (let r = 0; r < h; r++) out.set(new (out.constructor as Float32ArrayConstructor)(all, r * wide, w * 4), r * w * 4);
    buffer.destroy();
    return out;
  }
}

const m4v = new THREE.Vector3();
/** What a shader's own numbers and pictures are to the card. */
function bindings(program: Program, kinds: Map<string, Picture>): GPUBindGroupLayoutEntry[] {
  const entries: GPUBindGroupLayoutEntry[] = [];
  if (program.own.size) entries.push({ binding: 0, visibility: VERTEX | FRAGMENT, buffer: { hasDynamicOffset: true, minBindingSize: program.own.size } });
  for (const { name, kind, binding } of program.textures) {
    const exact = kinds.get(name)?.exact, deep = kind === "depth" || kind === "depths";
    entries.push({ binding, visibility: VERTEX | FRAGMENT, texture: { sampleType: deep || kind === "shade" ? "depth" : exact ? "unfilterable-float" : "float", viewDimension: kind === "stack" ? "2d-array" : "2d", multisampled: kind === "depths" } });
    if (!deep) entries.push({ binding: binding + 1, visibility: VERTEX | FRAGMENT, sampler: { type: kind === "shade" ? "comparison" : exact ? "non-filtering" : "filtering" } });
  }
  return entries;
}
const PLACE = Object.fromEntries(PICTURE.fields.map((f) => [f.name, f])), SPOT = Object.fromEntries(THING.fields.map((f) => [f.name, f]));
/** How the numbers of an attribute come into a shader. */
function wayOf(a: Attribute): "f" | "i" | "u" {
  const kind = a.array.constructor.name;
  return a.normalized || kind.startsWith("Float") ? "f" : kind.startsWith("Uint") ? "u" : "i";
}
/** How many there are numbers for. */
function instancesIn(g: THREE.BufferGeometry): number {
  let n = Infinity;
  for (const k in g.attributes) {
    const a = g.attributes[k] as Attribute;
    if (a.isInstancedBufferAttribute) n = Math.min(n, a.count * (a as unknown as THREE.InstancedBufferAttribute).meshPerAttribute);
  }
  return n;
}
/** Write one uniform the way WGSL lays it out. */
function put(f: Float32Array, u: Uint32Array, at: number, { type, count }: Field, v: unknown) {
  if (count) {
    const step = type.startsWith("mat") ? (type === "mat3" ? 12 : type === "mat2" ? 4 : 16) : 4, flat = v as ArrayLike<number>;
    if (typeof flat[0] === "number") { // numbers in a row
      const n = type.startsWith("mat") ? 16 : type.startsWith("vec") ? +type[3] : 1;
      for (let k = 0; k < count; k++) for (let j = 0; j < n; j++) f[at + k * step + j] = flat[k * n + j];
    } else for (let k = 0; k < count && k < flat.length; k++) put(f, u, at + k * step, { type, count: 0, name: "", offset: 0 }, flat[k]);
    return;
  }
  if (type === "bool" || type === "uint") u[at] = +(v as number);
  else if (type === "int") new Int32Array(u.buffer)[at] = +(v as number);
  else if (type === "float") f[at] = v as number;
  else if (type === "mat3") {
    const e = (v as THREE.Matrix3).elements;
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) f[at + 4 * c + r] = e[3 * c + r];
  } else if (type.startsWith("mat")) f.set((v as THREE.Matrix4).elements, at);
  else {
    const x = v as THREE.Vector4 & THREE.Color, n = +type[type.length - 1];
    if (x.isColor) {
      f[at] = x.r;
      f[at + 1] = x.g;
      f[at + 2] = x.b;
    } else if (typeof (v as number[])[0] === "number") for (let k = 0; k < n; k++) f[at + k] = (v as number[])[k];
    else {
      f[at] = x.x;
      f[at + 1] = x.y;
      if (n > 2) f[at + 2] = x.z;
      if (n > 3) f[at + 3] = x.w;
    }
  }
}
