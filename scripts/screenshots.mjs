// Takes pictures of the app in a real browser (Chrome with software 3D). Run by .github/workflows/pictures.yml on
// GitHub's machines. To run it yourself: `npm run build && npm run preview`, then `npm run screenshots` in another
// terminal. Writes pictures/*.png and pictures/console.txt, which holds anything the page complained about.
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
/** Stand somewhere and look somewhere. Metres east and north of the region's corner (data/region.json), and above the ground, so
 * the same numbers show the same view whatever the size of the map. */
const look = (page, ...p) => page.evaluate(([x, y, up, tx, ty, tup]) => {
  const { view, first } = window.canyon, S = first.meta.size_m, at = (e, n, h) => [e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + h, S / 2 - n];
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
  "view-summit-park": [-6700, -200, 350, -7900, -1700, 0],
  "view-parleys-fire": [-10500, -100, 450, -10500, -2700, 0], // where the 2021 fire burned
  "view-lambs-canyon": [-10000, -2400, 450, -11000, -4600, 0],
  "view-reservoir": [-12000, 900, 300, -13200, 2300, 0],
  "view-all": [-1500, -13000, 11000, -1500, 2500, 0],
};
const open = async (page, quality) => {
  await page.goto(`${url}?quality=${quality}`);
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  await page.waitForSelector("#arriving", { state: "detached" });
  await page.waitForTimeout(1500);
};
/** Weather picked for a picture, already settled: a kind, an hour and a day of the year. Without a kind it's the real one. */
const sky = (page, kind, hour, day) => page.evaluate(([kind, hour, day]) => {
  const { skies, view } = window.canyon;
  document.getElementById(`weather-${kind ?? "now"}`).click();
  if (kind) skies.set(hour, day);
  if (view.flight) view.flight.t = 0.9999;
  for (let k = 0; k < 4; k++) { skies.finish(); view.still(); }
}, [kind, hour, day]);
/** The canyon under each. */
const SKIES = { clear: [18, 200], clouds: [15, 200], fog: [9, 270], rain: [15, 150], storm: [17, 210], snow: [13, 20] };

// Full quality, one picture at a time: software 3D is far too slow to run it live.
const fine = await browser.newPage({ viewport: { width: 1280, height: 800 } });
watch(fine, "full quality");
await step("full quality", async () => { await open(fine, "high"); });
await fine.evaluate(() => {
  window.canyon.view.hold(true);
  document.getElementById("ui").style.display = "none";
}).catch(() => {});
const keep = async (name) => {
  const png = await fine.evaluate(() => { const { view } = window.canyon; view.still(); return view.canvas.toDataURL("image/png"); });
  writeFileSync(`pictures/${name}.png`, Buffer.from(png.split(",")[1], "base64"));
};
await step("a clear afternoon", () => sky(fine, "clear", 18, 215));
for (const [name, where] of Object.entries(VIEWS)) await step(name, async () => {
  await look(fine, ...where);
  await fine.evaluate(() => window.canyon.view.arrive());
  await look(fine, ...where); // the ground under the camera may be finer now
  await fine.evaluate(() => window.canyon.view.arrive());
  await fine.evaluate(() => { for (let k = 0; k < 3; k++) window.canyon.view.still(); });
  await keep(name);
});
for (const [kind, [hour, day]] of Object.entries(SKIES)) await step(`${kind} at full quality`, async () => {
  await look(fine, ...VIEWS[kind === "snow" || kind === "rain" ? "view-trees-close" : "view-homes"]);
  await sky(fine, kind, hour, day);
  await fine.evaluate(() => window.canyon.view.arrive());
  await keep(`weather-${kind}`);
});
await fine.close();

/** Both screens as someone sees them: the real weather, its menu, then each kind, and what a picture costs in each. */
for (const [name, options] of Object.entries({ computer: { viewport: { width: 1280, height: 800 } }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } })) {
  const page = await browser.newPage(options);
  watch(page, name);
  await step(name, async () => {
    await open(page, "low");
    await page.waitForFunction(() => /°F/.test(document.getElementById("weather").textContent));
    log.push(`${name}: the weather is "${await page.innerText("#weather")}"`);
    await page.evaluate(() => { window.canyon.view.hold(true); delete document.body.dataset.sharp; }); // no trading sharpness for speed while timing
    await sky(page);
    await snap(page, `${name}-now`);
    await page.click("#weather");
    await snap(page, `${name}-menu`);
    await page.click("#weather");
    const cost = () => page.evaluate(() => {
      const { view } = window.canyon, gl = view.renderer.getContext(), T = [];
      for (let k = 0; k < 9; k++) { const t = performance.now(); view.onFrame(0.016); view.still(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); T.push(performance.now() - t); }
      const { render } = view.renderer.info;
      return `${T.sort((a, b) => a - b)[4].toFixed(0)} ms, ${render.calls} calls, ${render.triangles} triangles`;
    });
    for (const [kind, [hour, day]] of Object.entries(SKIES)) {
      await sky(page, kind, hour, day);
      log.push(`${name}, ${kind}: ${await cost()}`);
      await snap(page, `${name}-${kind}`);
    }
  });
  await page.close();
}
await browser.close();
log.push(bad ? `${bad} problems` : "No problems");
console.log(log.lines.join("\n"));
process.exit(bad ? 1 : 0);
