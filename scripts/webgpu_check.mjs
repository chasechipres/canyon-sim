// Opens the built WebGPU version (`npm run site`) in a real browser with software WebGPU and checks that it starts, that the canyon is
// drawn, that WebGPU has nothing to complain about, on a computer's screen and a phone's, and how much code it
// downloads before there's something to look at. The map it reads is the usual version's (scripts/budget.mjs).
// Then that a browser without WebGPU gets words and a way to the usual version. Run by .github/workflows/pages.yml.
// CHROME=path uses that browser instead of the installed Chrome.
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";

const ROOT = new URL("../dist-site", import.meta.url).pathname, TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json" };
let sent = 0;
const server = createServer((q, r) => {
  const f = ROOT + new URL(q.url, "http://x").pathname.replace(/\/$/, "/index.html");
  if (!existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  const body = readFileSync(f), kind = TYPES[f.split(".").pop()];
  if (q.url.startsWith("/webgpu/")) sent += gzipSync(body).length;
  r.writeHead(200, { "Content-Type": kind ?? "application/octet-stream" }).end(body);
}).listen(4176, "127.0.0.1");
const wrong = [], where = process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" };
const SOFTWARE = ["--no-sandbox", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"];

const browser = await chromium.launch({ ...where, args: SOFTWARE });
for (const [name, options, quality] of [["computer", { viewport: { width: 640, height: 400 } }, "high"], ["phone", { viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true }, "low"]]) {
  const page = await (await browser.newContext(options)).newPage(), said = new Set();
  sent = 0;
  page.on("console", (m) => (m.type() === "error" || /WebGPU|WGSL|Invalid|GPU/.test(m.text())) && !/Failed to load resource/.test(m.text()) && said.add(m.text().slice(0, 400)));
  page.on("pageerror", (e) => said.add(e.message));
  await page.route("https://api.open-meteo.com/**", (r) => r.abort());
  await page.goto(`http://127.0.0.1:4176/webgpu/?quality=${quality}`);
  await page.waitForFunction(() => document.getElementById("loading").classList.contains("over"), null, { timeout: 120_000 });
  const first = sent;
  await page.evaluate(() => window.canyon.view.hold(true));
  await page.waitForFunction(() => document.body.dataset.sharp, null, { timeout: 300_000, polling: 500 });
  await page.waitForSelector("#loading.done", { state: "attached", timeout: 60_000 }).catch(() => wrong.push("the loading sign never went away"));
  const hues = await page.evaluate(async () => {
    const { view } = window.canyon;
    view.still();
    await view.renderer.made();
    view.still();
    const c = Object.assign(document.createElement("canvas"), { width: 32, height: 32 }), g = c.getContext("2d");
    g.drawImage(view.canvas, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data;
    return new Set(Array.from({ length: 1024 }, (_, k) => [d[4 * k] >> 4, d[4 * k + 1] >> 4, d[4 * k + 2] >> 4].join())).size;
  });
  if (hues < 20) wrong.push(`${name}: the picture has only ${hues} colours in it`);
  if (!(await page.evaluate(() => getComputedStyle(document.querySelector(".title h1"), "::after").content.includes("WebGPU")))) wrong.push(`${name}: nothing says that this is the WebGPU version`);
  wrong.push(...[...said].map((x) => `${name}: ${x}`));
  console.log(`${name}: ${Math.round(first / 1024)} KB of its own before there's something to look at, on top of the map, ${hues} colours in the picture`);
  await page.context().close();
}
await browser.close();

const old = await chromium.launch({ ...where, args: ["--no-sandbox", "--disable-features=WebGPU", "--disable-gpu"] }), page = await old.newPage();
await page.addInitScript(() => Object.defineProperty(navigator, "gpu", { value: undefined }));
await page.goto("http://127.0.0.1:4176/webgpu/");
const link = page.locator("#loading a");
await link.waitFor({ timeout: 20_000 }).catch(() => wrong.push("without WebGPU there's no way to the usual version"));
console.log(`Without WebGPU: ${(await page.locator("#loading").innerText()).replace(/\s*\n\s*/g, " / ")}`);
if ((await link.evaluate((a) => a.href)) !== "http://127.0.0.1:4176/") wrong.push("the link to the usual version goes elsewhere");
await old.close();
server.close();
if (wrong.length) console.error(wrong.join("\n"));
process.exit(wrong.length ? 1 : 0);
