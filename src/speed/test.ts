// The speed test. It turns one part of the picture off at a time and times what's left, flies one fixed route and notes
// what held up each slow picture, and times the fire by its size. Nothing here is loaded unless it's asked for.
// Sharpness is held still throughout: the app lowers it by itself when it's slow, which would hide the slow part.
import { at, CardClock, follow, middle, r1, type Books } from "./clock.ts";
type Any = any; // eslint-disable-line -- see clock.ts

/** Metres east and north of the region's corner and above the ground: where to stand, and where to look. */
export const VIEWS: Record<string, [number, number, number, number, number, number]> = {
  opening: [1450, 150, 330, 2650, 1450, 0],
  whole: [450, -1400, 1600, 2000, 1500, 0],
  homes: [2920, 1000, 130, 2750, 1500, 10],
  ground: [2690, 1370, 28, 2800, 1465, 6],
  road: [4215, 1735, 5, 4270, 1700, 3],
};
const START: [number, number] = [2105, 595];
/** The route: seconds, then a view. Down from the opening view, low past homes, along a road, and off to Lewis Peak. */
const ROUTE: [number, ...number[]][] = [
  [0, 1450, 150, 330, 2650, 1450, 0], [5, 2300, 700, 200, 2750, 1500, 10], [9, 2600, 1100, 60, 2800, 1465, 10], [14, 3000, 1500, 25, 3400, 1700, 10],
  [19, 4000, 1700, 20, 4300, 1720, 5], [24, 4600, 2600, 120, 4400, 3600, 20], [30, 4300, 5600, 420, 4000, 8000, 50], [36, 4300, 9300, 260, 3840, 10500, 0],
];
const wait = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));
/** The screen's next call for a picture, on a clock that stops while the page is out of sight. */
let away = 0, lately = 0, hid = false;
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => (hid = true));
const screen = () => new Promise<number>((ok) => requestAnimationFrame((ms) => {
  if (hid && lately) away += Math.max(0, ms - lately - 16.7);
  hid = false;
  lately = ms;
  ok(ms - away);
}));

export class SpeedTest {
  readonly v: Any;
  /** The fire, once a wildfire has been opened. */
  get s(): Any {
    return this.canyon.session;
  }
  readonly out: Any = {};
  readonly gl: WebGL2RenderingContext;
  readonly card: CardClock;
  say: (what: string) => void = () => {};
  private readonly px = new Uint8Array(4);
  private tick: Any;

  /** `quick` only checks that everything runs: a picture or two of each, for a machine that draws without a graphics card. */
  constructor(readonly canyon: Any, readonly quick = false) {
    this.v = canyon.view;
    this.gl = this.v.renderer.getContext();
    this.card = new CardClock(this.gl);
    const { gl } = this, name = gl.getExtension("WEBGL_debug_renderer_info");
    this.out.about = { card: gl.getParameter(name ? name.UNMASKED_RENDERER_WEBGL : gl.RENDERER), cores: navigator.hardwareConcurrency, screen: [innerWidth, innerHeight, devicePixelRatio], light: this.v.light, timer: this.card.works };
  }

  // ---------------------------------------------------------------- getting ready
  /** Hold everything still. */
  hold() {
    const { v } = this;
    delete document.body.dataset.sharp;
    v.hold(true);
    v.sharp = 1;
    v.insist = true;
    v.resize();
    this.tick ??= v.onFrame;
    v.onFrame = () => {};
    if (this.s) this.s.playing = false;
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true })); // stops the demo's slow turning
    v.controls.autoRotate = false;
    this.out.about.canvas = [v.canvas.width, v.canvas.height];
  }
  end() {
    this.v.onFrame = this.tick;
    this.v.hold(false);
    document.body.dataset.sharp = "yes";
  }
  spot(e: number, n: number, up: number): Any {
    const { v } = this, S = v.meta.size_m;
    return v.camera.position.clone().set(e - S / 2, v.terrain.heightAt(e - S / 2, S / 2 - n) + up, S / 2 - n);
  }
  place(p: number[]) {
    this.v.flyTo(this.spot(p[0], p[1], p[2]), this.spot(p[3], p[4], p[5]), true);
  }
  async stand(p: number[]) {
    for (let k = 0; k < 2; k++) {
      this.place(p); // twice: the ground under the camera may be finer once it's here
      await this.v.arrive();
    }
    await this.warm(6);
  }
  /** Draw one picture and wait for the card to finish it. */
  async one(before?: () => void): Promise<{ page: number; all: number }> {
    const { v, gl } = this;
    before?.();
    const t = performance.now();
    v.draw(1 / 60);
    const page = performance.now() - t;
    v.renderer.setRenderTarget(null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
    if (v.layer && v.drawnFull) await v.layer.device.queue.onSubmittedWorkDone();
    return { page, all: performance.now() - t };
  }
  /** So many pictures first, unmeasured. */
  private async warm(n: number, before?: () => void) {
    for (let k = 0; k < (this.quick ? 1 : n); k++) await this.one(before);
  }
  /** The usual time of a picture here: the page's, the card's own where it can be had, and both with nothing overlapping. */
  async time(ms = 700, before?: () => void): Promise<{ all: number; page: number; card: number }> {
    const page: number[] = [], all: number[] = [], card: number[] = [];
    await this.warm(4, before);
    const from = performance.now();
    while (this.quick ? !all.length : performance.now() - from < ms || all.length < 8) {
      this.card.start();
      const t = performance.now(), got = await this.one(before);
      this.card.stop((v) => card.push(v));
      page.push(got.page);
      all.push(performance.now() - t);
      if (all.length % 8 === 0) await wait();
      this.card.collect();
    }
    for (let k = 0; k < 20 && card.length < all.length - 1 && this.card.works; k++, this.card.collect()) await wait(5);
    return { all: r1(middle(all)), page: r1(middle(page)), card: r1(middle(card)) };
  }
  /** What one picture holds. */
  async count(before?: () => void) {
    const { info } = this.v.renderer;
    info.autoReset = false;
    info.reset();
    before?.();
    this.v.draw(1 / 60);
    info.autoReset = true;
    const { calls, triangles } = info.render;
    return { draws: calls, triangles };
  }

  // ---------------------------------------------------------------- one part at a time
  private hide(list: () => Any[]) {
    let masks: [Any, number][] = [];
    return {
      off: () => void (masks = list().flatMap((o: Any) => { const all: [Any, number][] = []; o?.traverse((q: Any) => { all.push([q, q.layers.mask]); q.layers.mask = 0; }); return all; })),
      on: () => masks.forEach(([o, m]) => (o.layers.mask = m)),
    };
  }
  parts(): Record<string, { off: () => Any; on: () => Any }> {
    const { v } = this, film = (part: string) => ({ off: () => v.setFilm({ [part]: false }), on: () => v.setFilm({}) });
    const smooth = (n: number) => () => {
      for (const t of [v.composer?.renderTarget1, v.composer?.renderTarget2]) if (t) {
        t.samples = n;
        t.dispose();
      }
    };
    const sharp = (k: number) => ({ off: () => { v.sharp = k; v.resize(); }, on: () => { v.sharp = 1; v.resize(); } });
    const all: Record<string, { off: () => Any; on: () => Any }> = {
      "ground and photo": this.hide(() => [v.terrain.group]),
      "hills around": this.hide(() => v.scene.children.filter((o: Any) => o.isMesh && o !== v.sky.dome)),
      "sky": this.hide(() => [v.sky.dome]),
      "trees, far (flat pictures)": this.hide(() => v.forest.squares.flatMap((q: Any) => q.stands.map((s: Any) => s.far))),
      "trees, near (full shapes)": this.hide(() => v.forest.near.flat()),
      "brush and grass": this.hide(() => [v.brush.group]),
      "homes": this.hide(() => [v.buildings.group]),
      "Detail switch": { off: () => v.setDetail(false), on: () => v.setDetail(true) },
    };
    if (v.composer) all["smooth edges (4 samples)"] = { off: smooth(0), on: smooth(4) };
    if (v.filmed) Object.assign(all, {
      "Film look switch": { off: () => v.setFilm(null), on: () => v.setFilm({}) },
      "film: shadows": film("shadows"), "film: haze and light shafts": film("haze"), "film: shade in corners": film("corners"), "film: motion blur": film("blur"), "film: roadside": film("roadside"),
    });
    else if (!v.light) all["Film look, if it were on"] = { off: () => v.setFilm({}), on: () => v.setFilm(null) };
    all["sharpness at 70%"] = sharp(0.7);
    all["sharpness at 50%"] = sharp(0.5);
    return all;
  }
  /** Time a view with everything on, then without each part, then with everything again. */
  async view(name: string, only?: RegExp) {
    const res: Any = (this.out.views ??= {})[name] = { ...(await this.count()), without: {} };
    const parts = Object.entries(this.parts()).filter(([k]) => !only || only.test(k));
    let base = await this.time(900);
    Object.assign(res, base);
    for (const [what, { off, on }] of parts) {
      this.say(`${name}: without ${what}`);
      await off();
      const got = await this.time(), n = await this.count();
      await on();
      const again = await this.time(500), full = { all: (base.all + again.all) / 2, page: (base.page + again.page) / 2, card: (base.card + again.card) / 2 };
      base = again;
      // What it costs: all of it, the page's share and the card's share.
      res.without[what] = [r1(full.all - got.all), r1(full.page - got.page), r1(full.card - got.card), n.draws, n.triangles];
      await wait(20);
    }
    res.after = base;
    const again = () => (this.v.wearing ? this.v.film.again() : (this.v.sky.sun.shadow.needsUpdate = true));
    res.redrawingShadows = { ...(await this.time(700, again)), ...(await this.count(again)) };
    return res;
  }

  // ---------------------------------------------------------------- the fire
  /** Open a wildfire, as its button does, and wait for the fuller smoke where there is any. */
  private async open() {
    const { v } = this;
    await this.canyon.page.open("wildfire");
    this.s.playing = false;
    v.stopFlight();
    for (let k = 0; k < 100 && !v.layer && /loading/.test(v.whySimple); k++) await wait(100);
    v.insist = true;
    if (v.layer) v.layer.smoke.scale = v.light ? 0.4 : 0.5;
  }
  async light(settings?: Any) {
    if (!this.s) await this.open();
    const { app } = this.canyon, { s } = this, [x, z] = app.world(...START), ready = async () => { while (!s.ready) await wait(30); };
    await ready();
    s.clear();
    app.numbers = settings ?? {};
    s.spec.settings = settings;
    await app.reach(x, z, true);
    await ready();
    s.ignite(...app.cell(x, z));
    s.playing = false;
  }
  /** Run the fire on as fast as it goes, and show that moment. Says how long it took. */
  async burn(hours: number): Promise<number> {
    const { s, v } = this, t = hours * 3600, from = performance.now();
    s.send({ type: "until", t });
    while (s.ahead < t) await wait(4);
    const ms = performance.now() - from;
    s.seek(t);
    v.setMoment(t, 0);
    return ms;
  }
  /** The opening view with the fuller smoke, the simple smoke and none. */
  async smoke(name: string) {
    const { v } = this, layer = v.layer, res: Any = ((this.out.smoke ??= {})[name] = { flames: v.flames.length, acres: Math.round((this.s.stats?.burnedHa ?? 0) * 2.471) });
    v.setMoment(this.s.now, 1);
    const both = layer ? ["fuller", "simple", "none"] : ["simple", "none"];
    for (const kind of both) {
      this.say(`${name}: ${kind} smoke`);
      v.layer = kind === "fuller" ? layer : null;
      if (kind !== "fuller") layer?.show(false);
      const hide = this.hide(() => [v.plume.group]);
      if (kind === "none") hide.off();
      await this.warm(40);
      res[kind] = await this.time(1200);
      hide.on();
    }
    v.layer = layer;
    return res;
  }

  /** Firefighters at work, and the drone's heat picture. */
  async crews() {
    const { v, canyon } = this, res: Any = (this.out.crews = {});
    this.say("firefighters");
    await this.light({ engines: 8, handCrews: 4, dozers: 2, aircraft: 4, firstCrews: 5, allCrews: 0.5 });
    await this.burn(1.5);
    v.onFrame = this.tick;
    for (let k = 0; k < 400 && !(canyon.watch?.poses.size > 0); k++, await wait(10)) await this.one();
    const { watch } = canyon;
    if (!watch) return;
    res.units = watch.poses.size;
    v.onFrame = () => {};
    const group = this.hide(() => [watch.stage.group]);
    group.off();
    res.without = await this.time();
    group.on();
    v.onFrame = () => watch.tick(1 / 60);
    res.with = await this.time();
    watch.open("drone");
    await this.warm(60);
    res.heat = await this.time();
    watch.drone.setHot(false);
    await this.warm(20);
    res.plainFromThere = await this.time();
    watch.drone.setHot(true);
    watch.close();
    v.onFrame = () => {};
  }

  // ---------------------------------------------------------------- smoothness
  /** Draw as the screen asks for pictures, and note what held up the slow ones. */
  async run(name: string, seconds: number, each: (t: number, dt: number) => void) {
    const { v } = this, books: Books = follow(this.canyon), gaps: number[] = [], page: number[] = [], card: number[] = [], sums: Record<string, number> = {}, late: Record<string, number> = {}, worst: Any[] = [], tasks: number[] = [];
    const watch = "PerformanceObserver" in window && PerformanceObserver.supportedEntryTypes?.includes("longtask") ? new PerformanceObserver((l) => l.getEntries().forEach((e) => tasks.push(e.duration))) : null;
    watch?.observe({ entryTypes: ["longtask"] });
    lately = 0;
    const from = await screen();
    let last = from;
    books.take();
    for (;;) {
      const now = await screen(), gap = now - last, t = this.quick ? (gaps.length / 5) * seconds : (now - from) / 1000;
      {
        // What was done since the last picture was asked for is what this gap was spent on.
        const own = books.take();
        gaps.push(gap);
        for (const k in own) sums[k] = (sums[k] ?? 0) + own[k];
        if (gap > 34) {
          for (const k in own) late[k] = (late[k] ?? 0) + own[k];
          worst.push([Math.round(gap), r1(t), Object.entries(own).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, ms]) => `${k} ${r1(ms)}`).join(", ")]);
        }
      }
      last = now;
      if (t >= seconds) break;
      each(t, gap / 1000);
      this.card.start();
      const a = performance.now();
      v.draw(Math.min(0.06, gap / 1000));
      page.push(performance.now() - a);
      this.card.stop((ms) => card.push(ms));
      this.card.collect();
    }
    watch?.disconnect();
    books.close();
    const tidy = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).filter(([, ms]) => ms > 4).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, ms]) => [k, Math.round(ms)]));
    const over = (ms: number) => gaps.filter((g) => g > ms).length;
    return ((this.out.runs ??= {})[name] = {
      pictures: gaps.length, perSecond: r1(gaps.length / seconds), usual: r1(at(gaps, 0.5)), slowest5: r1(at(gaps, 0.95)), slowest1: r1(at(gaps, 0.99)), worst: r1(Math.max(...gaps)), over34: over(34), over50: over(50), over100: over(100),
      page: [r1(at(page, 0.5)), r1(at(page, 0.95)), r1(at(page, 0.99))], card: [r1(at(card, 0.5)), r1(at(card, 0.95)), r1(at(card, 0.99))],
      pageMs: tidy(sums), whenLate: tidy(late), slow: worst.sort((a, b) => b[0] - a[0]).slice(0, 10), longTasks: [tasks.length, Math.round(tasks.reduce((a, b) => a + b, 0))],
    });
  }
  /** Fly the route, at so many times its speed. */
  async route(name: string, pace = 1) {
    const ease = (k: number) => k * k * (3 - 2 * k);
    this.say(`flying: ${name}`);
    return this.run(name, ROUTE[ROUTE.length - 1][0] / pace, (s) => {
      const t = s * pace;
      const k = Math.max(1, ROUTE.findIndex((r) => r[0] > t)), a = ROUTE[k - 1], b = ROUTE[k], q = ease(Math.min(1, (t - a[0]) / (b[0] - a[0])));
      this.place(a.slice(1).map((v, i) => v + (b[i + 1] - v) * q));
    });
  }

  /** Stand still while the fire plays on from an hour, at so many fire seconds a second. */
  async play(name: string, seconds: number, speed: number) {
    const { v, s } = this, was = s.speed;
    this.say(`playing: ${name}`);
    v.onFrame = this.tick;
    s.speed = speed;
    const got = await this.run(name, seconds, () => (s.playing = true));
    s.playing = false;
    s.speed = was;
    v.onFrame = () => {};
    return got;
  }

  /** About how much graphics memory the scene's shapes, pictures and drawing surfaces take, MB. */
  memory() {
    const { v } = this, seen = new Set<Any>(), mb: Record<string, number> = { shapes: 0, pictures: 0, surfaces: 0, shadows: 0 };
    const add = (k: string, o: Any, bytes: number) => { if (o && !seen.has(o)) { seen.add(o); mb[k] += bytes / 1e6; } };
    const picture = (t: Any) => {
      const i = t?.version > 0 && !t.image ? { width: 640, height: 640 } : t?.image; // a photo that's only on the card
      if (i?.width) add("pictures", t, i.width * i.height * (i.depth ?? 1) * (i.data ? i.data.byteLength / (i.width * i.height * (i.depth ?? 1)) : 4) * (t.generateMipmaps ? 4 / 3 : 1));
    };
    v.scene.traverse((o: Any) => {
      if (o.geometry) for (const a of [...Object.values(o.geometry.attributes), o.geometry.index] as Any[]) if (a?.array) add("shapes", a, a.array.byteLength);
      if (o.instanceMatrix) add("shapes", o.instanceMatrix, o.instanceMatrix.array.byteLength);
      for (const m of [o.material].flat()) if (m) {
        for (const x of Object.values(m)) if ((x as Any)?.isTexture) picture(x);
        for (const x of Object.values(m.userData ?? {})) if ((x as Any)?.isTexture) picture(x);
      }
      const s = o.shadow?.map;
      if (s) add("shadows", s, s.width * s.height * 8);
    });
    for (const t of [v.composer?.renderTarget1, v.composer?.renderTarget2]) if (t) add("surfaces", t, t.width * t.height * (8 + (t.samples ? t.samples * 12 : 0) + 4));
    for (const t of v.film ? [...v.film.full, ...v.film.half] : []) add("surfaces", t, t.width * t.height * 8);
    const heap = (performance as Any).memory?.usedJSHeapSize;
    return (this.out.memory = { ...Object.fromEntries(Object.entries(mb).map(([k, x]) => [k, Math.round(x)])), page: heap && Math.round(heap / 1e6), tiles: v.terrain.alive.size, ...v.renderer.info.memory });
  }
}
