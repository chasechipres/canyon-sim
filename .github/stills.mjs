// Temporary: what each part costs the page, and how much it asks of the graphics card, for two builds on one machine.
// Usage: node .github/stills.mjs <phone|computer> name=url [name=url]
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
const browser = await playwright.chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"] });
const options = phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1600, height: 900 } };

const url = await serve(builds.at(-1).split(/=(.*)/)[1]);
const page = await (await browser.newContext(phone ? { viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } })).newPage();
page.setDefaultTimeout(400_000);
const shot = async (what) => console.log(`IMAGE ${size}|${what}|new|data:image/jpeg;base64,${(await page.screenshot({ type: "jpeg", quality: 86, timeout: 400_000 })).toString("base64")}`);
await page.goto(`${url}?quality=low`, { waitUntil: "commit" });
await page.waitForFunction(() => document.querySelector("#loading.over"));
await page.waitForTimeout(900);
await shot("0 over");
await page.waitForSelector("#loading.done", { state: "attached" });
await page.waitForTimeout(1200);
await page.evaluate(() => window.canyon.view.hold(true));
const draw = (kind, hour, day, how) => page.evaluate(async ([kind, hour, day, how]) => {
  const { view, skies, page, first } = window.canyon, half = first.meta.size_m / 2;
  document.getElementById(`weather-${kind}`).click(); skies.set(hour, day); skies.finish(); page.say("");
  document.querySelectorAll(".menu").forEach((m) => (m.hidden = true));
  view.drift.still();
  const [e, n, up, te, tn, tup] = how === "home" ? [] : innerWidth < innerHeight ? [1560, 60, 470, 2620, 1330, -90] : [1450, 150, 330, 2650, 1450, 0];
  if (how === "home") view.flyHome(true);
  else {
    const at = (x, y, z) => view.camera.position.clone().set(x - half, view.terrain.heightAt(x - half, half - y) + z, half - y);
    view.flyTo(at(e, n, up), at(te, tn, tup), true);
    if (how === "mid") view.camera.position.lerp(view.camera.position.clone().add(view.camera.position.clone().set(-900, 1500, 1500)), 0.6);
  }
  view.still();
  await view.arrive();
  for (let k = 0; k < 3; k++) view.draw(0.05);
  const c = view.camera;
  return { p: c.projectionMatrix.elements, v: c.matrixWorldInverse.elements, at: c.position.toArray(), aim: view.controls.target.toArray(), fov: c.fov };
}, [kind, hour, day, how]);
const hide = (on) => page.evaluate((on) => { for (const e of [document.getElementById("ui"), document.querySelector(".pins")]) e.style.visibility = on ? "hidden" : ""; }, on);
for (const [what, kind, hour, day, how] of [["day", "clear", 17, 262, "open"], ["snow", "clear", 14, 15, "open"], ["night", "clear", 22, 200, "open"], ["home", "clear", 17, 262, "home"], ["mid", "clear", 17, 262, "mid"]]) {
  console.log("CAMERA", size, what, JSON.stringify(await draw(kind, hour, day, how)));
  await shot(`${what} whole`);
  await hide(true); await shot(`${what} bare`); await hide(false);
}
await browser.close();
process.exit(0);
