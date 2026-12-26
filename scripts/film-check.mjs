// Opens the built app in a real Chrome and compares the plain look with the film look (src/scene/film.ts): that the switch
// works both ways and starts off on a phone, how long a picture takes in each, and how even a low flight is.
// To run it: `npm run build && npm run preview`, then `node scripts/film-check.mjs`. SOFTWARE=1 is for a machine with no
// graphics card, where it only checks that everything draws; NEEDED=file lists the map files that were used.
// Writes pictures/film-*.jpg and pictures/film.json. Times wait for the graphics card to finish each picture.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const url = process.env.APP_URL ?? "http://127.0.0.1:4173/", soft = process.env.SOFTWARE === "1";
mkdirSync("pictures", { recursive: true });
const args = ["--ignore-gpu-blocklist", ...(soft ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-gpu-watchdog"] : [])];
const browser = await chromium.launch({ channel: "chrome", args });
const report = { browser: browser.version(), problems: [] }, needed = new Set();
const note = (level, text) => console.log(`::${level}::${text.replaceAll("\n", " ").slice(0, 3800)}`);
const open = async (options, query) => {
  const page = await (await browser.newContext(options)).newPage();
  page.setDefaultTimeout(600_000);
  page.on("request", (r) => needed.add(new URL(r.url()).pathname));
  page.on("console", (m) => m.type() === "error" && !/404|didn't load/.test(m.text()) && report.problems.push(m.text().slice(0, 900)));
  page.on("pageerror", (e) => report.problems.push(`crashed: ${e.message}`));
  await page.goto(`${url}${query}`);
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  return page;
};
const switched = (page) => page.evaluate(() => [document.getElementById("film").getAttribute("aria-pressed"), String(window.canyon.view.filmed)].join());
const expect = (what, got, want) => got === want || report.problems.push(`${what}: ${got}, not ${want}`);

try {
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, "?quality=low");
  expect("the switch on a phone at the start", await switched(phone), "false,false");
  await phone.evaluate((soft) => soft && window.canyon.view.hold(true), soft);
  await phone.evaluate(() => document.getElementById("film").click());
  await phone.waitForFunction(() => document.getElementById("film").getAttribute("aria-pressed") === "true");
  await phone.evaluate(() => window.canyon.view.still());
  if (!soft) report.phone = await phone.evaluate(async () => {
    const { view } = window.canyon, gl = view.renderer.getContext(), px = new Uint8Array(4), out = {};
    view.hold(true);
    for (const look of ["film", "plain"]) {
      await view.setFilm(look === "film" ? {} : null);
      const each = [];
      for (let k = 0; k < 70; k++) { const t = performance.now(); view.draw(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); each.push(performance.now() - t); }
      out[look] = +each.slice(20).sort((a, b) => a - b)[25].toFixed(1);
    }
    return out;
  });
  await phone.close();

  const page = await open({ viewport: soft ? { width: 480, height: 270 } : { width: 1600, height: 900 } }, "?quality=high");
  expect("the switch on a computer at the start", await switched(page), "true,true");
  if (soft) await page.evaluate(() => window.canyon.view.hold(true));
  await page.evaluate(() => document.getElementById("film").click());
  expect("the switch after a click", await switched(page), "false,false");
  const got = await page.evaluate(async ({ soft }) => {
    const { view, first } = window.canyon, S = first.meta.size_m, gl = view.renderer.getContext(), px = new Uint8Array(4), ext = gl.getExtension("WEBGL_debug_renderer_info");
    view.hold(true);
    delete document.body.dataset.sharp; // no trading sharpness for speed while timing
    const { skies } = window.canyon;
    document.getElementById("weather-clear").click();
    skies.set(18.5, 232);
    skies.finish();
    view.onFrame = () => {}; // and the clock stands still
    const done = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px), out = { card: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER), size: [view.canvas.width, view.canvas.height], ms: {}, flight: {}, shots: {} };
    const spot = (e, n, up) => view.camera.position.clone().set(e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + up, S / 2 - n);
    const time = (n) => {
      const each = [];
      for (let k = 0; k < n; k++) { const t = performance.now(); view.draw(1 / 60); done(); each.push(performance.now() - t); }
      each.sort((a, b) => a - b);
      return [each[n >> 1], each[Math.floor(n * 0.95)], each[n - 1]].map((v) => +v.toFixed(1));
    };
    const shot = (name) => {
      view.draw(0.001);
      const c = document.createElement("canvas");
      Object.assign(c, { width: view.canvas.width, height: view.canvas.height });
      c.getContext("2d").drawImage(view.canvas, 0, 0);
      out.shots[name] = c.toDataURL("image/jpeg", 0.88);
    };
    const n = soft ? 1 : 90, warm = soft ? 1 : 20;
    const views = { road: [4215, 1735, 5, 4270, 1700, 3], woods: [2690, 1370, 28, 2800, 1465, 6], whole: null };
    for (const [where, at] of Object.entries(views)) {
      const look = () => (at ? view.flyTo(spot(at[0], at[1], at[2]), spot(at[3], at[4], at[5]), true) : view.flyHome(true));
      look(); await view.arrive(); look(); await view.arrive();
      for (const kind of ["plain", "film"]) {
        await view.setFilm(kind === "film" ? {} : null);
        time(warm);
        (out.ms[where] ??= {})[kind] = time(n);
        shot(`${where}-${kind}`);
      }
    }
    // A low flight up the canyon, with everything that has to be made or fetched on the way.
    const go = (t) => view.flyTo(spot(4400 - 1000 * t, 1700 + 800 * t, 14), spot(4300 - 1000 * t, 1780 + 800 * t, 8), true);
    if (soft) for (const t of [0, 0.1, 0.2, 0.3]) { go(t); await view.arrive(); }
    else for (const kind of ["plain", "film"]) {
      await view.setFilm(kind === "film" ? {} : null);
      const each = [];
      go(0); await view.arrive();
      time(warm);
      for (let k = 0; k < 420; k++) { go(k / 1400); const t = performance.now(); view.draw(1 / 30); done(); each.push(performance.now() - t); if (k % 10 === 0) await new Promise((ok) => setTimeout(ok)); }
      const s = each.sort((a, b) => a - b);
      out.flight[kind] = { middle: +s[210].toFixed(1), slowest5: +s[399].toFixed(1), worst: +s[419].toFixed(1) };
    }
    return out;
  }, { soft });
  for (const [k, data] of Object.entries(got.shots)) writeFileSync(`pictures/film-${k}.jpg`, Buffer.from(data.split(",")[1], "base64"));
  delete got.shots;
  Object.assign(report, got);
} catch (e) {
  report.problems.push(e.message.slice(0, 900));
}
await browser.close();
writeFileSync("pictures/film.json", JSON.stringify(report, null, 1));
if (process.env.NEEDED) writeFileSync(process.env.NEEDED, [...needed].filter((f) => f.includes("/data/")).map((f) => f.slice(1)).join("\n"));
note("notice", JSON.stringify(report));
for (const p of report.problems) note("error", p);
process.exit(report.problems.length ? 1 : 0);
