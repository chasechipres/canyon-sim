// Takes pictures of the app in a real browser (Chrome with software 3D). Run by .github/workflows/pictures.yml on
// GitHub's machines. To run it yourself: `npm run build && npm run preview`, then `npm run screenshots` in another
// terminal. Writes pictures/*.png and pictures/console.txt, which holds anything the page complained about.
// Only made-up tags are ever used here, never yours: the browser starts empty.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const url = process.env.SCREENSHOT_URL ?? "http://127.0.0.1:4173/";
mkdirSync("pictures", { recursive: true });
const log = { lines: [], push(x) { this.lines.push(x); writeFileSync("pictures/console.txt", this.lines.join("\n") + "\n"); } }; // saved as it goes
let bad = 0;
const watch = (page, who) => {
  page.setDefaultTimeout(150_000);
  page.on("console", (m) => {
    // The app looks for NOAA's newest weather run, and the browser notes each one that isn't there yet. That's expected.
    if (m.type() === "error" && !/hrrrzarr/.test(m.location().url)) bad++;
    if (m.type() !== "debug") log.push(`[${who} ${m.type()}] ${m.text()}`);
  });
  page.on("pageerror", (e) => {
    bad++;
    log.push(`[${who} crash] ${e.message}`);
  });
};
const step = async (name, f) => {
  const t = Date.now();
  try {
    await f();
    log.push(`${name}: ${((Date.now() - t) / 1000).toFixed(0)} s`);
  } catch (e) {
    bad++;
    log.push(`${name} FAILED: ${e.message.split("\n")[0]}`);
  }
};
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const snap = (page, name) => page.screenshot({ path: `pictures/${name}.png`, timeout: 150_000 });
/** Stand somewhere and look somewhere. Metres east and north of the region's corner (data/region.json), and above the ground, so
 * the same numbers show the same view whatever the size of the map. */
const look = (page, ...p) => page.evaluate(([x, y, up, tx, ty, tup]) => {
  const { view, app } = window.canyon, S = app.land.info.size, at = (e, n, h) => [e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + h, S / 2 - n];
  view.flyTo(view.camera.position.clone().set(...at(x, y, up)), view.controls.target.clone().set(...at(tx, ty, tup)), true);
}, p);
/** Light a fire at a place on the map, in the same metres. */
const light = (page, e, n) => page.evaluate(async ([e, n]) => {
  const { app, session } = window.canyon, [x, z] = app.world(e, n);
  await app.reach(x, z, true);
  while (!session.ready) await new Promise((ok) => setTimeout(ok, 50));
  session.ignite(...app.cell(x, z));
}, [e, n]);
/** Burn for a while, then hold that moment. */
const burn = async (page, minutes) => {
  await page.evaluate((m) => { const s = window.canyon.session; s.playing = false; window.until = m * 60; s.send({ type: "until", t: window.until }); }, minutes);
  await page.waitForFunction(() => window.canyon.session.ahead >= window.until);
  await page.evaluate(() => window.canyon.session.seek(window.until));
  await page.waitForTimeout(2500);
};

const open = async (page, quality) => {
  await page.goto(`${url}?quality=${quality}`);
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  await page.waitForFunction(() => window.canyon?.session.ready);
  await page.waitForTimeout(1500);
};
const home = (page) => page.evaluate(() => { const v = window.canyon.view; v.flyHome(); v.flight.t = 0.999; });

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
watch(page, "desktop");
await step("canyon", async () => {
  await open(page, "low");
  await snap(page, "canyon");
});
await step("fire", async () => {
  await light(page, 2105, 595);
  await burn(page, 60);
  await home(page);
  await page.waitForTimeout(1500);
  await snap(page, "fire");
});
await step("firefighters", async () => {
  await page.click("#tab-Fire");
  await page.selectOption("#crews", "typical");
  await burn(page, 90);
  await page.waitForFunction(() => /Edge held by crews/.test(document.querySelector(".side").textContent));
  log.push(`firefighters: ${await page.evaluate(() => { const s = window.canyon.session.stats; return `${Math.round(s.line)} m of line, ${Math.round(100 * s.contained)}% held`; })}`);
  await snap(page, "firefighters");
  await page.selectOption("#crews", "none");
});
await step("weather and wind", async () => {
  await home(page);
  await page.click("#tab-Weather");
  await page.click("#wind");
  await page.waitForTimeout(4000);
  await snap(page, "wind");
  await page.click("#wind");
});
await step("live weather", async () => {
  await page.click("#live");
  await page.waitForFunction(() => window.canyon.app.conditions.label === "Right now");
  log.push(`fine wind: ${await page.textContent("label:has(#fine-wind) small")}`);
  await page.waitForTimeout(2500);
  await snap(page, "live");
  await page.selectOption("#preset", "redflag");
});
await step("settings", async () => {
  await page.click("#tab-Settings");
  await page.evaluate(() => { const i = document.querySelector("#set-spreadRate"); i.value = "1.2"; i.dispatchEvent(new Event("change")); });
  await page.waitForTimeout(1500);
  await snap(page, "settings");
  await page.click("#reset-settings");
});
await page.close();
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
watch(phone, "phone");
await step("phone", async () => {
  await open(phone, "low");
  await phone.touchscreen.tap(200, 330);
  await phone.waitForFunction(() => window.canyon.session.spec.starts.length === 1);
  await phone.selectOption("#crews", "typical");
  await burn(phone, 60);
  await phone.evaluate(() => document.querySelector("#crews").scrollIntoView({ block: "center" }));
  await phone.waitForTimeout(800);
  await snap(phone, "phone");
});
await browser.close();
log.push(bad ? `${bad} problems` : "No problems");
console.log(log.lines.join("\n"));
