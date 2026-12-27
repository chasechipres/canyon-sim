// Runs the speed test (src/speed/) in a real Chrome on this computer, at a computer's size and at a phone's, and writes
// pictures/speed.json. It means something only on a machine with a graphics card, and a phone's size says nothing about a
// phone's speed: open the site with ?speed on the phone itself for that. BROWSER=webkit takes Safari's engine instead.
// To run it: `npm run build && npm run preview`, then `npm run speed`. SOFTWARE=1 only checks that the test works.
import { mkdirSync, writeFileSync } from "node:fs";
import * as playwright from "playwright-core";

const url = process.env.APP_URL ?? "http://127.0.0.1:4173/", soft = process.env.SOFTWARE === "1", all = {};
mkdirSync("pictures", { recursive: true });
const engine = process.env.BROWSER ?? "chromium";
const browser = await playwright[engine].launch(engine !== "chromium" ? { headless: soft } : { channel: "chrome", headless: soft, args: ["--ignore-gpu-blocklist", ...(soft ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-gpu-watchdog"] : [])] });
const sizes = {
  computer: ["high", { viewport: soft ? { width: 240, height: 150 } : { width: 1600, height: 900 } }],
  phone: ["low", { viewport: { width: 390, height: 844 }, deviceScaleFactor: soft ? 0.4 : 3, isMobile: true, hasTouch: true }],
};
let bad = 0;
for (const [name, [quality, options]] of Object.entries(sizes).filter(([n]) => !process.env.SCREENS || process.env.SCREENS === n)) {
  const page = await (await browser.newContext(options)).newPage();
  page.on("pageerror", (e) => { bad++; console.error(`${name} crashed: ${e.message}`); });
  const say = setInterval(() => page.textContent("#speed p").then((t) => console.log(`${name}: ${t}`), () => {}), 15_000);
  try {
    await page.goto(`${url}?speed${soft ? "=quick" : ""}&quality=${quality}`);
    await page.waitForSelector("body[data-speed=done]", { state: "attached", timeout: soft ? 2_400_000 : 600_000 });
    all[name] = await page.evaluate(() => window.speed);
    bad += all[name].wrong.length;
    await page.screenshot({ path: `pictures/speed-${name}.png`, timeout: 120_000 });
    // A page closed in the middle has to go on after the part that closed it.
    if (soft) {
      await page.evaluate(() => { const k = JSON.parse(localStorage["canyon.speed.explore"]); localStorage["canyon.speed.explore"] = JSON.stringify({ ...k, ended: false, begun: 6 }); });
      await page.reload();
      await page.waitForSelector("body[data-speed=done]", { state: "attached", timeout: 300_000 });
      const { wrong, runs, views } = await page.evaluate(() => window.speed);
      if (wrong.length !== 1 || !/part 6/.test(wrong[0]) || !runs.flight || !views.opening) throw new Error(`opened again, it said: ${wrong.join(" ") || "nothing"}`);
    }
  } catch (e) {
    bad++;
    console.error(`${name}: ${e.message}`);
  }
  clearInterval(say);
  await page.close();
}
await browser.close();
writeFileSync("pictures/speed.json", JSON.stringify(all, null, 1));
console.log(JSON.stringify(all));
process.exit(bad ? 1 : 0);
