// Throwaway: pictures of the panel before and after.
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, appendFileSync } from "node:fs";
import * as playwright from "playwright-core";
mkdirSync("shots", { recursive: true });
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", webp: "image/webp" };
const serve = (dir, port) => createServer((q, r) => {
  const f = dir + new URL(q.url, "http://x").pathname.replace(/\/$/, "/index.html");
  if (!existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  r.writeHead(200, { "Content-Type": TYPES[f.split(".").pop()] ?? "application/octet-stream" }).end(readFileSync(f));
}).listen(port, "127.0.0.1");
const servers = [serve("dist-demo", 4181), serve("dist-before", 4182)];
const say = (x) => { console.log(x); appendFileSync("shots/log.txt", x + "\n"); };
const engine = process.env.BROWSER ?? "chromium";
const browser = await playwright[engine].launch(engine === "chromium" ? { channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } : {});
const phone = (width, height) => ({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
async function open(port, screen, name) {
  const page = await browser.newPage(screen);
  page.setDefaultTimeout(200_000);
  page.on("pageerror", (e) => say(`${name} crash: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && say(`${name}: ${m.text()}`));
  await page.goto(`http://127.0.0.1:${port}/?quality=low`);
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  await page.evaluate(() => { const s = window.canyon.session; s.playing = false; s.send({ type: "until", t: 3600 }); });
  await page.waitForFunction(() => window.canyon.session.ahead >= 3600, null, { polling: 500 });
  await page.evaluate(async () => { const { session, view, app } = window.canyon; session.seek(3600); view.hold(true); await view.arrive(); for (let k = 0; k < 4; k++) view.still(); app.notice("", 0); view.still(); });
  const snap = async (what) => { await page.evaluate(() => window.canyon.view.still()); await page.screenshot({ path: `shots/${engine}-${name}-${what}.jpg`, type: "jpeg", quality: 82, timeout: 200_000 }); };
  return { page, snap };
}
const step = async (name, f) => { const t = Date.now(); try { await f(); say(`${engine} ${name}: ${Math.round((Date.now() - t) / 1000)} s`); } catch (e) { say(`${engine} ${name} FAILED: ${e.message.split("\n")[0]}`); } };
const done = (page) => page.waitForFunction(() => document.querySelector("#compare")?.textContent === "Compare plans" && document.querySelector(".plan"), null, { polling: 500 });
const after = (screen, name) => step(name, async () => {
  const { page, snap } = await open(4181, screen, name);
  await snap("1-first");
  const t = Date.now();
  await page.click("#ask");
  await page.waitForSelector(".answer strong");
  say(`${engine} ${name}: first answer after ${((Date.now() - t) / 1000).toFixed(1)} s`);
  await done(page);
  say(`${engine} ${name}: all fires after ${((Date.now() - t) / 1000).toFixed(1)} s; ${await page.evaluate(() => document.querySelector(".side section:not([hidden])").innerText.replaceAll("\n", " | "))}`);
  await snap("2-results");
  if (name.startsWith("after-phone")) {
    await page.evaluate(() => { document.querySelector(".side").classList.add("tall"); });
    await snap("3-tall");
    await page.evaluate(() => { document.querySelector(".side").classList.remove("tall"); });
  }
  await page.click('[data-plan="space"]');
  await snap("4-one-plan");
  await page.evaluate(() => { document.querySelector(".body").scrollTop = 1e5; });
  await snap("5-end");
  await page.close();
});
const before = (screen, name) => step(name, async () => {
  const { page, snap } = await open(4182, screen, name);
  await snap("1-first");
  await page.click("#tab-Protect");
  await page.evaluate(() => window.canyon.view.hold(false));
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.canyon.view.hold(true));
  await snap("2-protect");
  await page.click("#compare");
  await page.waitForTimeout(2000);
  await done(page);
  await page.waitForTimeout(800);
  await snap("3-results");
  await page.close();
});
const jobs = engine === "webkit" ? [() => after(phone(390, 664), "after-phone")] : [() => before(phone(390, 844), "before-phone"), () => after(phone(390, 844), "after-phone"), () => after(phone(375, 600), "after-phone-small"), () => before({ viewport: { width: 1280, height: 760 } }, "before-computer"), () => after({ viewport: { width: 1280, height: 760 } }, "after-computer")];
for (const j of jobs) await j();
await browser.close();
servers.forEach((s) => s.close());
