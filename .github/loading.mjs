// Temporary: how the first seconds go, for two builds on one machine. The page's own work, with the drawing itself skipped.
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
const [size, ...builds] = process.argv.slice(2), phone = size === "phone", quality = phone ? "low" : "high";
const spy = () => {
  const P = WebGL2RenderingContext.prototype, c = (window.__c = { draws: 0, links: 0 });
  for (const n of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"]) P[n] = function () { c.draws++; };
  for (const n of ["clear", "clearBufferfv", "clearBufferiv", "clearBufferfi", "blitFramebuffer", "generateMipmap"]) P[n] = function () {};
  for (const n of ["draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect"]) if (window.GPURenderPassEncoder?.prototype[n]) GPURenderPassEncoder.prototype[n] = function () { c.draws++; };
  // Wiping a picture clean costs a graphics card nothing, and the processor a lot.
  if (window.GPUCommandEncoder) {
    const E = GPUCommandEncoder.prototype, was = E.beginRenderPass;
    E.beginRenderPass = function (d) {
      const depth = d.depthStencilAttachment;
      return was.call(this, { ...d, colorAttachments: [...d.colorAttachments].map((a) => a && { ...a, loadOp: "load" }), ...(depth && { depthStencilAttachment: { ...depth, ...(depth.depthLoadOp && { depthLoadOp: "load" }), ...(depth.stencilLoadOp && { stencilLoadOp: "load" }) } }) });
    };
  }
  const link = P.linkProgram; P.linkProgram = function (...a) { c.links++; return link.apply(this, a); };
  // Between pictures that were really drawn, not between the browser's chances to.
  { const P = CSSStyleDeclaration.prototype, set = P.setProperty; window.__n = 0; P.setProperty = function (k, ...a) { if (k === "--lit") { window.__n++; (window.__lit ??= []).push([Math.round(performance.now()), +a[0]]); } return set.call(this, k, ...a); }; }
  const at = (window.__pictures = []), marks = (window.__marks = {}); let was = 0;
  const tick = (t) => {
    if (c.draws !== was) { was = c.draws; at.push(performance.now()); }
    const b = document.body, v = window.canyon?.view;
    if (b?.dataset.sharp && !marks.sharp) { marks.sharp = performance.now(); marks.links = c.links; }
    if (v && !marks.first) marks.first = performance.getEntriesByName("canyon")[0]?.startTime;
    if (marks.sharp && !marks.settled && v.terrain.settled && v.forest.settled && v.buildings.settled && !v.brush.behind) marks.settled = performance.now();
    if (v?.turf && !marks.worn) marks.worn = performance.now();
    const old = window.__old, sign = document.querySelector(old ? "#arriving" : "#loading");
    if (marks.first && !marks.signGone && marks.sharp && (!sign || sign.classList.contains("done"))) {
      marks.signGone = performance.now();
      // Then somebody drags it about for 3 seconds, and flies down to a pin.
      const g = v.controls, W = innerWidth, H = innerHeight, from = marks.signGone;
      g.hold(W / 2, H / 2);
      const go = () => {
        const s = (performance.now() - from) / 1000;
        if (s < 3) { g.drag({ x: W / 2 + W * 0.4 * Math.sin(s * 2), y: H / 2 + H * 0.25 * Math.sin(s * 1.3) }); requestAnimationFrame(go); }
        else { g.letGo?.(); g.release?.(); g.stop?.(); document.querySelectorAll(".pin")[1].click(); }
      };
      requestAnimationFrame(go);
    }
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
const browser = await playwright.chromium.launch({ channel: "chrome", args: [...(process.env.GPU ? ["--enable-features=Vulkan", "--use-vulkan=swiftshader", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"] : []), "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog", `--ignore-certificate-errors-spki-list=${spki}`] });
const options = phone ? { viewport: { width: 390, height: 664 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1600, height: 900 } };
const urls = {};
for (const b of builds) { const [n, d] = b.split(/=(.*)/); urls[n] = (await serve(d)) + (process.env.GPU ? "webgpu/" : ""); }
const plain = () => { const f = window.fetch; window.fetch = (u, o) => String(u).startsWith("https://api.open-meteo.com/") ? Promise.resolve(new Response(window.__snow, { headers: { "content-type": "application/json" } })) : f(u, o); };
const median = (l) => l.sort((a, b) => a - b)[l.length >> 1], all = {};
for (let round = 0; round < 3; round++) for (const [name, url] of Object.entries(urls)) {
  const context = await browser.newContext(options);
  await context.addInitScript(spy);
  await context.addInitScript(`window.__snow = ${JSON.stringify(snow())}; window.__old = ${name === "old"}; (${plain})()`);
  // Without a graphics card, putting the page together for each turn of the ring costs as much as a big picture.
  await context.addInitScript(() => addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = "*, ::before, ::after { transition: none !important; animation: none !important; }"; document.head.append(s); }));
  for (const visit of ["first", "repeat"]) {
    const page = await context.newPage();
    page.on("pageerror", (e) => console.log(`${name} crashed: ${e.message}`));
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 40, downloadThroughput: 5e6, uploadThroughput: 1e6 }); // 40 Mbit/s, as good wifi or 5G
    if (round === 2) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 500 }); await cdp.send("Profiler.start"); }
    try {
      await page.goto(`${url}?quality=${quality}`);
      await page.waitForFunction(() => window.__marks.signGone, null, { timeout: 120_000 });
      await page.waitForTimeout(8000);
      const profile = round === 2 && (await cdp.send("Profiler.stop")).profile;
      const got = await page.evaluate(() => {
        const m = window.__marks, p = window.__pictures, gaps = p.slice(1).map((t, k) => [p[k], t - p[k]]), r = Math.round;
        const part = (a, b) => { const g = gaps.filter(([t]) => t >= a && t < b).map((x) => x[1]); return `${g.length} pictures, ${g.filter((x) => x > 50).length} over 50 ms, worst ${r(Math.max(0, ...g))}`; };
        const files = performance.getEntriesByType("resource").map((e) => [r(e.startTime), r(e.responseEnd), Math.round(e.encodedBodySize / 1024), e.name.split("/").slice(-2).join("/").slice(0, 34)]).sort((a, b) => a[0] - b[0]);
        return { first: r(m.first), worn: r(m.worn), sharp: r(m.sharp), settled: r(m.settled), open: r(m.signGone), files_: window.__n - 2, lit: JSON.stringify((window.__lit ?? []).filter((_, k) => k % 15 === 0)), drag: part(m.signGone, m.signGone + 3000), fly: part(m.signGone + 3000, m.signGone + 8000), files };
      });
      const { files, ...rest } = got;
      (all[`${name} ${visit}`] ??= []).push(got);
      console.log(`${name} ${size} ${visit} ${round}: ${JSON.stringify(rest)}`);
      if (round === 0) console.log(`${name} ${visit} files: ${files.map((f) => f.join(" ")).join(" | ")}`);
      if (profile) for (const l of stops(profile, 12)) console.log(`${name} ${size} ${visit} stop: ${l}`);
    } catch (e) { console.log(`${name} ${size} ${visit} ${round}: ${e.message}`); }
    await page.close();
  }
  await context.close();
}
for (const [k, l] of Object.entries(all)) console.log(`MEDIAN ${size} ${k}: first look ${median(l.map((x) => x.first))}, open ${median(l.map((x) => x.open))}`);
if (process.env.GPU) process.exit(0);
// When something fails or hangs, the sign still goes.
for (const [what, on, how] of [["the detailed models fail", "**/models/**", (r) => r.abort()], ["a tree model hangs", "**/oak.glb", () => {}], ["every finer piece of ground fails", /ground\/[2-9]-/, (r) => r.abort()]]) {
  const page = await (await browser.newContext(options)).newPage();
  let hit = 0;
  await page.addInitScript(spy);
  await page.addInitScript("window.__old = false");
  await page.route(on, (r) => { hit++; return how(r); });
  const t = Date.now();
  await page.goto(`${urls.new}?quality=${quality}`);
  await page.waitForFunction(() => window.__marks.first, null, { timeout: 60_000 });
  const gone = await page.waitForFunction(() => document.querySelector("#loading").classList.contains("done"), null, { timeout: 90_000 }).then(() => true, () => false);
  console.log(`new ${size} when ${what} (${hit} files): the sign ${gone ? `went after ${((Date.now() - t) / 1000).toFixed(1)} s, saying: ${await page.locator(".hint").innerText()}` : "STAYED"}`);
  await page.close();
}
await browser.close();
process.exit(0);
