// Opens the built WebGPU version (`npm run site`) in a real browser with software WebGPU, for webgpu_ahead.mjs and webgpu_check.mjs.
// CHROME=path uses that browser instead of the installed Chrome.
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";

export const ROOT = new URL("../dist-site", import.meta.url).pathname, AT = "http://127.0.0.1:4176/";
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json" };
/** A screen of each kind, and the names of what's made ahead for it (src/gpu/renderer.ts). */
export const SIZES = [["computer", { viewport: { width: 640, height: 400 } }, "high"], ["phone", { viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true }, "low"]];
export const aheadFile = (name) => `${ROOT}/webgpu/ahead/${name}.json`;
const SOFTWARE = ["--no-sandbox", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"];

/** Bytes of its own that the WebGPU version has sent, packed as GitHub Pages would. */
export const told = { sent: 0 };
export const serve = () => createServer((q, r) => {
  const f = ROOT + new URL(q.url, "http://x").pathname.replace(/\/$/, "/index.html");
  if (!existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  const body = readFileSync(f), kind = TYPES[f.split(".").pop()];
  if (q.url.startsWith("/webgpu/")) told.sent += gzipSync(body).length;
  r.writeHead(200, { "Content-Type": kind ?? "application/octet-stream" }).end(body);
}).listen(4176, "127.0.0.1");
export const launch = (args = SOFTWARE) => chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }), args });

/** Open it and wait until everything is there. `heard` gets what the browser complains about, and `first` is called at the first look. */
export async function open(browser, [, options, quality], heard = () => {}, first = () => {}) {
  const page = await (await browser.newContext(options)).newPage();
  page.on("console", (m) => (m.type() === "error" || /WebGPU|WGSL|Invalid|GPU/.test(m.text())) && !/Failed to load resource/.test(m.text()) && heard(m.text().slice(0, 400)));
  page.on("pageerror", (e) => heard(e.message));
  await page.route("https://api.open-meteo.com/**", (r) => r.abort());
  await page.goto(`${AT}webgpu/?quality=${quality}`);
  await page.waitForFunction(() => document.getElementById("loading").classList.contains("done"), null, { timeout: 120_000 });
  first();
  await page.evaluate(() => window.canyon.view.hold(true));
  await page.waitForFunction(() => document.body.dataset.sharp, null, { timeout: 300_000, polling: 500 });
  return page;
}
/** Draw it whole, and hear which shaders that took. */
export const drawn = (page) => page.evaluate(async () => {
  const { view } = window.canyon;
  view.still();
  await view.renderer.made();
  view.still();
  return view.renderer.kept();
});
