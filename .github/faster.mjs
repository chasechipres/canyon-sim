// Temporary: what each part costs the page, and how much it asks of the graphics card, for two builds on one machine.
// Usage: node .github/faster.mjs <phone|computer> name=url [name=url]
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import * as playwright from "playwright-core";
const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".avif": "image/avif" };
const serve = (dir) => new Promise((ok) => {
  const s = createServer((q, a) => {
    const file = join(dir, normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html"));
    if (!existsSync(file)) return a.writeHead(404).end();
    a.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size });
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
if (process.env.LOOK) {
  // The same places drawn for real by both, and how long each took. Slow without a graphics card, so small.
  const shots = {}, S = (e, n, up, te, tn, tup) => [e, n, up, te, tn, tup];
  const places = [["opening, clear", S(1450, 150, 330, 2650, 1450, 0), "clear", 15, 262], ["opening, snow at night", S(1450, 150, 330, 2650, 1450, 0), "snow", 23, 15], ["close to the ground, clear", S(2690, 1370, 28, 2800, 1465, 6), "clear", 9, 262], ["homes, snow by day", S(2920, 1000, 130, 2750, 1500, 10), "snow", 13, 15], ["low sun, high up", S(450, -1400, 1600, 2000, 1500, 0), "clear", 18, 262], ["car", null, "clear", 15, 262], ["car, snow at night", null, "snow", 23, 15], ["elk", "elk", "clear", 10, 262]];
  for (const b of builds) {
    const [name, dir] = b.split(/=(.*)/), url = await serve(dir), page = await (await browser.newContext(phone ? { viewport: { width: 390, height: 700 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { viewport: { width: 760, height: 430 } })).newPage();
    page.setDefaultTimeout(600_000);
    page.on("pageerror", (e) => console.log(`${name} crashed: ${e.message}`));
    page.on("console", (m) => /warn|error/.test(m.type()) && console.log(`${name} says: ${m.text().slice(0, 300)}`));
    await page.goto(`${url}?quality=${quality}`);
    await page.waitForFunction(() => window.canyon);
    await page.evaluate(() => { const { view } = window.canyon; view.onDetail = () => {}; });
    await page.waitForSelector("body[data-sharp=yes]", { state: "attached" });
    for (const [what, at, kind, hour, day] of places) try {
      const got = await page.evaluate(async ([at, kind, hour, day]) => {
        const { view, first, skies, explore, page } = window.canyon, S = first.meta.size_m, px = new Uint8Array(4), gl = view.renderer.getContext();
        delete document.body.dataset.sharp;
        view.hold(true);
        view.sharp = 1; view.resize();
        document.getElementById(`weather-${kind}`).click(); skies.set(hour, day); skies.finish();
        const spot = (e, n, up) => view.camera.position.clone().set(e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + up, S / 2 - n);
        const tick = view.onFrame;
        if (explore.drive?.on) explore.drive.end(true);
        if (Array.isArray(at)) for (let k = 0; k < 2; k++) { view.flyTo(spot(...at.slice(0, 3)), spot(...at.slice(3)), true); await view.arrive().catch(() => {}); }
        else if (at === "elk") {
          const w = await explore.animals(), herd = await w.find("elk");
          await view.terrain.under(...herd.home);
          const { from, to } = w.stand(herd), p = view.camera.position;
          for (let k = 0; k < 2; k++) { view.flyTo(p.clone().set(...from), p.clone().set(...to), true); await view.arrive().catch(() => {}); }
        } else {
          view.flyTo(spot(4215, 1735, 5), spot(4270, 1700, 3), true); await view.arrive().catch(() => {});
          await explore.getIn();
          for (let k = 0; k < 90; k++) explore.drive.tick(1 / 60);
          await view.arrive().catch(() => {});
        }
        if (view.flight) view.flight = null;
        const one = (dt) => { view.draw(dt); view.renderer.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
        view.onFrame = (dt) => { tick(dt); skies.finish(); };
        for (let k = 0; k < 6; k++) one(0.2);
        const ms = [];
        for (let k = 0; k < 7; k++) { const t = performance.now(); one(0.016); ms.push(performance.now() - t); }
        ms.sort((a, b) => a - b);
        view.time.value = 5; if (view.film) view.film.time = 5;
        view.draw(0.016);
        const png = view.canvas.toDataURL("image/png"), webp = view.canvas.toDataURL("image/webp", 0.82);
        view.onFrame = tick;
        return { ms: Math.round(ms[3]), png, webp };
      }, [at, kind, hour, day]);
      (shots[what] ??= {})[name] = got;
      console.log(`${name} ${size} picture, ${what}: ${got.ms} ms`);
    } catch (e) { console.log(`${name} ${size} ${what}: ${e.message}`); }
    await page.close();
  }
  const page = await browser.newPage();
  for (const [what, o] of Object.entries(shots)) if (o.old && o.new) {
    const off = await page.evaluate(async ([a, b]) => {
      const px = async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = Object.assign(document.createElement("canvas"), { width: i.width, height: i.height }), g = c.getContext("2d"); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; };
      const p = await px(a), q = await px(b);
      let sum = 0, big = 0;
      for (let k = 0; k < p.length; k += 4) { const d = (Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2])) / 3; sum += d; if (d > 24) big++; }
      return { mean: Math.round((sum / (p.length / 4)) * 100) / 100, wide: Math.round((big / (p.length / 4)) * 10000) / 100 };
    }, [o.old.png, o.new.png]);
    console.log(`${size} same picture? ${what}: ${off.mean} of 255 apart on average, ${off.wide}% of dots clearly different; ${o.old.ms} ms, now ${o.new.ms}`);
    for (const n of ["old", "new"]) console.log(`IMAGE ${size}|${what}|${n}|${o[n].webp}`);
  }
  await browser.close();
  process.exit(0);
}
/** The longest stretches the page was busy without a break, and who had the time. */
function stops({ nodes, samples, timeDeltas, startTime }, most = 5) {
  const by = new Map(nodes.map((n) => [n.id, n])), up = new Map();
  for (const n of nodes) for (const c of n.children ?? []) up.set(c, n.id);
  const idle = (id) => /^\((idle|program|root)\)$/.test(by.get(id).callFrame.functionName);
  const runs = []; let at = startTime, run = null;
  samples.forEach((id, k) => {
    at += timeDeltas[k];
    if (idle(id)) { if (run && at - run.last > 1500) { runs.push(run); run = null; } return; }
    run ??= { from: at, last: at, ids: [] };
    if (at - run.last > 4000 + timeDeltas[k]) { runs.push(run); run = { from: at, last: at, ids: [] }; }
    run.last = at; run.ids.push([id, timeDeltas[k + 1] ?? 0]);
  });
  if (run) runs.push(run);
  return runs.map((q) => ({ ms: Math.round((q.last - q.from) / 1000), q })).sort((a, b) => b.ms - a.ms).slice(0, most).filter((o) => o.ms > 25).map(({ ms, q }) => {
    const self = {}, all = {};
    for (const [id, d] of q.ids) { let first = true; const seen = new Set(); for (let k = id; k; k = up.get(k)) { const f = by.get(k).callFrame.functionName || "(unnamed)"; if (first) self[f] = (self[f] ?? 0) + d / 1000; first = false; if (!seen.has(f)) all[f] = (all[f] ?? 0) + d / 1000; seen.add(f); } }
    const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ");
    return `${ms} ms at ${Math.round((q.from - startTime) / 1000)}: itself ${top(self, 6)} | within ${top(all, 16)}`;
  });
}
const wanted = /^(opening the page|driving|flying.*|done|Getting ready.*)$/;
for (const b of process.env.USED ? [...builds, ...builds] : builds.slice(-1)) {
  const [name, dir] = b.split(/=(.*)/), url = await serve(dir), page = await (await browser.newContext(options)).newPage();
  page.on("pageerror", (e) => console.log(`${name} crashed: ${e.message}`));
  await page.addInitScript(spy);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
  const profile = () => cdp.send("Profiler.start"), told = async (what) => { const { profile: got } = await cdp.send("Profiler.stop"), self = {}; const names = new Map(got.nodes.map((n) => [n.id, n.callFrame.functionName || "(unnamed)"])); got.samples.forEach((id, k) => (self[names.get(id)] = (self[names.get(id)] ?? 0) + (got.timeDeltas[k + 1] ?? 0) / 1000)); console.log(`${name} ${size} all of it, ${what}: ${Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 45).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ")}`); for (const l of stops(got)) console.log(`${name} ${size} stop, ${what}: ${l}`); };
  try {
    if (!process.env.USED) {
    const t = Date.now();
    await profile();
    await page.goto(`${url}?speed&quality=${quality}`);
    await page.waitForSelector("body[data-sharp=yes]", { state: "attached", timeout: 240_000 });
    await told("opening");
    const ready = Date.now() - t, marks = await page.evaluate(() => ({ canyon: Math.round(performance.getEntriesByName("canyon")[0]?.startTime ?? 0), long: window.__long }));
    console.log(`${name} ${size} opening: first look ${marks.canyon} ms, all here ${ready} ms, freezes ${JSON.stringify((marks.long ?? []).filter(([, d]) => d > 80))}`);
    await page.waitForSelector("body[data-speed=done]", { state: "attached", timeout: 900_000 });
    const got = await page.evaluate(() => ({ s: window.speed, log: window.__log }));
    console.log(`${name} ${size} card work: ${JSON.stringify(got.log.filter(([k]) => wanted.test(k)))}`);
    for (const [k, v] of Object.entries(got.s.views)) console.log(`${name} ${size} standing, ${k}: page ${v.page}, draws ${v.draws}, triangles ${v.triangles}, shadows redrawn: ${JSON.stringify(v.redrawingShadows)}, without: ${JSON.stringify(Object.fromEntries(Object.entries(v.without).map(([a, x]) => [a, [x[1], x[3], x[4]]])))}`);
    for (const [k, v] of Object.entries(got.s.runs)) console.log(`${name} ${size} moving, ${k}: ${JSON.stringify(v)}`);
    console.log(`${name} ${size} wrong: ${JSON.stringify(got.s.wrong)} memory ${JSON.stringify(got.s.memory)}`);
    continue;
    }
    // As it's used: no test, the app's own loop. Snow at night, then into the car.
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${url}?quality=${quality}`);
    await page.waitForSelector("body[data-sharp=yes]", { state: "attached", timeout: 240_000 });
    await profile();
    const snowy = await page.evaluate(async () => {
      const { view, explore, skies } = window.canyon, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), c = window.__c;
      delete document.body.dataset.sharp;
      const gaps = [], took = []; let last = 0, on = true;
      const draw = view.draw; view.draw = function (dt) { const t = performance.now(); draw.call(this, dt); took.push(performance.now() - t); };
      const tick = (t) => { if (last) gaps.push(t - last); last = t; if (on) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      const known = new Set(view.renderer.info.programs.map((p) => p.cacheKey)), had = new Set(known);
      const fresh = () => { const now = view.renderer.info.programs.map((p) => p.cacheKey), out = now.filter((k) => !had.has(k)).map((k) => (known.has(k) ? "again " : "") + k.replace(/#[^]*\n/g, "").split(",").filter((x) => /[a-z]{3}/.test(x)).join(",").slice(0, 60)); had.clear(); for (const k of now) { had.add(k); known.add(k); } return out; };
      const sum = (what, from) => { const g = gaps.splice(0).sort((a, b) => a - b), at = (k) => Math.round(g[Math.min(g.length - 1, Math.floor(k * g.length))]); const own = took.splice(0).sort((a, b) => a - b); return { what, page: [0.5, 0.95, 0.99].map((k) => Math.round(own[Math.floor(k * own.length)] * 10) / 10), made: fresh(), pictures: g.length, usual: at(0.5), slow5: at(0.95), slow1: at(0.99), worst: at(1), over34: g.filter((x) => x > 34).length, ...Object.fromEntries(["shades", "links", "bufMB", "texMB", "shadeTris", "tris"].map((k) => [k, Math.round(c[k] - from[k])])) }; };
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
    await told("as used");
    for (const o of snowy) console.log(`${name} ${size} as used, ${JSON.stringify(o)}`);
  } catch (e) { console.log(`${name} ${size}: ${e.message}`); } finally { await page.close(); }
}
await browser.close();
process.exit(0);
