// Temporary: how the first seconds go, for two builds on one machine. The page's own work, with the drawing itself skipped.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import * as playwright from "playwright-core";
const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".avif": "image/avif" };
const serve = (dir) => new Promise((ok) => {
  const s = createServer((q, a) => {
    const file = join(dir, normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html"));
    if (!existsSync(file)) return a.writeHead(404).end();
    a.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size, "cache-control": "no-store" });
    createReadStream(file).pipe(a);
  }).listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${s.address().port}/`));
});
const [size, ...builds] = process.argv.slice(2), phone = size === "phone", quality = phone ? "low" : "high";
const spy = () => {
  const P = WebGL2RenderingContext.prototype, c = (window.__c = { draws: 0, links: 0 });
  for (const n of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"]) P[n] = function () { c.draws++; };
  for (const n of ["clear", "clearBufferfv", "clearBufferiv", "clearBufferfi", "blitFramebuffer", "generateMipmap"]) P[n] = function () {};
  const link = P.linkProgram; P.linkProgram = function (...a) { c.links++; return link.apply(this, a); };
  // Between pictures that were really drawn, not between the browser's chances to.
  const at = (window.__pictures = []), marks = (window.__marks = {}); let was = 0;
  const tick = (t) => {
    if (c.draws !== was) { was = c.draws; at.push(performance.now()); }
    const b = document.body, v = window.canyon?.view;
    if (b?.dataset.sharp && !marks.sharp) { marks.sharp = performance.now(); marks.links = c.links; }
    if (v && !marks.first) marks.first = performance.getEntriesByName("canyon")[0]?.startTime;
    if (marks.sharp && !marks.settled && v.terrain.settled && v.forest.settled && v.buildings.settled && !v.brush.behind) marks.settled = performance.now();
    const sign = document.querySelector("#arriving");
    if (sign && marks.first && !marks.sign) marks.sign = performance.now();
    if (marks.sign && !marks.signGone && (!sign || sign.className === "done")) marks.signGone = performance.now();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
function stops({ nodes, samples, timeDeltas, startTime }, most) {
  const by = new Map(nodes.map((n) => [n.id, n])), up = new Map();
  for (const n of nodes) for (const c of n.children ?? []) up.set(c, n.id);
  const idle = (id) => /^\((idle|program|root)\)$/.test(by.get(id).callFrame.functionName), runs = [];
  let at = startTime, run = null;
  samples.forEach((id, k) => {
    at += timeDeltas[k];
    if (idle(id)) { if (run && at - run.last > 1500) { runs.push(run); run = null; } return; }
    run ??= { from: at, last: at, ids: [] };
    if (at - run.last > 4000 + timeDeltas[k]) { runs.push(run); run = { from: at, last: at, ids: [] }; }
    run.last = at; run.ids.push([id, timeDeltas[k + 1] ?? 0]);
  });
  if (run) runs.push(run);
  return runs.map((q) => ({ ms: Math.round((q.last - q.from) / 1000), q })).sort((a, b) => b.ms - a.ms).slice(0, most).map(({ ms, q }) => {
    const self = {}, all = {};
    for (const [id, d] of q.ids) { let first = true; const seen = new Set(); for (let k = id; k; k = up.get(k)) { const f = by.get(k).callFrame.functionName || "(unnamed)"; if (first) self[f] = (self[f] ?? 0) + d / 1000; first = false; if (!seen.has(f)) all[f] = (all[f] ?? 0) + d / 1000; seen.add(f); } }
    const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ");
    return `${ms} ms at ${Math.round((q.from - startTime) / 1000)}: itself ${top(self, 7)} | within ${top(all, 22)}`;
  });
}
const snow = () => {
  const from = Math.floor(Date.now() / 864e5) * 864e5 - 864e5, time = Array.from({ length: 72 }, (_, k) => new Date(from + k * 36e5).toISOString().slice(0, 16));
  const v = { temperature_2m: -4, precipitation: 0, snowfall: 0, snow_depth: 0.3, weather_code: 3, cloud_cover: 75, cloud_cover_low: 60, cloud_cover_mid: 60, cloud_cover_high: 0, visibility: 40000, wind_speed_10m: 3, wind_direction_10m: 250, relative_humidity_2m: 70 };
  return JSON.stringify({ hourly: { time, ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, time.map(() => x)])) } });
};
const browser = await playwright.chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"] });
const options = phone ? { viewport: { width: 390, height: 664 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1600, height: 900 } };
const urls = {};
for (const b of builds) { const [n, d] = b.split(/=(.*)/); urls[n] = await serve(d); }
for (let round = 0; round < 4; round++) for (const [name, url] of Object.entries(urls)) {
  const context = await browser.newContext(options), page = await context.newPage();
  page.on("pageerror", (e) => console.log(`${name} crashed: ${e.message}`));
  await page.route("https://api.open-meteo.com/**", (r) => r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: snow() }));
  await page.addInitScript(spy);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 40, downloadThroughput: 5e6, uploadThroughput: 1e6 }); // 40 Mbit/s, as good wifi or 5G
  await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 500 }); await cdp.send("Profiler.start");
  try {
    // Without a graphics card, putting the page together for each turn of the ring costs as much as a big picture.
    if (round % 2) await page.addInitScript(() => addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = "*, ::before, ::after { transition: none !important; animation: none !important; }"; document.head.append(s); }));
    await page.goto(`${url}?quality=${quality}`);
    await page.waitForFunction(() => window.__marks.settled, null, { timeout: 120_000 });
    await page.waitForTimeout(2500);
    const { profile } = await cdp.send("Profiler.stop");
    const got = await page.evaluate(() => {
      const m = window.__marks, p = window.__pictures, gaps = p.slice(1).map((t, k) => [p[k], t - p[k]]), from = m.first, till = m.settled, r = Math.round;
      const part = (a, b) => { const g = gaps.filter(([t]) => t >= a - 20 && t < b); return { pictures: g.length, over50: g.filter((x) => x[1] > 50).length, over100: g.filter((x) => x[1] > 100).length, still: r(g.reduce((s, x) => s + Math.max(0, x[1] - 34), 0)), worst: r(Math.max(0, ...g.map((x) => x[1]))) }; };
      return { first: r(m.first), sharp: r(m.sharp), settled: r(m.settled), sign: m.sign && r(m.sign), signGone: m.signGone && r(m.signGone), linksBySharp: m.links, beforeSettled: part(from, till), afterSign: m.signGone && part(m.signGone, 1e9), after: part(till, 1e9), long: gaps.filter(([t, g]) => g > 60 && t >= from - 20).map(([t, g]) => [r(t), r(g)]) };
    });
    console.log(`${name} ${size} ${round}${round % 2 ? " (ring still)" : ""}: ${JSON.stringify(got)}`);
    if (round === 3) for (const l of stops(profile, 9)) console.log(`${name} ${size} stop: ${l}`);
  } catch (e) { console.log(`${name} ${size} ${round}: ${e.message}`); }
  await context.close();
}
// When something fails or hangs, the sign still goes.
for (const [what, on, how] of [["the detailed models fail", "**/models/**", (r) => r.abort()], ["the hills hang", "**/around*", () => {}], ["every finer piece of ground fails", /ground\/[2-9]-/, (r) => r.abort()]]) {
  const page = await (await browser.newContext(options)).newPage();
  let hit = 0;
  await page.addInitScript(spy);
  await page.route(on, (r) => { hit++; return how(r); });
  const t = Date.now();
  await page.goto(`${urls.new}?quality=${quality}`);
  await page.waitForFunction(() => window.__marks.first, null, { timeout: 60_000 });
  const gone = await page.waitForFunction(() => window.__marks.signGone, null, { timeout: 90_000 }).then(() => true, () => false);
  console.log(`new ${size} when ${what} (${hit} files): the sign ${gone ? `went after ${((Date.now() - t) / 1000).toFixed(1)} s` : "STAYED"}`);
  await page.close();
}
await browser.close();
process.exit(0);
