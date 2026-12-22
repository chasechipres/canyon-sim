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
const snap = (page, name) => page.screenshot({ path: `pictures/${name}.jpg`, type: "jpeg", quality: 75, timeout: 150_000 });
/** Stand somewhere and look somewhere. Metres east and north of the map's south-west corner, and above the ground, so
 * the same numbers show the same view whatever the size of the map. */
const look = (page, ...p) => page.evaluate(([x, y, up, tx, ty, tup]) => {
  const { view, app } = window.canyon, S = app.land.info.size, at = (e, n, h) => [e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + h, S / 2 - n];
  view.flyTo(view.camera.position.clone().set(...at(x, y, up)), view.controls.target.clone().set(...at(tx, ty, tup)), true);
}, p);
/** The views to compare from one version to the next. */
const VIEWS = {
  "view-homes": [2920, 1000, 130, 2750, 1500, 10],
  "view-home-close": [3056, 580, 30, 2984, 652, 3],
  "view-trees-close": [2440, 3470, 24, 2490, 3570, 7],
  "view-hillside": [2100, 900, 220, 1500, 2600, 0],
  "view-north": [2600, 3300, 700, 3840, 10500, 0],
  "view-lewis-peak": [4300, 9300, 260, 3840, 10500, 0],
  "view-i80": [8300, 7600, 420, 10700, 8900, 0],
  "view-another-home": [11043, 5847, 16, 11021, 5877, 3],
  "view-whole-map": [950, -800, 1600, 2500, 2100, 0],
};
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
await step("open", () => open(page, "low"));
await step("live", async () => {
  await home(page);
  await page.click("#tab-Weather");
  await page.click("#wind");
  await page.click("#live");
  await page.waitForFunction(() => window.canyon.app.conditions.label === "Right now");
  await page.waitForTimeout(3000);
  log.push(await page.evaluate(() => { const w = window.canyon.app.wind, v = w.field, s = []; for (let j = 0; j < w.m * w.m; j += 997) s.push(Math.hypot(v[2 * j], v[2 * j + 1])); s.sort((a, b) => a - b); return `wind over the map, m/s: ${s[0].toFixed(1)} to ${s.at(-1).toFixed(1)}`; }));
  await snap(page, "live");
  await page.click("#wind");
});
const size = (p) => p.evaluate(() => window.canyon.session.stats.burnedHa);
await step("settings change the fire", async () => {
  await page.selectOption("#preset", "redflag");
  await page.evaluate(() => window.canyon.session.ignite(210, 1140));
  await burn(page, 60);
  const was = await size(page);
  await page.click("#tab-Settings");
  await snap(page, "settings-normal");
  await page.evaluate(() => { const i = document.querySelector("#set-spreadRate"); i.value = "1.6"; i.dispatchEvent(new Event("change")); });
  await page.waitForFunction(() => !window.canyon.session.catchingUp && window.canyon.session.ahead >= 3600);
  await page.waitForTimeout(2500);
  log.push(`burned ha at 1 h: ${was.toFixed(0)} normal, ${(await size(page)).toFixed(0)} at 1.6x`);
  await snap(page, "settings-changed");
  await page.reload();
  await page.waitForFunction(() => window.canyon?.session.ready);
  log.push(`kept after reload: ${await page.evaluate(() => JSON.stringify(window.canyon.app.numbers))}`);
  await page.click("#tab-Settings");
  await page.click("#reset-settings");
  log.push(`after reset: ${await page.evaluate(() => JSON.stringify(window.canyon.app.numbers))}`);
});
await page.close();
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
watch(phone, "phone");
await step("phone", async () => {
  await open(phone, "low");
  await phone.click("#tab-Settings");
  await phone.waitForTimeout(1500);
  await snap(phone, "phone-settings");
});
await browser.close();
log.push(bad ? `${bad} problems` : "No problems");
