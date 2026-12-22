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
    if (m.type() === "error") bad++;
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
const look = (page, ...p) => page.evaluate(([x, y, z, tx, ty, tz]) => {
  const { view } = window.canyon, aim = view.terrain.heightAt(tx, tz) + ty;
  view.flyTo(view.camera.position.clone().set(x, view.terrain.heightAt(x, z) + y, z), view.controls.target.clone().set(tx, aim, tz), true);
}, p);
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
await step("homes", async () => {
  await look(page, 420, 130, 1500, 250, 10, 1000);
  await page.waitForTimeout(1200);
  await snap(page, "homes");
});
await step("fire", async () => {
  await page.evaluate(() => window.canyon.session.ignite(210, 440));
  await burn(page, 60);
  await home(page);
  await page.waitForTimeout(1500);
  await snap(page, "fire");
});
await step("fire close", async () => {
  const at = await page.evaluate(() => { const f = window.canyon.view.flames, b = f.reduce((a, q) => (q.tall > a.tall ? q : a), f[0]); return [b.x, b.z]; });
  await look(page, at[0] - 330, 150, at[1] + 420, at[0], 10, at[1]);
  await page.waitForTimeout(2500);
  await snap(page, "fire-close");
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
  await page.waitForTimeout(2500);
  await snap(page, "live");
  await page.selectOption("#preset", "redflag");
});
await step("compare", async () => {
  await page.click("#tab-Protect");
  await page.selectOption("#runs", "3");
  await page.selectOption("#hours", "1");
  await page.evaluate(() => { window.canyon.session.playing = false; });
  await page.click("#compare");
  await page.waitForSelector(".helped, .helped + p", { timeout: 150_000 });
  await page.waitForFunction(() => document.querySelector("#compare").textContent === "Compare plans");
  await page.waitForTimeout(800);
  await page.evaluate(() => document.querySelector(".compare").scrollIntoView());
  await page.waitForTimeout(800);
  await snap(page, "compare");
});
await step("tags", async () => {
  await page.click("#tab-Tags");
  await page.click("#tag-propane");
  await page.mouse.click(820, 430);
  await page.waitForSelector(".tags li");
  await page.click("#fuel");
  await page.waitForTimeout(2500);
  await snap(page, "tags");
});
await page.close();

const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
watch(phone, "phone");
await step("phone", async () => {
  await open(phone, "low");
  await phone.touchscreen.tap(200, 330); // a real tap on the canyon
  await phone.waitForFunction(() => window.canyon.session.spec.starts.length === 1);
  await burn(phone, 60);
  await snap(phone, "phone");
});
await phone.close();
await browser.close();
log.push(bad ? `${bad} problems` : "No problems");
console.log(log.lines.join("\n"));
process.exit(bad ? 1 : 0);
