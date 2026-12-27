// Temporary: what each part costs the page, and how much it asks of the graphics card, for two builds on one machine.
// Usage: node .github/faster.mjs <phone|computer> name=url [name=url]
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import * as playwright from "playwright-core";
const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".avif": "image/avif" };
const serve = (dir) => new Promise((ok) => {
  const s = createServer((q, a) => {
    const file = join(dir, normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html"));
    if (!existsSync(file)) return a.writeHead(404).end();
    a.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(a);
  }).listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${s.address().port}/`));
});
const [size, ...builds] = process.argv.slice(2), phone = size === "phone", quality = phone ? "low" : "high";
const spy = () => {
  const P = WebGL2RenderingContext.prototype, c = (window.__c = { draws: 0, tris: 0, shadeDraws: 0, shadeTris: 0, shades: 0, bufMB: 0, texMB: 0, pics: 0, links: 0, late: 0, frames: 0 });
  window.__skip = !location.search.includes("really");
  const tri = (mode, n) => (mode === 4 ? n / 3 : 0);
  const hook = (name, count) => { const was = P[name]; P[name] = function (...a) { const [d, t] = count(a); if (window.__shade) { c.shadeDraws += d; c.shadeTris += t; } else { c.draws += d; c.tris += t; } if (!window.__skip) return was.apply(this, a); }; };
  hook("drawElements", (a) => [1, tri(a[0], a[1])]);
  hook("drawArrays", (a) => [1, tri(a[0], a[2])]);
  hook("drawElementsInstanced", (a) => [1, tri(a[0], a[1]) * a[4]]);
  hook("drawArraysInstanced", (a) => [1, tri(a[0], a[2]) * a[3]]);
  for (const n of ["clear", "clearBufferfv", "clearBufferiv", "clearBufferfi", "blitFramebuffer", "generateMipmap"]) { const was = P[n]; P[n] = function (...a) { if (!window.__skip) return was.apply(this, a); }; }
  const size = (d, off, len) => (typeof d === "number" ? 0 : d ? (len ? len * (d.BYTES_PER_ELEMENT ?? 1) : d.byteLength - (off ?? 0) * (d.BYTES_PER_ELEMENT ?? 1)) : 0) / 1e6;
  for (const n of ["bufferData", "bufferSubData"]) { const was = P[n]; P[n] = function (...a) { c.bufMB += n === "bufferData" ? size(a[1], a[3], a[4]) : size(a[2], a[3], a[4]); return was.apply(this, a); }; }
  for (const n of ["texSubImage2D", "texImage2D", "texSubImage3D", "texImage3D"]) { const was = P[n]; P[n] = function (...a) { const s = a[a.length - 1]; c.pics++; c.texMB += s?.byteLength ? s.byteLength / 1e6 : s?.width ? (s.width * s.height * 4) / 1e6 : 0; return was.apply(this, a); }; }
  const link = P.linkProgram; P.linkProgram = function (...a) { c.links++; return link.apply(this, a); };
  window.__log = [];
  let last = "", from = { ...c };
  const note = (now) => { if (last) window.__log.push([last, Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Math.round((v - from[k]) * 10) / 10]))]); last = now; from = { ...c }; };
  setInterval(() => {
    const v = window.canyon?.view, r = v?.renderer;
    if (r && !r.shadowMap.__mine) {
      const was = r.shadowMap.render;
      r.shadowMap.__mine = true;
      r.shadowMap.render = function (lights, ...a) { c.frames++; for (const l of lights) if (l.shadow?.needsUpdate) c.shades++; window.__shade = true; try { return was.call(this, lights, ...a); } finally { window.__shade = false; } };
    }
    const t = document.body?.dataset.speed === "done" ? "done" : (document.querySelector("#speed p")?.textContent ?? "").replace(/^Part \d of 7: |\. Keep.*$/g, "") || "opening the page";
    if (t !== last) note(t);
  }, 100);
  new PerformanceObserver((l) => (window.__long ??= []).push(...l.getEntries().map((e) => [Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: "longtask", buffered: true });
};
const browser = await playwright.chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"] });
const options = phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1600, height: 900 } };
const wanted = /^(opening the page|driving|flying.*|done|Getting ready.*)$/;
for (const b of builds) {
  const [name, dir] = b.split(/=(.*)/), url = await serve(dir), page = await (await browser.newContext(options)).newPage();
  page.on("pageerror", (e) => console.log(`${name} crashed: ${e.message}`));
  await page.addInitScript(spy);
  try {
    const t = Date.now();
    await page.goto(`${url}?speed&quality=${quality}`);
    await page.waitForSelector("body[data-sharp=yes]", { state: "attached", timeout: 240_000 });
    const ready = Date.now() - t, marks = await page.evaluate(() => ({ canyon: Math.round(performance.getEntriesByName("canyon")[0]?.startTime ?? 0), long: window.__long }));
    console.log(`${name} ${size} opening: first look ${marks.canyon} ms, all here ${ready} ms, freezes ${JSON.stringify((marks.long ?? []).filter(([, d]) => d > 80))}`);
    await page.waitForSelector("body[data-speed=done]", { state: "attached", timeout: 900_000 });
    const got = await page.evaluate(() => ({ s: window.speed, log: window.__log }));
    console.log(`${name} ${size} card work: ${JSON.stringify(got.log.filter(([k]) => wanted.test(k)))}`);
    for (const [k, v] of Object.entries(got.s.views)) console.log(`${name} ${size} standing, ${k}: page ${v.page}, draws ${v.draws}, triangles ${v.triangles}, shadows redrawn: ${JSON.stringify(v.redrawingShadows)}, without: ${JSON.stringify(Object.fromEntries(Object.entries(v.without).map(([a, x]) => [a, [x[1], x[3], x[4]]])))}`);
    for (const [k, v] of Object.entries(got.s.runs)) console.log(`${name} ${size} moving, ${k}: ${JSON.stringify(v)}`);
    console.log(`${name} ${size} wrong: ${JSON.stringify(got.s.wrong)} memory ${JSON.stringify(got.s.memory)}`);
    // As it's used: no test, the app's own loop. Snow at night, then into the car.
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${url}?quality=${quality}`);
    await page.waitForSelector("body[data-sharp=yes]", { state: "attached", timeout: 240_000 });
    const snowy = await page.evaluate(async () => {
      const { view, explore, skies } = window.canyon, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), c = window.__c;
      delete document.body.dataset.sharp;
      const gaps = []; let last = 0, on = true;
      const tick = (t) => { if (last) gaps.push(t - last); last = t; if (on) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      const sum = (what, from) => { const g = gaps.splice(0).sort((a, b) => a - b), at = (k) => Math.round(g[Math.min(g.length - 1, Math.floor(k * g.length))]); return { what, pictures: g.length, usual: at(0.5), slow5: at(0.95), slow1: at(0.99), worst: at(1), over34: g.filter((x) => x > 34).length, ...Object.fromEntries(["shades", "links", "bufMB", "texMB", "shadeTris", "tris"].map((k) => [k, Math.round(c[k] - from[k])])) }; };
      const out = [];
      let from = { ...c };
      await wait(5000); out.push(sum("opening view", from)); from = { ...c };
      document.getElementById("weather-snow").click(); skies.set(23, 15);
      await wait(6000); out.push(sum("snow at night comes on", from)); from = { ...c };
      document.getElementById("drive").click();
      await wait(8000); out.push(sum("getting in the car", from)); from = { ...c };
      if (!explore.drive?.on) return [...out, "didn't get in"];
      explore.drive.thumb.go = true;
      const right = setInterval(() => explore.drive.car.rough && explore.drive.right(), 200);
      await wait(20000); out.push(sum("driving in snow at night", from)); from = { ...c };
      clearInterval(right);
      explore.drive.end(true); document.getElementById("weather-clear").click(); skies.set(13, 260);
      const herd = await explore.animals().then((w) => w.find("elk")), { from: a, to } = explore.wild.stand(herd), p = view.camera.position;
      view.flyTo(p.clone().set(...a), p.clone().set(...to));
      await wait(9000); out.push(sum("flying to elk by day", from));
      on = false;
      return out;
    });
    for (const o of snowy) console.log(`${name} ${size} as used, ${JSON.stringify(o)}`);
  } catch (e) { console.log(`${name} ${size}: ${e.message}`); }
  await page.close();
}
await browser.close();
process.exit(0);
