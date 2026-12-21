// Takes pictures of the app for the README and for checking changes, using a real browser (Chromium with
// software WebGL). Used by .github/workflows/screenshots.yml; to run it yourself: `npm run build && npm run
// preview` in one terminal, then `npm run screenshots`. Writes docs/screenshots/*.png and console.txt (any
// errors the page logged).
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

// Software WebGL is slow, so the pictures use the lighter quality setting phones get.
const url = process.env.SCREENSHOT_URL ?? "http://127.0.0.1:4173/?quality=low";
const out = "docs/screenshots";
mkdirSync(out, { recursive: true });
const log = [];
const shot = async (page, path) => {
  try {
    await page.screenshot({ path, timeout: 180_000 });
  } catch (e) {
    log.push(`[screenshot] ${path}: ${e.message.split("\n")[0]}`);
  }
};

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page.on("console", (m) => log.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => log.push(`[pageerror] ${e.message}`));
  page.setDefaultTimeout(180_000);
  await page.goto(url);
  await page.waitForSelector("#loading.done", { state: "attached", timeout: 180_000 });
  await page.waitForTimeout(4000);
  await shot(page, `${out}/canyon.png`);

  // A red flag afternoon, a fire lit south-west of the homes, run for a while.
  await page.selectOption("#preset", "redflag");
  await page.evaluate(() => window.canyon.igniteAt(2100, 600));
  await page.selectOption("#speed", "900");
  await page.waitForTimeout(10_000);
  // Pause so the slow software renderer pictures the same moment in each shot.
  await page.click("#play");
  await page.waitForTimeout(1500);
  await shot(page, `${out}/fire.png`);
  await page.evaluate(() => window.canyon.view(2300, 1000, 3800, 600, 100, 1500));
  await page.waitForTimeout(2500);
  await shot(page, `${out}/fire-close.png`);

  await page.check("#fuelmap");
  await page.waitForTimeout(1500);
  await shot(page, `${out}/fuel.png`);

  // Close the desktop page first: its render loop and fire sim keep the software renderer busy, and the phone
  // page never finished loading alongside it.
  await page.close();
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  phone.on("console", (m) => log.push(`[phone ${m.type()}] ${m.text()}`));
  phone.on("pageerror", (e) => log.push(`[phone pageerror] ${e.message}`));
  phone.setDefaultTimeout(180_000);
  await phone.goto(url);
  await phone.waitForSelector("#loading.done", { state: "attached", timeout: 180_000 });
  await phone.waitForTimeout(3000);
  await shot(phone, `${out}/phone.png`);
  console.log(`Saved screenshots to ${out}/`);
} finally {
  writeFileSync(`${out}/console.txt`, log.join("\n") + "\n");
  await browser.close();
}
