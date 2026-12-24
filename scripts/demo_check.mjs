// Opens the built demo in a real browser, on a computer's screen and a phone's, and checks that the fire lights itself and
// spreads, that nothing on the page complains, that nothing is fetched from anywhere else, and how much it downloads.
// Run by .github/workflows/pages.yml before anything is published. To run it yourself: `npm run demo`, then this.
// BROWSER=webkit tries Safari's engine, the one iPhones use. SCREENS=phone checks only that.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import * as playwright from "playwright-core";

const ROOT = new URL("../dist-demo", import.meta.url).pathname, MOST = { computer: 40, phone: 32 };
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", webp: "image/webp" };
// The strictest host it has to work on: its own files and nothing else.
const POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:";
// Under a folder, as on GitHub Pages.
const server = createServer((q, r) => {
  const f = ROOT + new URL(q.url, "http://x").pathname.replace(/^\/canyon-sim/, "").replace(/\/$/, "/index.html");
  if (!q.url.startsWith("/canyon-sim/") || !existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  r.writeHead(200, { "Content-Type": TYPES[f.split(".").pop()] ?? "application/octet-stream", "Content-Security-Policy": POLICY }).end(readFileSync(f));
}).listen(4175, "127.0.0.1");
const url = "http://127.0.0.1:4175/canyon-sim/";
const engine = process.env.BROWSER ?? "chromium";
const browser = await playwright[engine].launch(engine === "chromium" ? { channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } : {});

/** Everything that went wrong, and the numbers. */
async function visit(name, screen) {
  const page = await browser.newPage(screen), wrong = [];
  page.setDefaultTimeout(240_000);
  page.on("pageerror", (e) => wrong.push(`crash: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && wrong.push(m.text()));
  page.on("requestfailed", (q) => wrong.push(`failed: ${q.url()}`));
  page.on("response", (r) => {
    if (r.url().startsWith("blob:") || r.url().startsWith("data:")) return;
    if (!r.url().startsWith(url)) wrong.push(`asked elsewhere: ${r.url()}`);
    if (r.ok()) sizes.set(r.url(), statSync(ROOT + new URL(r.url()).pathname.replace("/canyon-sim", "").replace(/\/$/, "/index.html")).size);
  });
  const sizes = new Map(), began = Date.now();
  // Simple shading: there is no graphics card here. The phone picks it by itself.
  await page.goto(`${url}?quality=low`);
  await page.waitForFunction(() => /burned/.test(document.querySelector(".tally")?.textContent ?? ""), null, { polling: 500 });
  const lit = (Date.now() - began) / 1000;
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  // Software 3D is slow, so wind the clock on rather than wait: an hour in.
  await page.evaluate(() => { const s = window.canyon.session; s.playing = false; s.send({ type: "until", t: 3600 }); });
  await page.waitForFunction(() => window.canyon.session.ahead >= 3600, null, { polling: 500 });
  await page.evaluate(async () => {
    const { session, view } = window.canyon;
    session.seek(3600);
    view.hold(true);
    await view.arrive();
    for (let k = 0; k < 4; k++) view.still();
  });
  await page.waitForTimeout(500);
  const now = await page.evaluate(() => ({ acres: window.canyon.session.stats.burnedHa * 2.47105, tally: document.querySelector(".tally").textContent, detail: window.canyon.view.detail }));
  // About 66 acres is normal at the spread speeds set on real fires. Well under that, something has stopped it.
  if (!(now.acres > 40)) wrong.push(`after an hour only ${now.acres.toFixed(0)} acres have burned`);
  if (name === "computer") for (const width of [1280, 1100, 1000, 900, 780, 721]) {
    await page.setViewportSize({ width, height: 760 });
    const over = await page.evaluate(() => {
      const side = document.querySelector(".side").getBoundingClientRect(), on = [...document.querySelectorAll(".top button")].filter((b) => b.offsetWidth);
      return on.filter((b) => { const r = b.getBoundingClientRect(); return r.left < side.right && r.top < side.bottom; }).map((b) => b.textContent);
    });
    if (over.length) wrong.push(`${width} wide, these cover the panel: ${over.join(", ")}`);
  }
  const mb = [...sizes.values()].reduce((a, b) => a + b, 0) / 1e6;
  if (mb > MOST[name]) wrong.push(`it downloads ${mb.toFixed(1)} MB, over ${MOST[name]}`);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.jpg`, type: "jpeg", quality: 80, timeout: 240_000 });
  await page.close();
  console.log(`${engine}, ${name}: fire after ${lit.toFixed(0)} s, ${mb.toFixed(1)} MB in ${sizes.size} files; after an hour: ${now.tally}; detailed trees and homes ${now.detail ? "on" : "off"}`);
  return wrong.map((w) => `${name}: ${w}`);
}

const SCREENS = {
  computer: { viewport: { width: 1280, height: 760 } },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const wrong = [];
for (const name of (process.env.SCREENS ?? "computer,phone").split(",")) wrong.push(...await visit(name, SCREENS[name]));
await browser.close();
server.close();
if (wrong.length) console.error([...new Set(wrong)].join("\n"));
process.exit(wrong.length ? 1 : 0);
