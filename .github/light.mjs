// Temporary: what happens over minutes with no graphics card. Taken from: how the first seconds go, for two builds on one machine. The page's own work, with the drawing itself skipped.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createSecureServer } from "node:http2"; // as GitHub Pages: many files at once over one line
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { X509Certificate, createHash } from "node:crypto";
import { extname, join, normalize } from "node:path";
import * as playwright from "playwright-core";
const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".avif": "image/avif" };
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "/tmp/k.pem", "-out", "/tmp/c.pem", "-days", "2", "-subj", "/CN=localhost"], { stdio: "ignore" });
// A line the browser trusts, or it keeps nothing for the next visit.
const spki = createHash("sha256").update(new X509Certificate(readFileSync("/tmp/c.pem")).publicKey.export({ type: "spki", format: "der" })).digest("base64");
const serve = (dir) => new Promise((ok) => {
  const s = createSecureServer({ key: readFileSync("/tmp/k.pem"), cert: readFileSync("/tmp/c.pem") }, (q, a) => {
    const file = join(dir, normalize(new URL(q.url, "https://x").pathname).replace(/\/$/, "/index.html"));
    if (!existsSync(file)) return a.writeHead(404).end();
    // As GitHub Pages does once its ten minutes are over: the browser asks about each file, and keeps what's still the same.
    const etag = `"${statSync(file).size}-${dir.length}"`;
    if (q.headers["if-none-match"] === etag) return a.writeHead(304, { etag, "cache-control": "no-cache" }).end();
    a.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size, "cache-control": "no-cache", etag });
    createReadStream(file).pipe(a);
  }).listen(0, "127.0.0.1", () => ok(`https://localhost:${s.address().port}/`));
});

import { readdirSync } from "node:fs";
const [size, ...both] = process.argv.slice(2), dir = both[0].split(/=(.*)/)[1], spy = () => {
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
};
const processes = () => {
  const by = {};
  for (const p of readdirSync("/proc").filter((n) => /^\d+$/.test(n))) try {
    const s = readFileSync(`/proc/${p}/status`, "utf8"), c = readFileSync(`/proc/${p}/cmdline`, "utf8");
    if (!/^Name:\s*chrome/m.test(s)) continue;
    const kind = c.match(/--type=([\w-]+)/)?.[1] ?? "browser";
    by[kind] = (by[kind] ?? 0) + Math.round(Number(s.match(/RssAnon:\s*(\d+)/)?.[1] ?? 0) / 1000);
  } catch { /* it ended meanwhile */ }
  return by;
};
const soon = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("no answer")), ms))]);

const open = async (query, before, quick = false) => {
  const url = await serve(dir), browser = await playwright.chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", `--ignore-certificate-errors-spki-list=${spki}`] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on("pageerror", (e) => console.log(`${size} error: ${e.message}`));
  await page.addInitScript(spy);
  await page.addInitScript((quick) => {
    window.__n = 0;
    const P = WebGL2RenderingContext.prototype;
    let drew = false;
    // Quick: everything is sent to the card, and nothing drawn, so minutes hold as many pictures as a real card would draw.
    for (const k of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"]) { const d = P[k]; P[k] = function (...a) { drew = true; if (!quick) return d.apply(this, a); }; }
    const tick = () => { if (drew) window.__n++; drew = false; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }, quick);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(url + query, { waitUntil: "commit" });
  return { page, browser, cdp };
};
const wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
if (size === "phone") {
  // Does it grow? Ten minutes of flying about, at full speed.
  const { page, browser, cdp } = await open("", null, true), began = Date.now();
  await page.waitForFunction(() => document.body.dataset.sharp === "yes", null, { timeout: 200_000 });
  for (let k = 0; Date.now() - began < 12 * 60e3; k++) {
    await page.mouse.move(700, 500); await page.mouse.down();
    for (let i = 0; i < 20; i++) await page.mouse.move(700 + 25 * i * (k % 4 < 2 ? 1 : -1), 500 + 12 * i * (k % 2 ? 1 : -1));
    await page.mouse.up(); await page.mouse.wheel(0, k % 6 < 3 ? -600 : 600);
    if (k % 6 === 0) await page.evaluate((n) => document.querySelectorAll(".pin")[n]?.click(), (k / 6) % 6);
    if (k === 100) await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Drive")?.click());
    await wait(3);
    if (k % 8) continue;
    await cdp.send("HeapProfiler.collectGarbage");
    const got = await page.evaluate(() => { const v = canyon.view, r = v.renderer.info; return { n: __n, held: Object.fromEntries(Object.entries(held).map(([k, x]) => [k, Math.round(x)])), tiles: v.terrain.alive.size, geometries: r.memory.geometries, textures: r.memory.textures, programs: r.programs.length, nodes: document.querySelectorAll("*").length }; });
    const { metrics } = await cdp.send("Performance.getMetrics");
    console.log(`GROW ${Math.round((Date.now() - began) / 1000)} s heap ${Math.round(metrics.find((m) => m.name === "JSHeapUsedSize").value / 1e6)} MB ${JSON.stringify(got)} ${JSON.stringify(processes())}`);
  }
  await browser.close();
} else {
  // What would be quick enough with no card?
  for (const q of ["", "?quality=low&detail=simple&look=plain"]) {
    const { page, browser } = await open(q);
    await page.waitForFunction(() => document.body.dataset.sharp === "yes", null, { timeout: 400_000 });
    await wait(60);
    const time = async (what, change, arg) => {
      await page.evaluate(change, arg).catch((e) => console.log(e.message));
      await page.evaluate(() => { const v = canyon.view; v.pacing = () => {}; }).catch(() => {});
      await wait(12);
      const was = await page.evaluate(() => [__n, performance.now()]);
      await wait(30);
      const is = await page.evaluate(() => [__n, performance.now()]);
      const calls = await page.evaluate(() => { const i = canyon.view.renderer.info.render; return [i.calls, i.triangles]; });
      console.log(`LIGHT ${q || "usual"} | ${what}: ${(((is[1] - was[1]) / Math.max(1, is[0] - was[0])) / 1000).toFixed(2)} s a picture, ${calls}`);
    };
    await time("as it is", () => {});
    for (const s of [0.5, 0.33, 0.25]) await time(`sharpness ${s}`, (s) => { canyon.view.sharp = s; canyon.view.resize(); }, s);
    await time("and no shadows", () => { const v = canyon.view; v.renderer.shadowMap.autoUpdate = false; v.renderer.shadowMap.needsUpdate = false; v.sky.sun.castShadow = false; });
    for (const g of ["forest", "brush", "buildings", "terrain"]) await time(`and no ${g}`, (g) => { canyon.view[g].group.visible = false; const k = canyon.view[g].group; Object.defineProperty(k, "visible", { get: () => false, set() {} }); }, g);
    await time("and no sky", () => { canyon.view.sky.dome.visible = false; });
    await browser.close();
  }
}
process.exit(0);
