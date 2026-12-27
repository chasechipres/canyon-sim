// The speed test. It turns one part of the picture off at a time and times what's left, drives and flies one fixed
// route each and notes what held up each slow picture. Nothing here is loaded unless it's asked for.
// Sharpness is held still throughout: the app lowers it by itself when it's slow, which would hide the slow part.
import type { Airs } from "../scene/air.ts";
import { nearFirst } from "../scene/view.ts";
import { KINDS } from "../weather/kinds.ts";
import { drawn } from "../weather/weather.ts";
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
/** Not a part, but what the older order of drawing takes on top. */
export const ORDER = "older order, sky first";
/** Nor these: what weather adds to a clear day. */
export const RAIN = "a thunderstorm", SNOW = "snowfall";
const airs = (id: string, ground: { wet: number; cover: number; laden: number }) => drawn(KINDS.find((k) => k.id === id)!.w, 0, ground);
const CLEAR = airs("clear", { wet: 0, cover: 0, laden: 0 }), STORM = airs("storm", { wet: 1, cover: 0, laden: 0 }), SNOWING = airs("snow", { wet: 0, cover: 1, laden: 1 });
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
    v.setSky(new Date("2026-09-20T21:00:00Z")); // the same afternoon and weather every time, whatever it's like there now
    v.setAir(CLEAR);
    v.resize();
    this.tick ??= v.onFrame;
    v.onFrame = () => {};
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
      "blades of grass": this.hide(() => [v.turf?.group]),
      "homes": this.hide(() => [v.buildings.group]),
      "Detail switch": { off: () => v.setDetail(false), on: () => v.setDetail(true) },
    };
    const { drive, wild } = this.canyon.explore ?? {};
    if (drive?.on) all["the car"] = this.hide(() => [drive.look.group]);
    if (wild) all["animals"] = this.hide(() => [wild.beasts.group]);
    all[ORDER] = this.asBefore();
    const air = (a: Airs) => ({ off: () => v.setAir(a), on: () => v.setAir(CLEAR) });
    all[RAIN] = air(STORM);
    all[SNOW] = air(SNOWING);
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
  /** Draw in three.js's own order with the sky first, as before, to see what near to far saves. */
  private asBefore() {
    const { v } = this, r = v.renderer, { dome } = v.sky, skies = () => [dome.material].flat() as Any[];
    return {
      off: () => {
        r.setOpaqueSort(null);
        dome.renderOrder = -10;
        for (const m of skies()) m.depthTest = false;
      },
      on: () => {
        r.setOpaqueSort(nearFirst);
        dome.renderOrder = 100;
        for (const m of skies()) m.depthTest = true;
      },
    };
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

  // ---------------------------------------------------------------- the car and the animals
  /** Get in the car on the road nearest to where the road view looks, and let the camera settle behind it. */
  async getIn() {
    const { v } = this, ex = this.canyon.explore;
    await this.stand(VIEWS.road);
    const eye = v.camera.position.clone(), aim = v.controls.target.clone();
    await ex.getIn();
    const { drive } = ex, on = drive?.on && drive.ways.near(aim.x, aim.z, 100);
    if (!drive || !on) throw new Error("no road to drive on");
    // From the same spot as before drives started at the bottom, so runs can be compared.
    drive.car.place(on, [aim.x - eye.x, aim.z - eye.z]);
    for (let k = 0; k < (this.quick ? 3 : 90); k++) drive.tick(1 / 60);
    await v.arrive();
    await this.warm(6);
    return drive;
  }
  /** Stand by the nearest herd. */
  async visit(): Promise<number> {
    const { v } = this, wild = await this.canyon.explore.animals(), herd = (await wild.find("elk")) ?? (await wild.find("deer"));
    if (!herd) throw new Error("no animals around here");
    await v.terrain.under(...herd.home);
    const { from, to } = wild.stand(herd), p = v.camera.position;
    for (let k = 0; k < 2; k++) {
      v.flyTo(p.clone().set(...from), p.clone().set(...to), true);
      await v.arrive();
    }
    for (let k = 0; k < 3; k++) wild.tick(1 / 60, null);
    await this.warm(6);
    return herd.animals.length;
  }
  /** Drive up the road by itself, as when it drives for someone but with its foot down, and put back in the lane where it runs wide, so every run goes the same way. */
  async trip(name: string, seconds: number) {
    const drive = await this.getIn(), wild = await this.canyon.explore.animals();
    this.say("driving");
    drive.thumb.go = drive.car.follows = true;
    let wide = 0;
    const from = drive.car.gone, got = await this.run(name, seconds, (_, dt) => {
      // A quick run has only a few pictures: go a few seconds between them, to see that it gets somewhere.
      for (let k = this.quick ? 80 : 1; k--; ) {
        drive.tick(this.quick ? 0.05 : Math.min(0.06, dt), wild);
        if (drive.car.rough && drive.car.on) {
          drive.right();
          wide++;
        }
      }
      wild.tick(Math.min(0.06, dt), drive.threat);
    });
    Object.assign(got, { metres: Math.round(drive.car.gone - from), wide });
    drive.car.follows = false;
    drive.end(true);
    return got;
  }
  /** How long apart the screen asks for pictures when there's nothing to draw: no drawing can go faster than that. */
  async screen() {
    const gaps: number[] = [];
    let last = await screen();
    for (let k = 0; k < (this.quick ? 5 : 90); k++) {
      const now = await screen();
      gaps.push(now - last);
      last = now;
    }
    return (this.out.screen = r1(at(gaps, 0.5)));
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
