// Temporary: pictures of the loading screen from the real build, in both versions. Usage: node .github/sign.mjs <phone|computer> <built site> <out>
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import * as playwright from "playwright-core";
const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".avif": "image/avif" };
const [size, dir, out] = process.argv.slice(2), phone = size === "phone";
const s = createServer((q, a) => {
  const file = join(dir, normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html"));
  if (!existsSync(file) || !statSync(file).isFile()) return a.writeHead(404).end();
  a.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size });
  createReadStream(file).pipe(a);
}).listen(4180, "127.0.0.1");
const options = phone ? { viewport: { width: 390, height: 720 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } };
const args = ["--no-sandbox", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"];
{ // Safari's engine: the drawing itself, before there's a canyon.
  const browser = await playwright.webkit.launch(), page = await (await browser.newContext(options)).newPage();
  await page.route(/\/(data|assets\/.*\.js)/, (r) => r.abort());
  await page.goto("http://127.0.0.1:4180/");
  await page.waitForSelector("#loading .words");
  await page.evaluate(() => document.getElementById("loading").style.setProperty("--lit", 0.6));
  await page.waitForTimeout(1500);
  console.log(`IMAGE ${size}|safari|lit|data:image/jpeg;base64,${(await page.screenshot({ type: "jpeg", quality: 86 })).toString("base64")}`);
  await browser.close();
}
for (const [name, path] of [["webgl", ""], ["webgpu", "webgpu/"]]) {
  const browser = await playwright.chromium.launch({ channel: "chrome", args }), page = await (await browser.newContext(options)).newPage();
  page.setDefaultTimeout(600_000);
  page.on("pageerror", (e) => console.log(`${name} crashed: ${e.message}`));
  await page.addInitScript(() => { const P = CSSStyleDeclaration.prototype, was = P.setProperty; window.__n = 0; P.setProperty = function (k, ...a) { if (k === "--lit") window.__n++; return was.call(this, k, ...a); }; });
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => {
    const sign = document.getElementById("loading"), seen = (window.__lit = []);
    new MutationObserver(() => seen.push([Math.round(performance.now()), sign.style.getPropertyValue("--lit"), sign.className])).observe(sign, { attributes: true });
  }));
  const shot = async (n) => console.log(`IMAGE ${size}|${name}|${n}|data:image/jpeg;base64,${(await page.screenshot({ type: "jpeg", quality: 86 })).toString("base64")}`);
  await page.goto(`http://127.0.0.1:4180/${path}?quality=${phone ? "low" : "high"}`, { waitUntil: "commit" });
  await page.waitForSelector("#loading .words");
  await shot("first");
  await page.waitForSelector("#loading.done", { state: "attached" });
  const lit = await page.evaluate(() => window.__lit), before = lit.filter(([, , c]) => !/done/.test(c)).at(-1);
  console.log(`SIGN ${size} ${name}: ${await page.evaluate(() => window.__n - 2)} files, ${lit.length} changes, ${before?.[1]} before it opened, opens at ${lit.find(([, , c]) => /done/.test(c))?.[0]} ms`);
  console.log(`FILES ${await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => /\/(data|models)\//.test(e.name)).length)}`);
  await page.evaluate(async () => {
    const { view, first } = window.canyon, half = first.meta.size_m / 2, [e, n, up, te, tn, tup] = innerWidth < innerHeight ? [1560, 60, 470, 2620, 1330, -90] : [1450, 150, 330, 2650, 1450, 0];
    view.hold(true);
    view.pacing = () => {};
    const at = (x, y, z) => view.camera.position.clone().set(x - half, view.terrain.heightAt(x - half, half - y) + z, half - y);
    view.flyTo(at(e, n, up), at(te, tn, tup), true);
    view.drift.still();
    await view.arrive();
    for (let k = 0; k < 3; k++) { view.still(); await view.renderer.made?.(); }
    view.still();
  });
  const set = (l, done, t) => page.evaluate(([l, done, t]) => {
    const sign = document.getElementById("loading");
    let off = document.getElementById("off");
    if (!off) document.head.append(off = Object.assign(document.createElement("style"), { id: "off" }));
    off.textContent = "* { transition: none !important; animation: none !important; }";
    document.getElementById("ui").inert = true;
    sign.className = "over";
    sign.style.setProperty("--lit", l);
    sign.getBoundingClientRect(); getComputedStyle(sign.querySelector(".lit")).transform;
    if (!done) return;
    off.textContent = ".hint { animation: none !important; }";
    getComputedStyle(sign.querySelector(".lit")).transform;
    sign.className = "over done";
    document.getElementById("ui").inert = false;
    sign.style.setProperty("--lit", 1);
    for (const a of document.getAnimations()) if (sign.contains(a.effect.target) || a.effect.target.id === "ui") { a.pause(); a.currentTime = t; }
  }, [l, done, t]);
  for (const l of [0.06, 0.25, 0.5, 0.75, 0.94]) { await set(l); await shot(`lit-${l}`); }
  for (let t = 0; t <= 1320; t += 40) { await set(0.94, true, t); await shot(`open-${String(t).padStart(4, "0")}`); }
  await browser.close();
  console.log(`${name} done`);
}
process.exit(0);
