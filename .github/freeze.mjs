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
const [size, ...both] = process.argv.slice(2), builds = [both[size === "old" ? 0 : 1]], spy = () => {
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
const MIN = Number(process.env.MINUTES ?? 3);
for (const b of builds) for (const look of [""]) {
  const [name, dir] = b.split(/=(.*)/), url = await serve(dir), who = `${name}${look}`;
  const browser = await playwright.chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", `--ignore-certificate-errors-spki-list=${spki}`] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  let dead = "";
  page.on("crash", () => (dead = "the page crashed"));
  browser.on("disconnected", () => (dead ||= "the browser went"));
  page.on("pageerror", (e) => console.log(`${who} error: ${e.message}`));
  page.on("console", (m) => /error|warn/.test(m.type()) && console.log(`${who} says: ${m.text().slice(0, 200)}`));
  await page.addInitScript(spy);
  await page.addInitScript(() => {
    const seen = (window.__seen = { pictures: 0, words: [], at: {} }), P = WebGL2RenderingContext.prototype, d = P.drawElements;
    let drew = false;
    P.drawElements = function (...a) { drew = true; return d.apply(this, a); };
    const tick = () => {
      if (drew) { seen.pictures++; drew = false; }
      const s = document.querySelector("#loading"), a = document.querySelector("#arriving"), h = document.querySelector(".hint:not([hidden])")?.textContent;
      const now = `${s?.className || "full"}${a ? ` sign:${a.className || "up"}` : ""}`;
      seen.at[now] ??= Math.round(performance.now() / 100) / 10;
      if (h && seen.words.at(-1)?.[1] !== h) seen.words.push([Math.round(performance.now() / 1000), h]);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const began = Date.now(), out = [];
  await page.goto(url + look, { waitUntil: "commit" }).catch((e) => console.log(e.message));
  let was = 0, last = began;
  for (let k = 0; !dead && Date.now() - began < 2 * MIN * 60e3; k++) {
    const moving = Date.now() - began > MIN * 60e3;
    if (moving) { // as a hand would: drag, zoom, and now and then down to a pin
      await soon((async () => {
        await page.mouse.move(700, 500); await page.mouse.down();
        for (let i = 0; i < 12; i++) await page.mouse.move(700 + 25 * i * (k % 2 ? 1 : -1), 500 + 8 * i);
        await page.mouse.up(); await page.mouse.wheel(0, k % 6 < 3 ? -500 : 500);
        if (k % 5 === 0) await page.evaluate((n) => document.querySelectorAll(".pin")[n % 3]?.click(), k);
      })(), 60_000).catch((e) => console.log(`${who} moving: ${e.message}`));
    }
    await new Promise((ok) => setTimeout(ok, 10_000));
    const t = Date.now();
    try {
      const got = await soon(page.evaluate(() => {
        const v = window.canyon?.view, r = v?.renderer?.info;
        return { pictures: window.__seen.pictures, held: Object.fromEntries(Object.entries(window.held).map(([k, x]) => [k, Math.round(x)])), tiles: v?.terrain.alive.size, geometries: r?.memory.geometries, textures: r?.memory.textures, programs: r?.programs?.length, sharp: v?.sharp, film: v?.filmed, detail: v?.detail, settled: v?.settled };
      }), 60_000), answer = Date.now() - t;
      const { metrics } = await soon(cdp.send("Performance.getMetrics"), 60_000), heap = metrics.find((m) => m.name === "JSHeapUsedSize").value;
      const { pictures, held, ...rest } = got, h = held;
      console.log(`${who} ${Math.round((Date.now() - began) / 1000)} s${moving ? " moving" : ""}: ${((pictures - was) / ((Date.now() - last) / 1000)).toFixed(1)} a second, answers in ${answer} ms, heap ${Math.round(heap / 1e6)} MB, card ${h.textures}+${h.surfaces}+${h.shapes}, pictures ${h.pictures}, processes ${JSON.stringify(processes())}, ${JSON.stringify(rest)}`);
      was = pictures; last = Date.now();
    } catch (e) { console.log(`${who} ${Math.round((Date.now() - began) / 1000)} s: ${dead || e.message}, processes ${JSON.stringify(processes())}`); }
  }
  if (!dead) for (let k = 0; k < 3; k++) {
    const t = Date.now(), was = await page.evaluate(() => document.querySelector("#weather").getAttribute("aria-expanded"));
    await page.mouse.click(95, 91);
    await page.waitForFunction((w) => document.querySelector("#weather").getAttribute("aria-expanded") !== w, was, { timeout: 120_000 }).then(() => console.log(`${who} PRESS answered in ${((Date.now() - t) / 1000).toFixed(1)} s`), (e) => console.log(`${who} PRESS ${e.message}`));
  }
  console.log(`${who} END after ${Math.round((Date.now() - began) / 1000)} s: ${dead || "still up"}`);
  if (!dead) {
    console.log(`${who} SAW ${await soon(page.evaluate(() => JSON.stringify(window.__seen)), 60_000).catch((e) => e.message)}`);
    await soon(page.screenshot({ type: "jpeg", quality: 60, timeout: 120_000 }), 120_000).then((b) => console.log(`IMAGE computer|end${look.slice(1)}|${name}|data:image/jpeg;base64,${b.toString("base64")}`), (e) => console.log(e.message));
  }
  await soon(browser.close(), 30_000).catch(() => {});
}
process.exit(0);
