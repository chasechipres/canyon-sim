// Flies over the canyon at a phone's size and adds up what the page holds in memory on the way: everything on the graphics
// card, pictures kept unpacked and canvases. A phone closes a page that holds too much, and says only that it crashed.
// To run it: `npm run build` (or `npm run demo`), `npx vite preview --host 127.0.0.1 --port 4173`, then this.
// BROWSER=webkit uses Safari's engine, the one iPhones use. MOST fails it above so many MB.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import * as playwright from "playwright-core";

const engine = process.env.BROWSER ?? "chromium", url = process.env.APP_URL ?? "http://127.0.0.1:4173/", most = Number(process.env.MOST ?? Infinity);
const browser = await playwright[engine].launch(engine === "chromium" ? { channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } : {});
const page = await browser.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
page.setDefaultTimeout(240_000);
let bad = 0;
page.on("pageerror", (e) => { bad++; console.error(`crash: ${e.message}`); });

await page.addInitScript(() => {
  const mb = (window.held = { textures: 0, surfaces: 0, shapes: 0, pictures: 0, canvases: 0, unpacked: 0 }), P = WebGL2RenderingContext.prototype;
  // Bytes a pixel takes, by its name in WebGL.
  const B = { RGBA8: 4, SRGB8_ALPHA8: 4, RGBA: 4, RGB8: 4, RG8: 2, R8: 1, R32F: 4, RGBA16F: 8, RGBA32F: 16, R16F: 2, RG16F: 4, DEPTH_COMPONENT16: 2, DEPTH_COMPONENT24: 4, DEPTH_COMPONENT32F: 4, DEPTH24_STENCIL8: 4, R11F_G11F_B10F: 4, RED: 1, RG: 2 }, per = {};
  for (const k in B) per[P[k]] = B[k];
  const sizes = new WeakMap(), bound = {}, set = (kind, o, n) => {
    if (!o) return;
    mb[kind] += (n - (sizes.get(o) ?? 0)) / 1e6;
    sizes.set(o, n);
  };
  const wrap = (name, f) => { const was = P[name]; P[name] = function (...a) { f.call(this, ...a); return was.apply(this, a); }; };
  wrap("bindTexture", (t, o) => (bound[t] = o));
  wrap("bindRenderbuffer", (t, o) => (bound.rb = o));
  wrap("bindBuffer", function (t, o) { bound[t] = o; });
  const full = (levels) => (levels > 1 ? 4 / 3 : 1);
  wrap("texStorage2D", (t, l, f, w, h) => set("textures", bound[t], w * h * (per[f] ?? 4) * full(l)));
  wrap("texStorage3D", (t, l, f, w, h, d) => set("textures", bound[t], w * h * d * (per[f] ?? 4) * full(l)));
  wrap("texImage2D", (t, l, f, w, h) => l === 0 && typeof h === "number" && w * h < 1e8 && set("textures", bound[t] ?? null, w * h * (per[f] ?? 4)));
  wrap("renderbufferStorage", (t, f, w, h) => set("surfaces", bound.rb, w * h * (per[f] ?? 4)));
  wrap("renderbufferStorageMultisample", (t, s, f, w, h) => set("surfaces", bound.rb, w * h * (per[f] ?? 4) * Math.max(1, s)));
  wrap("bufferData", (t, d) => set("shapes", bound[t] ?? null, typeof d === "number" ? d : d.byteLength));
  wrap("deleteTexture", (o) => set("textures", o, 0));
  wrap("deleteRenderbuffer", (o) => set("surfaces", o, 0));
  wrap("deleteBuffer", (o) => set("shapes", o, 0));
  // Pictures: until they're closed, or the browser clears them away by itself, which it says here.
  const gone = new FinalizationRegistry((n) => (mb.pictures -= n)), make = window.createImageBitmap, open = new WeakSet();
  window.createImageBitmap = async (...a) => {
    const p = await make(...a), n = (p.width * p.height * 4) / 1e6;
    mb.pictures += n;
    mb.unpacked += n;
    open.add(p);
    gone.register(p, n, p);
    return p;
  };
  const shut = ImageBitmap.prototype.close;
  ImageBitmap.prototype.close = function () {
    if (open.delete(this)) {
      mb.pictures -= (this.width * this.height * 4) / 1e6;
      gone.unregister(this);
    }
    shut.call(this);
  };
  const pixels = CanvasRenderingContext2D.prototype.getImageData, seen = new WeakSet(), cleared = new FinalizationRegistry((n) => (mb.canvases -= n));
  CanvasRenderingContext2D.prototype.getImageData = function (...a) {
    if (!seen.has(this.canvas)) {
      const n = (this.canvas.width * this.canvas.height * 4) / 1e6;
      seen.add(this.canvas);
      mb.canvases += n;
      cleared.register(this.canvas, n);
    }
    return pixels.apply(this, a);
  };
});

/** What the browser's own processes hold, MB, where the system says (Linux). */
const processes = () => {
  let sum = 0;
  try {
    for (const p of readdirSync("/proc").filter((n) => /^\d+$/.test(n))) try {
      const s = readFileSync(`/proc/${p}/status`, "utf8");
      if (/^Name:\s*(WebKitWebProces|MiniBrowser|WebKitGPU|chrome)/m.test(s)) sum += Number(s.match(/RssAnon:\s*(\d+)/)?.[1] ?? 0) / 1000;
    } catch { /* it ended meanwhile */ }
  } catch { /* not Linux */ }
  return Math.round(sum);
};
const rows = [];
const note = async (when) => {
  const held = await page.evaluate(() => {
    const { terrain, renderer } = window.canyon.view, on = [...terrain.alive].filter((t) => t.used === terrain.frame);
    return { ...Object.fromEntries(Object.entries(window.held).map(([k, v]) => [k, Math.round(v)])), tiles: terrain.alive.size, needed: on.length, geometries: renderer.info.memory.geometries, count: renderer.info.memory.textures };
  });
  const row = { when, sum: held.textures + held.surfaces + held.shapes + held.pictures + held.canvases, ...held, processes: processes() };
  rows.push(row);
  console.log(JSON.stringify(row));
};

await page.goto(`${url}?quality=low&smoke=simple`);
await page.waitForSelector("body[data-sharp]", { state: "attached" });
await page.evaluate(async () => {
  const { view, session } = window.canyon;
  session.playing = false;
  delete document.body.dataset.sharp;
  view.hold(true);
  await view.arrive();
  for (let k = 0; k < 3; k++) view.still();
});
await note("start");
// Seconds, then where the camera is and what it looks at: metres east and north of the region's corner and above the ground.
const ROUTE = [[0, 1450, 150, 330, 2650, 1450, 0], [5, 2300, 700, 200, 2750, 1500, 10], [9, 2600, 1100, 60, 2800, 1465, 10], [14, 3000, 1500, 25, 3400, 1700, 10],
  [19, 4000, 1700, 20, 4300, 1720, 5], [24, 4600, 2600, 120, 4400, 3600, 20], [30, 4300, 5600, 420, 4000, 8000, 50], [36, 4300, 9300, 260, 3840, 10500, 0]];
for (const lap of [1, 2]) for (let s = 0; s < 36; s += 3) {
  await page.evaluate(async ([ROUTE, s, lap]) => {
    const { app, view } = window.canyon;
    for (let q = 0; q < 6; q++) {
      const t = lap === 1 ? s + q / 2 : 36 - s - q / 2, k = Math.max(1, ROUTE.findIndex((r) => r[0] >= t)), a = ROUTE[k - 1], b = ROUTE[k], f = (t - a[0]) / (b[0] - a[0]), v = a.map((n, i) => n + (b[i] - n) * f);
      const spot = (e, n, up) => { const [x, z] = app.world(e, n); return view.camera.position.clone().set(x, view.terrain.heightAt(x, z) + up, z); };
      view.flyTo(spot(v[1], v[2], v[3]), spot(v[4], v[5], v[6]), true);
      view.still();
      await new Promise((ok) => setTimeout(ok, 120));
    }
  }, [ROUTE, s, lap]);
  await note(`${lap === 1 ? "out" : "back"} ${s + 3} s`);
}
await page.evaluate(async () => { const { view } = window.canyon; await view.arrive(); view.still(); });
await page.waitForTimeout(3000);
await note("after");
await browser.close();
mkdirSync("pictures", { recursive: true });
writeFileSync("pictures/memory.json", JSON.stringify(rows, null, 1));
const top = Math.max(...rows.map((r) => r.sum));
console.log(`Most at once: ${top} MB${most < Infinity ? ` of ${most} MB` : ""}`);
process.exit(bad || top > most ? 1 : 0);
