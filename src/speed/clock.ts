// Stopwatches for the speed test: who had the page's time in each picture, and how long the graphics card took.
type Any = any; // eslint-disable-line -- it reaches into the app's private parts, which is the point

/** Time by name, counting only what each does itself, not what it calls. */
export class Books {
  own: Record<string, number> = {};
  calls: Record<string, number> = {};
  private readonly stack: { name: string; from: number; inside: number }[] = [];
  private readonly undo: (() => void)[] = [];
  /** Time every call of `o[key]` under a name. */
  watch(o: Any, key: string, name: string) {
    const was = o?.[key];
    if (typeof was !== "function") return;
    const own = Object.hasOwn(o, key), { stack } = this, books = this;
    o[key] = function (this: Any, ...a: Any[]) {
      const me = { name, from: performance.now(), inside: 0 };
      stack.push(me);
      try {
        return was.apply(this, a);
      } finally {
        const ms = performance.now() - me.from;
        stack.pop();
        books.own[name] = (books.own[name] ?? 0) + ms - me.inside;
        books.calls[name] = (books.calls[name] ?? 0) + 1;
        if (stack.length) stack[stack.length - 1].inside += ms;
      }
    };
    this.undo.push(() => (own ? (o[key] = was) : delete o[key]));
  }
  /** What's been counted since the last time. */
  take(): Record<string, number> {
    const o = this.own;
    this.own = {};
    return o;
  }
  close() {
    this.undo.reverse().forEach((f) => f());
    this.undo.length = 0;
  }
}

/** Follow the parts of the app that do the work of a picture. */
export function follow(canyon: Any): Books {
  const b = new Books(), { view: v } = canyon, gl = v.renderer.getContext(), film = v.film, houses = v.buildings.houses;
  b.watch(v, "onFrame", "page and panels");
  b.watch(v, "setMoment", "flames for the moment");
  b.watch(v, "setFrame", "fire onto the map");
  b.watch(v.terrain, "update", "ground: which tiles");
  b.watch(v.terrain, "build", "ground: build a tile");
  b.watch(v.terrain, "drop", "ground: drop a tile");
  b.watch(v.terrain, "onSharper", "ground: tell the rest");
  b.watch(v.forest, "update", "trees: which squares");
  b.watch(v.forest, "gather", "trees: pick the near ones");
  b.watch(v.buildings, "update", "homes: which squares");
  b.watch(v.buildings, "setMarks", "homes: tint");
  b.watch(v.buildings, "setBurning", "homes: burning");
  b.watch(v.buildings, "dress", "homes: dress a square");
  b.watch(houses, "update", "homes: windows and doors");
  b.watch(houses, "burn", "homes: burning");
  b.watch(v.cover, "update", "ground cover picture");
  b.watch(v.brush, "update", "brush and grass: plant");
  b.watch(v.roadside, "update", "roadside: plant");
  b.watch(v.plume, "update", "simple smoke");
  b.watch(v.layer, "draw", "fuller smoke");
  b.watch(v.layer, "wants", "fuller smoke");
  b.watch(film, "render", "film look");
  if (canyon.watch) b.watch(canyon.watch, "tick", "firefighters");
  b.watch(v.renderer.shadowMap, "render", "shadows: list");
  b.watch(v.renderer, "render", "list what to draw");
  for (const k of ["texImage2D", "texSubImage2D", "texStorage2D", "texImage3D", "texSubImage3D", "generateMipmap"]) b.watch(gl, k, "send pictures to the card");
  for (const k of ["bufferData", "bufferSubData"]) b.watch(gl, k, "send shapes to the card");
  for (const k of ["linkProgram", "getProgramParameter", "getProgramInfoLog", "getShaderInfoLog", "compileShader", "getActiveUniform"]) b.watch(gl, k, "prepare shaders");
  return b;
}

/** How long the graphics card works on a picture, where the browser says. */
export class CardClock {
  private readonly ext: Any;
  private readonly open: { q: WebGLQuery; done: (ms: number) => void }[] = [];
  private now: WebGLQuery | null = null;
  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  }
  get works(): boolean {
    return !!this.ext;
  }
  start() {
    if (!this.ext) return;
    this.now = this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.now!);
  }
  stop(done: (ms: number) => void) {
    if (!this.now) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.open.push({ q: this.now, done });
    this.now = null;
  }
  collect() {
    const { gl, open } = this;
    while (open.length && gl.getQueryParameter(open[0].q, gl.QUERY_RESULT_AVAILABLE)) {
      const { q, done } = open.shift()!;
      if (!gl.getParameter(this.ext.GPU_DISJOINT_EXT)) done(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(q);
    }
  }
}

export const at = (v: number[], share: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(share * s.length))] : 0;
};
/** The mean of the middle half: steady, and finer than a clock that only counts whole milliseconds, as Safari's does. */
export const middle = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b), cut = s.length >> 2, m = s.slice(cut, s.length - cut);
  return m.reduce((a, b) => a + b, 0) / (m.length || 1);
};
export const r1 = (v: number) => Math.round(v * 10) / 10;
