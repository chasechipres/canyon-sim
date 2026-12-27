// Turns the app's shaders, which are written for WebGL in GLSL, into WGSL for WebGPU, in the page as they're needed. Both versions of the
// site draw with the same shader code this way: a change to a tree or to the snow lands in both. It knows the GLSL that three.js and this app
// use, and says so when it meets something else. Types are followed all through, as WGSL is stricter about them.
import { BINDS, isName, preprocess, sum, type Token } from "./preprocess.ts";

/** What stands behind a sampler: a picture, a stack of them, distances to compare with, or distances to read, with one or several per pixel. */
export type Kind = "flat" | "stack" | "shade" | "depth" | "depths";
export interface Field { name: string; type: string; count: number; offset: number }
export interface Program {
  vertex: string;
  fragment: string;
  attributes: { name: string; type: string; location: number }[];
  /** The material's own numbers, laid out as the shader reads them. */
  own: { fields: Field[]; size: number };
  /** The material's own pictures. Each takes two bindings, itself and its sampler. */
  textures: { name: string; kind: Kind; binding: number }[];
}
export interface Options {
  /** What's behind each of the material's samplers, if it isn't what the shader's own words say. */
  kind: (name: string) => Kind | undefined;
  /** How an attribute's numbers come in: as whole numbers they have to be turned into fractions first. Null if the shape doesn't have it. */
  attribute: (name: string) => "f" | "i" | "u" | null;
  /** Points become squares, as WebGPU's are a pixel wide. */
  points: boolean;
}

/** Numbers that are the same for a whole picture, or for one thing in it, are laid out alike for every shader. */
const LIGHT_STRUCTS: Record<string, [string, string][]> = {
  DirectionalLight: [["direction", "vec3"], ["color", "vec3"]],
  HemisphereLight: [["direction", "vec3"], ["skyColor", "vec3"], ["groundColor", "vec3"]],
  DirectionalLightShadow: [["shadowIntensity", "float"], ["shadowBias", "float"], ["shadowNormalBias", "float"], ["shadowRadius", "float"], ["shadowMapSize", "vec2"]],
};
const isMat = (t: string) => /^mat[234]$/.test(t), isVec = (t: string) => /^[biu]?vec[234]$/.test(t), isArray = (t: string) => t.endsWith("]");
const size = (t: string) => (isVec(t) ? +t[t.length - 1] : 1), scalar = (t: string) => (t[0] === "v" ? "float" : { i: "int", u: "uint", b: "bool" }[t[0]]!), vec = (of: string, n: number) => (n === 1 ? of : `${{ float: "", int: "i", uint: "u", bool: "b" }[of]}vec${n}`);
const inside = (t: string) => t.slice(0, t.lastIndexOf("[")), many = (t: string) => +t.slice(t.lastIndexOf("[") + 1, -1);
const SHORT: Record<string, string> = { float: "f32", int: "i32", uint: "u32", bool: "bool", void: "", mat2: "mat2x2f", mat3: "mat3x3f", mat4: "mat4x4f" };
const wgsl = (t: string): string => (isArray(t) ? `array<${wgsl(inside(t))}, ${many(t)}>` : SHORT[t] ?? (isVec(t) ? (t[0] === "b" ? `vec${size(t)}<bool>` : `vec${size(t)}${t[0] === "v" ? "f" : t[0]}`) : t));
/** How big a type is among uniforms and what its place has to divide by, in bytes. */
function room(t: string): [number, number] {
  if (isMat(t)) return t === "mat2" ? [16, 8] : t === "mat3" ? [48, 16] : [64, 16];
  if (isVec(t)) return [4 * size(t), size(t) === 2 ? 8 : 16];
  const s = LIGHT_STRUCTS[t];
  if (!s) return [4, 4];
  const l = layout(s.map(([n, x]) => [n, x, 0]));
  return [l.size, 16];
}
function layout(list: [string, string, number][]): { fields: Field[]; size: number } {
  let at = 0;
  const fields = list.map(([name, type, count]) => {
    let [big, step] = room(type);
    if (count) [big, step] = [Math.ceil(big / 16) * 16 * count, 16];
    const offset = Math.ceil(at / step) * step;
    at = offset + big;
    return { name, type, count, offset };
  });
  return { fields, size: Math.ceil(at / 16) * 16 };
}
/** Most suns there can be: the film look's three. */
export const SUNS = 3;
export const PICTURE = layout([["projectionMatrix", "mat4", 0], ["viewMatrix", "mat4", 0], ["cameraPosition", "vec3", 0], ["toneMappingExposure", "float", 0], ["ambientLightColor", "vec3", 0], ["fogDensity", "float", 0], ["fogColor", "vec3", 0], ["isOrthographic", "bool", 0],
  ["viewport", "vec4", 0], ["lightProbe", "vec3", 9], ["directionalLights", "DirectionalLight", SUNS], ["hemisphereLights", "HemisphereLight", 1], ["directionalLightShadows", "DirectionalLightShadow", SUNS], ["directionalShadowMatrix", "mat4", SUNS]]);
export const THING = layout([["modelMatrix", "mat4", 0], ["modelViewMatrix", "mat4", 0], ["normalMatrix", "mat3", 0], ["receiveShadow", "bool", 0]]);

/** Rows of small things take 16 bytes each among uniforms, so they're kept four abreast. */
const padded = (type: string) => !isMat(type) && !LIGHT_STRUCTS[type] && size(type) < 3;
const fieldType = ({ type, count }: Field) => (count ? `array<${padded(type) ? "vec4f" : wgsl(type)}, ${count}>` : type === "bool" ? "u32" : wgsl(type));
const struct = (name: string, l: { fields: Field[] }) => `struct ${name} {\n${l.fields.map((f) => `  ${f.name}: ${fieldType(f)},`).join("\n")}\n}\n`;

const RESERVED = new Set("NULL Self abstract active alignas alignof as asm async attribute auto await become cast catch class common compile concept const_cast consteval constexpr constinit crate debugger decltype delete demote do enum explicit export extends extern external fallthrough filter final finally friend from fxgroup get goto groupshared handle highp impl implements import inline instanceof interface lowp macro match mediump meta mod module move mut mutable namespace new nil noexcept noinline noncoherent noperspective null nullptr of operator package packoffset partial pass patch pixelfragment precise precision premerge priv protected pub public readonly ref regardless register require resource restrict self set shared sizeof smooth snorm static std subroutine super target template this throw trait try type typedef typeid typename typeof union unless unorm unsafe unsized use using varying virtual volatile where with writeonly yield alias break case continue continuing default diagnostic discard else fn for if let loop override requires return switch var while sampler array ptr".split(" "));
const safe = (n: string) => (RESERVED.has(n) ? `${n}_` : n);

/** Functions that work on each number of a vector by itself. */
const EACH: Record<string, string> = { sin: "sin", cos: "cos", tan: "tan", asin: "asin", acos: "acos", atan: "atan", sinh: "sinh", cosh: "cosh", tanh: "tanh", exp: "exp", log: "log", exp2: "exp2", log2: "log2", sqrt: "sqrt", inversesqrt: "inverseSqrt", abs: "abs", sign: "sign", floor: "floor", ceil: "ceil", fract: "fract", round: "round", trunc: "trunc", normalize: "normalize", dFdx: "dpdx", dFdy: "g_down", fwidth: "fwidth", radians: "radians", degrees: "degrees", min: "min", max: "max", clamp: "clamp", mix: "mix", step: "step", smoothstep: "g_smooth", pow: "pow", mod: "g_mod", reflect: "reflect", refract: "refract", faceforward: "faceForward" };
const COMPARE: Record<string, string> = { lessThan: "<", greaterThan: ">", lessThanEqual: "<=", greaterThanEqual: ">=", equal: "==", notEqual: "!=" };
const forms = (make: (t: string, n: string) => string) => ["f32", "vec2f", "vec3f", "vec4f"].map((t, k) => make(t, k ? `v${k + 1}` : "s")).join("\n");
/** What GLSL has and WGSL hasn't. Only what's asked for is put in. A smooth step may run from high to low, which WGSL leaves open. */
const HELP: Record<string, string> = {
  g_smooth: forms((t, n) => `fn g_smooth_${n}(a: ${t}, b: ${t}, x: ${t}) -> ${t} { let t = clamp((x - a) / (b - a), ${t}(0.0), ${t}(1.0)); return t * t * (3.0 - 2.0 * t); }`),
  g_mod: forms((t, n) => `fn g_mod_${n}(a: ${t}, b: ${t}) -> ${t} { return a - b * floor(a / b); }`),
  g_down: forms((t, n) => `fn g_down_${n}(x: ${t}) -> ${t} { return dpdy(x) * -flipY; }`),
  g_mat3: "fn g_mat3(m: mat4x4f) -> mat3x3f { return mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz); }",
  g_mat2: "fn g_mat2(m: mat3x3f) -> mat2x2f { return mat2x2f(m[0].xy, m[1].xy); }",
  g_mat4: "fn g_mat4(m: mat3x3f) -> mat4x4f { return mat4x4f(vec4f(m[0], 0.0), vec4f(m[1], 0.0), vec4f(m[2], 0.0), vec4f(0.0, 0.0, 0.0, 1.0)); }",
  g_depth: "fn g_depth(t: texture_depth_2d, at: vec2f) -> vec4f { let n = vec2f(textureDimensions(t)); return vec4f(textureLoad(t, vec2i(clamp(floor(at * n), vec2f(0.0), n - 1.0)), 0), 0.0, 0.0, 1.0); }",
  g_depths: "fn g_depths(t: texture_depth_multisampled_2d, at: vec2f) -> vec4f { let n = vec2f(textureDimensions(t)); return vec4f(textureLoad(t, vec2i(clamp(floor(at * n), vec2f(0.0), n - 1.0)), 0), 0.0, 0.0, 1.0); }",
  g_inverse3: "fn g_inverse3(m: mat3x3f) -> mat3x3f { let a = cross(m[1], m[2]); let b = cross(m[2], m[0]); let c = cross(m[0], m[1]); return transpose(mat3x3f(a, b, c)) * (1.0 / dot(m[2], c)); }",
};
const TEXTURE: Record<Kind, string> = { flat: "texture_2d<f32>", stack: "texture_2d_array<f32>", shade: "texture_depth_2d", depth: "texture_depth_2d", depths: "texture_depth_multisampled_2d" };
const DECLARED: Record<string, Kind> = { sampler2D: "flat", sampler2DArray: "stack", sampler2DShadow: "shade" };
export const isSampler = (t: string) => t in DECLARED;

interface Sym { c: string; t: string; /** For samplers. */ s?: string; kind?: Kind; /** What has to be put in for it. */ needs?: string; ref?: boolean }
interface Got { c: string; t: string; sym?: Sym; /** A choice of some numbers of a vector, which can only be written one by one. */ some?: { base: string; type: string; which: string } }
interface Func { name: string; wname: string; params: { t: string; way: string; name: string; sym: Sym }[]; t: string; code: string; needs: Set<string>; /** Where its body starts. */ body: number }
const SWIZZLE: Record<string, string> = { r: "x", g: "y", b: "z", a: "w", s: "x", t: "y", p: "z", q: "w" };

class Stage {
  private readonly tokens: Token[];
  private at = 0;
  private readonly structs = new Map<string, Map<string, string>>();
  private readonly structCode = new Map<string, string>();
  private readonly globals = new Map<string, Sym>();
  private readonly globalCode = new Map<string, { code: string; needs: Set<string> }>();
  private readonly funcs = new Map<string, Func[]>();
  private readonly numbers = new Map<string, number>();
  readonly uniforms = new Map<string, { t: string; count: number }>();
  readonly samplers = new Map<string, Kind>();
  readonly attributes = new Map<string, string>();
  readonly varyings = new Map<string, { t: string; flat: boolean }>();
  /** Where the picture's colour goes. */
  colour = "gl_FragColor";
  private scopes: Map<string, Sym>[] = [];
  private pre: string[] = [];
  private post: string[] = [];
  private needs = new Set<string>();
  /** How many costly things have been met so far: a choice between them has to be an if, or both would be done. */
  private costly = 0;
  private fresh = 0;
  private touched = new Set<Sym>();

  // Not in the constructor's arguments: the tests run this file as it is, and Node can't take that shorthand.
  readonly fragment: boolean;
  private readonly o: Options;
  constructor(source: string, fragment: boolean, o: Options) {
    this.fragment = fragment;
    this.o = o;
    this.tokens = preprocess(source);
    for (const [name, list] of Object.entries(LIGHT_STRUCTS)) this.structs.set(name, new Map(list));
    const own: [string, string][] = fragment ? [["gl_FragCoord", "vec4"], ["gl_FrontFacing", "bool"], ["gl_FragColor", "vec4"], ["gl_FragDepth", "float"], ["gl_PointCoord", "vec2"]] : [["gl_Position", "vec4"], ["gl_PointSize", "float"], ["gl_VertexID", "int"], ["gl_InstanceID", "int"]];
    for (const [name, t] of own) this.keep(name, t);
    while (this.at < this.tokens.length) this.top();
  }

  // ------------------------------------------------------------------------------------------------ reading
  private get t(): Token {
    return this.tokens[this.at];
  }
  private next(): Token {
    return this.tokens[this.at++];
  }
  private eat(t: Token): boolean {
    if (this.tokens[this.at] !== t) return false;
    this.at++;
    return true;
  }
  private want(t: Token) {
    if (!this.eat(t)) this.fail(`expected ${t}`);
  }
  private fail(why: string): never {
    throw new Error(`GLSL to WGSL: ${why} at: ${this.tokens.slice(Math.max(0, this.at - 14), this.at).join(" ")} >>> ${this.tokens.slice(this.at, this.at + 10).join(" ")}`);
  }
  private isType(t: Token): boolean {
    return t in SHORT || isVec(t) || isSampler(t) || this.structs.has(t);
  }
  /** The numbers in [ ] after a type or a name. */
  private brackets(type: string, had: string | null = null): string {
    while (this.eat("[")) {
      const inner: Token[] = [];
      while (this.t !== "]") inner.push(this.next());
      this.at++;
      type += inner.length ? `[${sum(inner.map((x) => String(this.numbers.get(x) ?? x)))}]` : had ? had.slice(had.lastIndexOf("[")) : "[?]";
    }
    return type;
  }

  // ------------------------------------------------------------------------------------------------ outside functions
  private keep(name: string, t: string, code?: string) {
    this.globals.set(name, { c: safe(name), t, needs: `g:${name}` });
    this.globalCode.set(`g:${name}`, { code: code ?? `var<private> ${safe(name)}: ${wgsl(t)};`, needs: this.needs });
    this.needs = new Set();
  }
  private top() {
    if (this.eat(";")) return;
    if (this.eat("precision")) {
      while (this.next() !== ";");
      return;
    }
    if (this.eat("layout")) while (this.next() !== ")");
    if (this.eat("struct")) return this.structure();
    const marks = new Set<string>();
    while (/^(const|uniform|in|out|flat|smooth|centroid|highp|mediump|lowp|invariant|varying|attribute)$/.test(this.t)) marks.add(this.next());
    let type = this.next();
    if (!this.isType(type)) this.fail(`unknown type ${type}`);
    type = this.brackets(type);
    if (this.tokens[this.at + 1] === "(" && !marks.has("uniform")) return this.func(type);
    do {
      const name = this.next(), t = this.brackets(type);
      if (marks.has("uniform")) this.uniform(name, t);
      else if (marks.has("attribute") || (marks.has("in") && !this.fragment)) {
        this.keep(name, t);
        this.attributes.set(name, t);
      } else if (this.fragment && marks.has("out") && !marks.has("varying")) {
        this.keep(name, t);
        this.colour = name;
      } else if (marks.has("varying") || marks.has("in") || marks.has("out")) {
        this.keep(name, t);
        this.varyings.set(name, { t, flat: marks.has("flat") });
      } else if (this.eat("=")) {
        this.pre = [];
        const from = this.at, v = this.assignment();
        if (this.pre.length) this.fail("too much to work out for a constant");
        if (marks.has("const") && t === "int") this.numbers.set(name, sum(this.tokens.slice(from, this.at)));
        const whole = t.endsWith("[?]") ? v.t : t;
        this.keep(name, whole, `${marks.has("const") ? "const" : "var<private>"} ${safe(name)}: ${wgsl(whole)} = ${v.c};`);
      } else this.keep(name, t);
    } while (this.eat(","));
    this.want(";");
  }
  private uniform(name: string, t: string) {
    const count = isArray(t) ? many(t) : 0, type = count ? inside(t) : t;
    if (isSampler(type)) {
      if (name === "directionalShadowMap") return void this.globals.set(name, { c: "shadow_", s: "shadow_u_s", t, kind: "shade", needs: "p:" });
      if (name === "dfgLUT") return void this.globals.set(name, { c: "dfg_u", s: "dfg_u_s", t, kind: "flat", needs: "p:" });
      if (count) this.fail("rows of samplers aren't known");
      const kind = this.o.kind(name) ?? DECLARED[type];
      this.samplers.set(name, kind);
      this.globals.set(name, { c: safe(name), s: `${name}_s`, t, kind, needs: `t:${name}` });
      return;
    }
    const [of, needs] = PICTURE.fields.some((f) => f.name === name) ? ["picture_u", "p:"] : THING.fields.some((f) => f.name === name) ? ["thing_u", "o:"] : ["own_u", `u:${name}`];
    if (of === "own_u") this.uniforms.set(name, { t: type, count });
    this.globals.set(name, { c: t === "bool" ? `(${of}.${name} != 0u)` : `${of}.${name}`, t, needs });
  }
  private structure() {
    const name = this.next(), fields = new Map<string, string>();
    this.want("{");
    while (!this.eat("}")) {
      while (/^(highp|mediump|lowp)$/.test(this.t)) this.at++;
      const type = this.next();
      do fields.set(this.next(), this.brackets(type));
      while (this.eat(","));
      this.want(";");
    }
    this.want(";");
    if (!(name in LIGHT_STRUCTS)) {
      this.structs.set(name, fields);
      this.structCode.set(name, `struct ${name} {\n${[...fields].map(([n, t]) => `  ${safe(n)}: ${wgsl(t)},`).join("\n")}\n}\n`);
    } else if ([...fields].join() !== LIGHT_STRUCTS[name].join()) throw new Error("three.js describes its lights differently now: glsl.ts needs another look");
  }
  private func(t: string) {
    const name = this.next(), params: { t: string; way: string; name: string; sym: Sym }[] = [];
    this.want("(");
    if (!this.eat(")")) {
      do {
        let way = "in";
        while (/^(const|in|out|inout|highp|mediump|lowp)$/.test(this.t)) {
          const w = this.next();
          if (w === "out" || w === "inout") way = w;
        }
        let type = this.brackets(this.next());
        if (type === "void") break;
        const n = isName(this.t) ? this.next() : `none${params.length}`;
        type = this.brackets(type);
        const c = safe(n);
        params.push({ t: type, way, name: n, sym: isSampler(type) ? { c, s: `${c}_s`, t: type, kind: DECLARED[type] } : way === "in" ? { c, t: type } : { c: `(*${c})`, t: type, ref: true } });
      } while (this.eat(","));
      this.want(")");
    }
    const all = this.funcs.get(name) ?? this.funcs.set(name, []).get(name)!, same = (f: Func) => f.params.length === params.length && f.params.every((p, k) => p.t === params[k].t);
    let f = all.find(same);
    if (!f) all.push((f = { name, wname: all.length ? `${safe(name)}_${params.map((p) => p.t.replace(/\W/g, "")).join("_")}` : safe(name), params, t, code: "", needs: new Set(), body: 0 }));
    if (this.eat(";")) return; // only announced
    f.params = params;
    f.body = this.at;
    this.want("{");
    for (let deep = 1; deep; this.at++) if (this.t === "{") deep++;
    else if (this.t === "}") deep--;
  }
  /** Most of what three.js puts in a shader is never called, so a function is only turned into WGSL once something needs it. */
  private write(f: Func) {
    const { params, t } = f;
    this.at = f.body;
    this.needs = f.needs;
    this.touched = new Set();
    this.scopes = [new Map(params.map((p) => [p.name, p.sym]))];
    const body = this.block(), takes = params.map(({ t, way, sym, name: n }) => {
      const c = safe(n);
      if (isSampler(t)) return `${c}: ${TEXTURE[DECLARED[t]]}, ${c}_s: ${t === "sampler2DShadow" ? "sampler_comparison" : "sampler"}`;
      return way === "in" ? `${c}${this.touched.has(sym) ? "_in" : ""}: ${wgsl(t)}` : `${c}: ptr<function, ${wgsl(t)}>`;
    });
    const copies = params.filter((p) => this.touched.has(p.sym) && p.way === "in").map((p) => `var ${p.sym.c} = ${p.sym.c}_in;\n`).join("");
    const end = t === "void" || /return[^;]*;\n$/.test(body) ? "" : `return ${wgsl(t)}();\n`;
    f.code = `fn ${f.wname}(${takes.join(", ")})${t === "void" ? "" : ` -> ${wgsl(t)}`} {\n${copies}${body}${end}}\n`;
  }

  // ------------------------------------------------------------------------------------------------ inside functions
  private block(): string {
    this.want("{");
    let s = "";
    while (!this.eat("}")) s += this.statement();
    return s;
  }
  private scoped(f: () => string): string {
    this.scopes.push(new Map());
    const s = f();
    this.scopes.pop();
    return s;
  }
  /** Do something, and give back what has to be done before and after it, too. */
  private apart<T>(f: () => T): { got: T; pre: string; post: string } {
    const { pre, post } = this;
    this.pre = [];
    this.post = [];
    const got = f(), out = { got, pre: this.pre.join(""), post: this.post.join("") };
    Object.assign(this, { pre, post });
    return out;
  }
  private statement(): string {
    const t = this.t;
    if (t === "{") return `{\n${this.scoped(() => this.block())}}\n`;
    this.at++;
    if (t === ";") return "";
    if (t === "if") {
      this.want("(");
      const { got: c, pre } = this.apart(() => this.expression());
      this.want(")");
      const yes = this.scoped(() => this.statement()), no = this.eat("else") ? this.scoped(() => this.statement()) : "";
      return `${pre}if (${c.c}) {\n${yes}}${no ? ` else {\n${no}}` : ""}\n`;
    }
    if (t === "for") return this.scoped(() => {
      this.want("(");
      const first = this.statement(), { got: c, pre } = this.apart(() => (this.t === ";" ? { c: "true", t: "bool" } : this.expression()));
      this.want(";");
      const steps: string[] = [];
      if (this.t !== ")") do {
        const s = this.apart(() => this.effect());
        steps.push(s.pre, s.got, s.post);
      } while (this.eat(","));
      this.want(")");
      const body = this.scoped(() => this.statement()), step = steps.filter(Boolean);
      if (!pre && step.length === 1 && !step[0].startsWith("{")) return `{\n${first}for (; ${c.c}; ${step[0].trim().replace(/;$/, "")}) {\n${body}}\n}\n`;
      return `{\n${first}loop {\n${pre}if (!(${c.c})) { break; }\n${body}continuing {\n${step.join("")}}\n}\n}\n`;
    });
    if (t === "while") return this.scoped(() => {
      this.want("(");
      const { got: c, pre } = this.apart(() => this.expression());
      this.want(")");
      return `loop {\n${pre}if (!(${c.c})) { break; }\n${this.statement()}}\n`;
    });
    if (t === "return") {
      if (this.eat(";")) return "return;\n";
      const { got, pre, post } = this.apart(() => this.expression());
      this.want(";");
      return post ? `${pre}let back_ = ${got.c};\n${post}return back_;\n` : `${pre}return ${got.c};\n`;
    }
    if (t === "discard" || t === "break" || t === "continue") {
      this.want(";");
      return `${t};\n`;
    }
    this.at--;
    const constant = this.t === "const";
    while (/^(const|highp|mediump|lowp)$/.test(this.t)) this.at++;
    if (this.isType(this.t) && isName(this.tokens[this.at + 1])) return this.local(constant);
    if (this.isType(this.t) && this.tokens[this.at + 1] === "[") return this.local(constant);
    const { got, pre, post } = this.apart(() => {
      const all = [this.effect()];
      while (this.eat(",")) all.push(this.effect());
      return all.join("");
    });
    this.want(";");
    return pre + got + post;
  }
  private local(constant: boolean): string {
    const type = this.brackets(this.next());
    let s = "";
    do {
      const name = this.next();
      let t = this.brackets(type);
      const c = safe(name), sym: Sym = { c, t };
      if (this.eat("=")) {
        const { got, pre, post } = this.apart(() => this.assignment());
        if (t.endsWith("[?]")) t = sym.t = got.t;
        s += `${pre}${constant && !isArray(t) ? "let" : "var"} ${c}: ${wgsl(t)} = ${got.c};\n${post}`;
      } else s += `var ${c}: ${wgsl(t)};\n`;
      this.scopes[this.scopes.length - 1].set(name, sym);
    } while (this.eat(","));
    this.want(";");
    return s;
  }
  /** An expression that's there for what it does. */
  private effect(): string {
    const from = this.at, target = this.unary();
    const op = this.t;
    if (/^([-+*/%&|^]|<<|>>)?=$/.test(op)) {
      this.at++;
      return this.assign(target, op, this.assignment());
    }
    if (target.t === "void") return `${target.c};\n`;
    if (target.c === "") return ""; // counted up or down
    this.at = from;
    const e = this.expression();
    return `_ = ${e.c};\n`;
  }
  private touch(x: Got) {
    if (x.sym) this.touched.add(x.sym);
  }
  private assign(x: Got, op: Token, v: Got): string {
    this.touch(x);
    const sign = op.slice(0, -1);
    if (!x.some || x.some.which.length === 1) return sign === "<<" || sign === ">>" ? `${x.c} = ${x.c} ${sign} u32(${v.c});\n` : `${x.c} ${op} ${v.c};\n`;
    const { base, which } = x.some, name = `v${this.fresh++}_`;
    return `{ let ${name} = ${sign ? `${x.c} ${sign} ${v.c}` : v.c}; ${[...which].map((w, k) => `${base}.${w} = ${name}.${"xyzw"[k]};`).join(" ")} }\n`;
  }

  // ------------------------------------------------------------------------------------------------ sums
  private expression(): Got {
    let a = this.assignment();
    while (this.eat(",")) a = this.assignment();
    return a;
  }
  private assignment(): Got {
    const a = this.choice(), op = this.t;
    if (!/^([-+*/%&|^]|<<|>>)?=$/.test(op)) return a;
    this.at++;
    const v = this.assignment();
    this.pre.push(this.assign(a, op, v));
    return a;
  }
  private choice(): Got {
    const c = this.binary(0);
    if (!this.eat("?")) return c;
    const was = this.costly, a = this.apart(() => this.assignment());
    this.want(":");
    const b = this.apart(() => this.assignment()), t = a.got.t;
    if (this.costly === was && !a.pre && !b.pre && !isMat(t) && !isArray(t) && !this.structs.has(t)) return { c: `select(${b.got.c}, ${a.got.c}, ${c.c})`, t };
    const name = `v${this.fresh++}_`;
    this.pre.push(`var ${name}: ${wgsl(t)};\nif (${c.c}) {\n${a.pre}${name} = ${a.got.c};\n${a.post}} else {\n${b.pre}${name} = ${b.got.c};\n${b.post}}\n`);
    return { c: name, t };
  }
  private binary(from: number): Got {
    let a = this.unary();
    for (;;) {
      const op = this.t, binds = BINDS[op];
      if (!binds || binds <= from) return a;
      this.at++;
      const b = this.binary(binds);
      a = this.pair(a, op, b);
    }
  }
  private pair(a: Got, op: Token, b: Got): Got {
    if (op === "^^") return { c: `(${a.c} != ${b.c})`, t: "bool" };
    if ((op === "==" || op === "!=") && isVec(a.t)) return { c: `${op === "==" ? "all" : "any"}(${a.c} ${op} ${b.c})`, t: "bool" };
    if (BINDS[op] <= 3 || (BINDS[op] >= 7 && BINDS[op] <= 8)) return { c: `(${a.c} ${op} ${b.c})`, t: "bool" };
    if (op === "<<" || op === ">>") return { c: `(${a.c} ${op} ${isVec(b.t) ? `vec${size(b.t)}u` : "u32"}(${b.c}))`, t: a.t };
    const t = isMat(a.t) && isVec(b.t) ? b.t : isVec(a.t) && isMat(b.t) ? a.t : isMat(a.t) ? a.t : isMat(b.t) || isVec(b.t) ? b.t : a.t;
    if (isMat(t) && op === "/") return { c: `(${a.c} * (1.0 / ${b.c}))`, t };
    return { c: `(${a.c} ${op} ${b.c})`, t };
  }
  private unary(): Got {
    const t = this.t;
    if (t === "-" || t === "!" || t === "~") {
      this.at++;
      const a = this.unary();
      return { c: `(${t}${a.c})`, t: a.t };
    }
    if (t === "+") {
      this.at++;
      return this.unary();
    }
    if (t === "++" || t === "--") {
      this.at++;
      const a = this.unary();
      this.touch(a);
      this.pre.push(`${a.c} ${t[0]}= ${a.t === "float" ? "1.0" : "1"};\n`);
      return this.t === ";" || this.t === ")" ? { c: "", t: a.t } : a;
    }
    return this.after(this.primary());
  }
  private after(a: Got): Got {
    for (;;) {
      if (this.eat(".")) {
        const w = this.next(), fields = this.structs.get(a.t);
        if (fields) {
          const t = fields.get(w);
          if (!t) this.fail(`${a.t} has no ${w}`);
          a = { c: `${a.c}.${safe(w)}`, t, sym: a.sym };
        } else if (w === "length" && isArray(a.t)) {
          this.want("(");
          this.want(")");
          a = { c: String(many(a.t)), t: "int" };
        } else {
          const which = [...w].map((x) => SWIZZLE[x] ?? x).join("");
          if (!isVec(a.t) || !/^[xyzw]{1,4}$/.test(which)) this.fail(`can't take .${w} of ${a.t}`);
          a = { c: `${a.c}.${which}`, t: vec(scalar(a.t), which.length), sym: a.sym, some: { base: a.c, type: a.t, which } };
        }
      } else if (this.eat("[")) {
        const { got: k, pre } = this.apart(() => this.expression());
        this.want("]");
        this.pre.push(pre);
        if (a.sym?.kind === "shade") a = { c: a.c, t: "sampler2DShadow", sym: { ...a.sym, c: `shadow${k.c}_u`, t: "sampler2DShadow" } };
        else if (a.c.startsWith("own_u.") && isArray(a.t) && padded(inside(a.t))) a = { c: `${a.c}[${k.c}].${"xyzw".slice(0, size(inside(a.t)))}`, t: inside(a.t), sym: a.sym };
        else a = { c: `${a.c}[${k.c}]`, t: isArray(a.t) ? inside(a.t) : isMat(a.t) ? `vec${a.t[3]}` : scalar(a.t), sym: a.sym };
      } else if (this.t === "++" || this.t === "--") {
        const op = this.next();
        this.touch(a);
        const s = `${a.c} ${op[0]}= ${a.t === "float" ? "1.0" : "1"};\n`;
        // On its own it's just done. Within a sum, the old number is what counts.
        if (/^[;),]$/.test(this.t)) {
          this.post.push(s);
          return { c: "", t: a.t };
        }
        const name = `v${this.fresh++}_`;
        this.pre.push(`let ${name} = ${a.c};\n${s}`);
        a = { c: name, t: a.t };
      } else return a;
    }
  }
  private primary(): Got {
    const t = this.next();
    if (t === "(") {
      const a = this.expression();
      this.want(")");
      return { c: `(${a.c})`, t: a.t };
    }
    if (t === "true" || t === "false") return { c: t, t: "bool" };
    if (/^[\d.]/.test(t)) {
      if (/^0[xX]/.test(t)) return { c: t.toLowerCase(), t: /[uU]$/.test(t) ? "uint" : "int" };
      if (/[.eE]|f$/i.test(t)) return { c: t.replace(/[fF]$/, "").replace(/^\./, "0.").replace(/\.(?=$|e)/i, ".0"), t: "float" };
      return { c: t.toLowerCase(), t: /[uU]$/.test(t) ? "uint" : "int" };
    }
    if (this.t === "(" || (this.isType(t) && this.t === "[")) return this.call(t);
    for (let k = this.scopes.length; k--; ) {
      const s = this.scopes[k].get(t);
      if (s) return { c: s.c, t: s.t, sym: s };
    }
    const g = this.globals.get(t);
    if (!g) this.fail(`nobody declared ${t}`);
    this.needs.add(g.needs!);
    return { c: g.c, t: g.t, sym: g };
  }
  private args(): Got[] {
    this.want("(");
    const list: Got[] = [];
    if (this.eat(")")) return list;
    do {
      if (this.t === "void") {
        this.at++;
        continue;
      }
      list.push(this.assignment());
    } while (this.eat(","));
    this.want(")");
    return list;
  }
  private call(name: string): Got {
    if (this.isType(name)) return this.make(name);
    const args = this.args(), mine = this.funcs.get(name);
    if (mine) {
      const f = mine.find((f) => f.params.length === args.length && f.params.every((p, k) => p.t === args[k].t));
      if (f) return this.own(f, args);
      if (!(name in EACH)) this.fail(`no ${name}(${args.map((a) => a.t).join(", ")})`);
    }
    return this.builtin(name, args);
  }
  private own(f: Func, args: Got[]): Got {
    this.needs.add(`f:${f.wname}`);
    this.costly++;
    const list = args.map((a, k) => {
      const p = f.params[k];
      if (isSampler(p.t)) {
        if (a.sym!.kind !== DECLARED[p.t]) this.fail("these distances can't be handed on");
        return `${a.sym!.c}, ${a.sym!.s}`;
      }
      if (p.way === "in") return a.c;
      this.touch(a);
      if (a.sym?.ref && a.c === a.sym.c) return a.c.slice(2, -1); // it was handed to us the same way
      const name = `v${this.fresh++}_`;
      this.pre.push(p.way === "out" ? `var ${name}: ${wgsl(p.t)};\n` : `var ${name} = ${a.c};\n`);
      this.post.push(this.assign(a, "=", { c: name, t: p.t }));
      return `&${name}`;
    });
    return { c: `${f.wname}(${list.join(", ")})`, t: f.t };
  }
  /** A new vector, matrix, row or number. */
  private make(name: string): Got {
    if (this.t === "[") {
      const type = this.brackets(name), args = this.args(), t = type.endsWith("[?]") ? `${inside(type)}[${args.length}]` : type;
      return { c: `${wgsl(t)}(${args.map((a) => a.c).join(", ")})`, t };
    }
    const args = this.args(), [a] = args;
    if (this.structs.has(name)) return { c: `${name}(${args.map((x) => x.c).join(", ")})`, t: name };
    if (isMat(name)) {
      if (args.length === 1 && isMat(a.t)) {
        if (a.t === name) return { c: a.c, t: name };
        const help = a.t === "mat4" && name === "mat3" ? "g_mat3" : a.t === "mat3" && name === "mat2" ? "g_mat2" : a.t === "mat3" && name === "mat4" ? "g_mat4" : this.fail(`${name}(${a.t})`);
        this.needs.add(`h:${help}`);
        return { c: `${help}(${a.c})`, t: name };
      }
      if (args.length === 1) {
        const n = +name[3];
        return { c: `${wgsl(name)}(${Array.from({ length: n * n }, (_, k) => (k % (n + 1) ? "0.0" : a.c)).join(", ")})`, t: name };
      }
      return { c: `${wgsl(name)}(${args.map((x) => (x.t === "int" || x.t === "uint" ? `f32(${x.c})` : x.c)).join(", ")})`, t: name };
    }
    const n = size(name), of = isVec(name) ? scalar(name) : name;
    if (args.length === 1 && size(a.t) > n) return this.convert({ c: `${a.c}.${"xyzw".slice(0, n)}`, t: vec(scalar(a.t), n) }, name); // the rest is left out
    if (args.length === 1) return this.convert(a, name);
    let left = n;
    const list = args.map((x) => {
      const m = Math.min(size(x.t), left);
      left -= m;
      const cut = m < size(x.t) ? { c: `${x.c}.${"xyzw".slice(0, m)}`, t: vec(scalar(x.t), m) } : x, s = isVec(cut.t) ? scalar(cut.t) : cut.t;
      return s === of ? cut.c : this.convert(cut, vec(of, m)).c;
    });
    return { c: `${wgsl(name)}(${list.join(", ")})`, t: name };
  }
  private convert(a: Got, t: string): Got {
    if (a.t === t) return { c: a.c, t };
    if (!isVec(a.t) && isVec(t)) return { c: `${wgsl(t)}(${a.t === scalar(t) ? a.c : `${wgsl(scalar(t))}(${a.c})`})`, t };
    return { c: `${wgsl(t)}(${a.c})`, t };
  }
  /** Several numbers with one meant for each of them. */
  private wide(a: Got, t: string): string {
    return a.t === t || !isVec(t) ? a.c : `${wgsl(t)}(${a.c})`;
  }
  private builtin(name: string, args: Got[]): Got {
    const c = args.map((a) => a.c), [a, b] = args;
    if (/^texture|^texel/.test(name)) return this.look(name, args);
    if (name in EACH) {
      const t = args.reduce((w, x) => (size(x.t) > size(w) ? x.t : w), a.t);
      if (name === "atan" && args.length === 2) return { c: `atan2(${this.wide(a, t)}, ${this.wide(b, t)})`, t };
      if (name === "normalize" && t === "float") return { c: `sign(${a.c})`, t };
      if (name === "mix" && args[2].t === "bool") return { c: `select(${c[0]}, ${c[1]}, ${c[2]})`, t };
      const to = EACH[name], list = args.map((x, k) => ((name === "mix" || name === "refract") && k === 2 ? x.c : this.wide(x, t))).join(", ");
      if (!to.startsWith("g_")) return { c: `${to}(${list})`, t };
      this.needs.add(`h:${to}`);
      return { c: `${to}_${size(t) === 1 ? "s" : `v${size(t)}`}(${list})`, t };
    }
    if (name in COMPARE) return { c: `(${c[0]} ${COMPARE[name]} ${c[1]})`, t: `bvec${size(a.t)}` };
    if (name === "length" || name === "distance" || name === "dot" || name === "determinant") return { c: name === "dot" && a.t === "float" ? `(${c[0]} * ${c[1]})` : `${name}(${c.join(", ")})`, t: "float" };
    if (name === "cross" || name === "transpose") return { c: `${name}(${c.join(", ")})`, t: a.t };
    if (name === "any" || name === "all") return { c: `${name}(${c[0]})`, t: "bool" };
    if (name === "not") return { c: `(!${c[0]})`, t: a.t };
    if (name === "isnan") return { c: `(${c[0]} != ${c[0]})`, t: vec("bool", size(a.t)) };
    if (name === "isinf") return { c: `(abs(${c[0]}) > ${this.wide({ c: "3.4e38", t: "float" }, a.t)})`, t: vec("bool", size(a.t)) };
    if (name === "matrixCompMult") return { c: `${wgsl(a.t)}(${Array.from({ length: +a.t[3] }, (_, k) => `${c[0]}[${k}] * ${c[1]}[${k}]`).join(", ")})`, t: a.t };
    if (name === "inverse" && a.t === "mat3") {
      this.needs.add("h:g_inverse3");
      return { c: `g_inverse3(${c[0]})`, t: a.t };
    }
    if (name === "modf") {
      this.touch(b);
      const m = this.once({ c: `modf(${c[0]})`, t: a.t });
      this.pre.push(this.assign(b, "=", { c: `${m}.whole`, t: a.t }));
      return { c: `${m}.fract`, t: a.t };
    }
    if (/^(floatBits|intBits|uintBits)/.test(name)) return { c: `bitcast<${wgsl(vec(name.endsWith("Float") ? "float" : name.endsWith("Uint") ? "uint" : "int", size(a.t)))}>(${c[0]})`, t: vec(name.endsWith("Float") ? "float" : name.endsWith("Uint") ? "uint" : "int", size(a.t)) };
    this.fail(`${name} isn't known`);
  }
  /** Looking something up in a picture. */
  private look(name: string, args: Got[]): Got {
    this.costly++;
    const { c: t, s, kind } = args[0].sym!, c = args.map((a) => a.c), help = (h: string) => {
      this.needs.add(`h:${h}`);
      return { c: `${h}(${t}, ${c[1]})`, t: "vec4" };
    };
    if (name === "textureSize") return kind === "stack" ? { c: `vec3i(vec2i(textureDimensions(${t}, ${c[1]})), i32(textureNumLayers(${t})))`, t: "ivec3" } : { c: `vec2i(textureDimensions(${t}${kind === "depths" ? "" : `, ${c[1]}`}))`, t: "ivec2" };
    if (kind === "shade") return { c: `textureSampleCompareLevel(${t}, ${s}, ${this.once(args[1])}.xy, ${this.once(args[1])}.z)`, t: "float" };
    if (name === "texelFetch") return kind === "flat" ? { c: `textureLoad(${t}, ${c[1]}, ${c[2]})`, t: "vec4" } : kind === "stack" ? { c: `textureLoad(${t}, ${this.once(args[1])}.xy, ${this.once(args[1])}.z, ${c[2]})`, t: "vec4" } : { c: `vec4f(textureLoad(${t}, ${c[1]}, 0), 0.0, 0.0, 1.0)`, t: "vec4" };
    if (kind === "depth") return help("g_depth");
    if (kind === "depths") return help("g_depths");
    let at = c[1];
    if (kind === "stack") {
      const p = this.once(args[1]);
      at = `${p}.xy, i32(${p}.z + 0.5)`;
    }
    if (name === "textureGrad") return { c: `textureSampleGrad(${t}, ${s}, ${at}, ${c[2]}, ${c[3]})`, t: "vec4" };
    if (name === "textureLod") return { c: `textureSampleLevel(${t}, ${s}, ${at}, ${c[2]})`, t: "vec4" };
    if (name !== "texture" && name !== "texture2D") this.fail(`${name} isn't known`);
    if (!this.fragment) return { c: `textureSampleLevel(${t}, ${s}, ${at}, 0.0)`, t: "vec4" };
    return { c: args[2] ? `textureSampleBias(${t}, ${s}, ${at}, ${c[2]})` : `textureSample(${t}, ${s}, ${at})`, t: "vec4" };
  }
  private readonly held = new Map<Got, string>();
  /** Work something out once that's used twice. */
  private once(a: Got): string {
    let name = this.held.get(a);
    if (!name) {
      this.held.set(a, (name = `v${this.fresh++}_`));
      this.pre.push(`let ${name} = ${a.c};\n`);
    }
    return name;
  }

  // ------------------------------------------------------------------------------------------------ putting it together
  /** Everything main leads to. */
  reach(): Set<string> {
    const got = new Set<string>(), visit = (k: string) => {
      if (got.has(k)) return;
      got.add(k);
      const f = k.startsWith("f:") && [...this.funcs.values()].flat().find((f) => `f:${f.wname}` === k);
      if (f && !f.code) this.write(f);
      (f || this.globalCode.get(k))?.needs.forEach(visit);
    };
    visit("f:main");
    return got;
  }
  /** Structs, constants and functions, only those that are used. */
  code(used: Set<string>): string {
    const all = [...this.funcs.values()].flat().filter((f) => f.name !== "main" && used.has(`f:${f.wname}`)), main = this.funcs.get("main")![0];
    const help = Object.entries(HELP).filter(([k]) => used.has(`h:${k}`)).map(([, v]) => `${v}\n`), body = [...[...this.globalCode].filter(([k]) => used.has(k)).map(([, g]) => `${g.code}\n`), ...all.map((f) => f.code), main.code.replace("fn main(", "fn glsl_main(")].join("");
    return [...this.structCode.values(), ...help, body].join("");
  }
}

const HEAD = `diagnostic(off, derivative_uniformity);
override flipY: f32 = 1.0;
`;
const LIGHTS = Object.entries(LIGHT_STRUCTS).map(([n, l]) => struct(n, { fields: l.map(([name, type]) => ({ name, type, count: 0, offset: 0 })) }).replace("{\n", "{\n  @align(16)")).join(""); // so that they stand in rows as layout() says
const SHARED = `${LIGHTS}${struct("Picture", PICTURE)}${struct("Thing", THING)}@group(0) @binding(0) var<uniform> picture_u: Picture;
${Array.from({ length: SUNS }, (_, k) => `@group(0) @binding(${k + 1}) var shadow${k}_u: texture_depth_2d;\n`).join("")}@group(0) @binding(${SUNS + 1}) var shadow_u_s: sampler_comparison;
@group(0) @binding(${SUNS + 2}) var dfg_u: texture_2d<f32>;
@group(0) @binding(${SUNS + 3}) var dfg_u_s: sampler;
@group(2) @binding(0) var<uniform> thing_u: Thing;
`;

export function toWgsl(vertex: string, fragment: string, o: Options): Program {
  const v = new Stage(vertex, false, o), f = new Stage(fragment, true, o), inV = v.reach(), inF = f.reach(), has = (k: string) => inV.has(k) || inF.has(k);
  const own = layout([...new Map([...v.uniforms, ...f.uniforms])].filter(([n]) => has(`u:${n}`)).map(([n, { t, count }]) => [n, t, count]));
  const textures = [...new Map([...v.samplers, ...f.samplers])].filter(([n]) => has(`t:${n}`)).map(([name, kind], k) => ({ name, kind, binding: 2 * k + 1 }));
  const bound = `${HEAD}${SHARED}${own.fields.length ? `${struct("Own", own)}@group(1) @binding(0) var<uniform> own_u: Own;\n` : ""}${textures.map(({ name, kind, binding }) => `@group(1) @binding(${binding}) var ${safe(name)}: ${TEXTURE[kind]};\n${kind === "depth" || kind === "depths" ? "" : `@group(1) @binding(${binding + 1}) var ${name}_s: ${kind === "shade" ? "sampler_comparison" : "sampler"};\n`}`).join("")}`;

  // What goes from corners to pixels, packed four numbers to a place: devices allow for as few as 16 places.
  const places: { flat: boolean; used: number }[] = [], ways: { name: string; at: string; put: string }[] = [], over: string[] = [];
  const pack = (name: string, t: string, flat: boolean) => {
    const n = isMat(t) ? 0 : size(t);
    if (!n) throw new Error(`GLSL to WGSL: a varying ${t} isn't known`);
    let k = places.findIndex((p) => p.flat === flat && p.used + n <= 4);
    if (k < 0) k = places.push({ flat, used: 0 }) - 1;
    const which = "xyzw".slice(places[k].used, places[k].used + n);
    places[k].used += n;
    ways.push({ name, at: `p${k}`, put: which });
  };
  const list = [...f.varyings].filter(([n]) => inF.has(`g:${n}`)).flatMap(([n, { t, flat }]) => {
    if (!v.varyings.has(n)) return [];
    if (!inV.has(`g:${n}`)) over.push(n);
    return isArray(t) ? Array.from({ length: many(t) }, (_, k) => ({ n: `${safe(n)}[${k}]`, t: inside(t), flat })) : [{ n: safe(n), t, flat }];
  }).sort((a, b) => size(b.t) - size(a.t));
  for (const { n, t, flat } of list) if (!over.includes(n)) pack(n, t, flat);
  if (inF.has("g:gl_PointCoord")) pack("gl_PointCoord", "vec2", false);
  const across = `struct Across {\n  @builtin(position) at: vec4f,\n${places.map((p, k) => `  @location(${k}) ${p.flat ? "@interpolate(flat) " : ""}p${k}: vec4f,\n`).join("")}}\n`;

  let location = 0;
  const attributes: Program["attributes"] = [], takes: string[] = [], sets: string[] = [];
  for (const [name, t] of v.attributes) {
    if (!inV.has(`g:${name}`)) continue;
    const comes = o.attribute(name), n = isMat(t) ? +t[3] : 1, one = isMat(t) ? `vec${n}` : t;
    if (!comes) continue; // stays nought
    attributes.push({ name, type: t, location });
    const from = comes === "f" ? wgsl(one) : one === "float" ? `${comes}32` : `vec${size(one)}${comes}`, turn = (x: string) => (comes === "f" ? x : `${wgsl(one)}(${x})`);
    for (let k = 0; k < n; k++) takes.push(`@location(${location++}) a${location - 1}: ${from}`);
    sets.push(`  ${safe(name)} = ${isMat(t) ? `${wgsl(t)}(${Array.from({ length: n }, (_, k) => turn(`a${location - n + k}`)).join(", ")})` : turn(`a${location - 1}`)};\n`);
  }
  const vId = inV.has("g:gl_VertexID"), iId = inV.has("g:gl_InstanceID");
  if (vId || o.points) takes.push("@builtin(vertex_index) vertexIndex: u32");
  if (iId) takes.push("@builtin(instance_index) instanceIndex: u32");
  const point = o.points ? `  let side_ = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0))[vertexIndex];
  gl_Position = vec4f(gl_Position.xy + side_ * gl_PointSize / picture_u.viewport.xy * gl_Position.w, gl_Position.zw);
  ${inF.has("g:gl_PointCoord") ? "var gl_PointCoord = vec2f(0.5 + 0.5 * side_.x, 0.5 - 0.5 * side_.y);" : ""}\n` : "";
  const all = places.map((p, k) => `  out.p${k} = vec4f(${[...ways.filter((w) => w.at === `p${k}`).map((w) => w.name), ...Array.from({ length: 4 - p.used }, () => "0.0")].join(", ")});\n`).join("");
  // The two disagree on which way is up in a picture that's drawn into, and on where distances start.
  const vertexCode = `${bound}${v.code(inV)}${across}@vertex fn main(${takes.join(", ")}) -> Across {\n${sets.join("")}${vId ? "  gl_VertexID = i32(vertexIndex);\n" : ""}${iId ? "  gl_InstanceID = i32(instanceIndex);\n" : ""}  glsl_main();\n${point}  var out: Across;\n  out.at = vec4f(gl_Position.x, gl_Position.y * flipY, (gl_Position.z + gl_Position.w) * 0.5, gl_Position.w);\n${all}  return out;\n}\n`;

  const depth = inF.has("g:gl_FragDepth"), facing = inF.has("g:gl_FrontFacing"), colour = inF.has(`g:${f.colour}`);
  const gives = `struct Gives {\n  @location(0) colour: vec4f,\n${depth ? "  @builtin(frag_depth) depth: f32,\n" : ""}}\n`;
  const fragmentCode = `${bound}${f.code(inF)}${across}${gives}@fragment fn main(in: Across${facing ? ", @builtin(front_facing) facing: bool" : ""}) -> Gives {\n${inF.has("g:gl_FragCoord") ? "  gl_FragCoord = in.at;\n  if (flipY > 0.0) { gl_FragCoord.y = picture_u.viewport.y - in.at.y; }\n" : ""}${facing ? "  gl_FrontFacing = facing;\n" : ""}${ways.map((w) => `  ${w.name} = in.${w.at}.${w.put};\n`).join("")}  glsl_main();\n  var out: Gives;\n${colour ? `  out.colour = ${safe(f.colour)};\n` : ""}${depth ? "  out.depth = gl_FragDepth;\n" : ""}  return out;\n}\n`;
  return { vertex: vertexCode, fragment: fragmentCode, attributes, own, textures };
}
