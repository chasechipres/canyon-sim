// Opens the built app in a real Chrome and compares the plain look with the film look (src/scene/film.ts) on Tollgate
// Canyon Road and over the whole canyon: how long a picture takes in each, what each part costs, and how even a ride is.
// To run it yourself: `npm run build && npm run preview`, then `node scripts/film-check.mjs`. SOFTWARE=1 is for a machine
// with no graphics card, where it only checks that everything draws; NEEDED=file lists the map files that were used.
// Writes pictures/film-*.jpg and pictures/film.json. Times wait for the graphics card to finish each picture.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const url = process.env.APP_URL ?? "http://127.0.0.1:4173/", soft = process.env.SOFTWARE === "1";
mkdirSync("pictures", { recursive: true });
const args = ["--ignore-gpu-blocklist", ...(soft ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-gpu-watchdog"] : [])];
const browser = await chromium.launch({ channel: "chrome", args });
const page = await (await browser.newContext({ viewport: soft ? { width: 480, height: 270 } : { width: 1600, height: 900 } })).newPage();
const report = { browser: browser.version(), problems: [] }, needed = new Set();
const note = (level, text) => console.log(`::${level}::${text.replaceAll("\n", " ").slice(0, 3800)}`);
page.setDefaultTimeout(600_000);
page.on("request", (r) => needed.add(new URL(r.url()).pathname));
page.on("console", (m) => m.type() === "error" && !/404|didn't load/.test(m.text()) && report.problems.push(m.text().slice(0, 900)));
page.on("pageerror", (e) => report.problems.push(`crashed: ${e.message}`));
try {
  await page.goto(`${url}?quality=high&look=film&road=Tollgate Canyon Road`);
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  const got = await page.evaluate(async ({ soft }) => {
    const { view } = window.canyon, ride = view.ride, gl = view.renderer.getContext(), px = new Uint8Array(4), ext = gl.getExtension("WEBGL_debug_renderer_info");
    view.hold(true);
    delete document.body.dataset.sharp; // no trading sharpness for speed while timing
    const done = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px), out = { card: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER), size: [view.canvas.width, view.canvas.height], ms: {}, parts: {}, ride: {}, shots: {} };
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
    const n = soft ? 1 : 90, warm = soft ? 1 : 12, spots = { up: [620, 1], down: [520, -1], whole: null };
    ride.speed = 0;
    for (const [where, at] of Object.entries(spots)) {
      if (at) { ride.at = at[0]; ride.speed = 1e-4 * at[1]; view.ride = ride; }
      else { view.ride = null; view.flyTo(view.home.at, view.home.aim, true); }
      view.draw(0); await view.arrive(); view.draw(0); await view.arrive();
      for (const look of ["plain", "film"]) {
        await view.setFilm(look === "film" ? {} : null);
        time(warm);
        (out.ms[where] ??= {})[look] = time(n);
        shot(`${where}-${look}`);
      }
      if (where === "down" && !soft) for (const part of ["sky", "shadows", "haze", "corners", "grade", "blur", "roadside"]) {
        await view.setFilm({ [part]: false });
        time(warm);
        out.parts[part] = +(out.ms.down.film[0] - time(45)[0]).toFixed(1);
      }
    }
    // Along the road at 9 m/s, with everything that has to be made or fetched on the way.
    for (const look of ["plain", "film"]) {
      await view.setFilm(look === "film" ? {} : null);
      Object.assign(ride, { at: 1000, speed: -9 });
      view.ride = ride;
      if (soft) { for (let d = 1000; d > 760; d -= 60) { ride.at = d; view.draw(0); await view.arrive(); } continue; }
      view.draw(0); await view.arrive();
      time(warm);
      ride.at = 1000;
      const each = [];
      for (let k = 0; k < 420; k++) { const t = performance.now(); view.draw(1 / 30); done(); each.push(performance.now() - t); if (k % 10 === 0) await new Promise((ok) => setTimeout(ok)); }
      const s = [...each].sort((a, b) => a - b);
      out.ride[look] = { middle: +s[210].toFixed(1), slowest5: +s[399].toFixed(1), worst: +s[419].toFixed(1) };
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
