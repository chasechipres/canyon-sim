// Opens the built app in a real Chrome and checks the smoke and flames: the fuller ones where there's a graphics card,
// the simple ones where there isn't. Times both and takes pictures. Run by .github/workflows/webgpu.yml. To run it
// yourself: `npm run build && npm run preview`, then `node scripts/webgpu-check.mjs`.
// SOFTWARE=1 is for a machine with no graphics card: it checks the fallback. SOFTWARE=2 has the processor draw the fuller
// smoke there, small and very slowly, to see that it works at all. NEEDED=file writes the list of map files that were asked for.
// Writes pictures/smoke-*.jpg and pictures/smoke.json. Times wait for the graphics card to finish each picture.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const url = process.env.APP_URL ?? "http://127.0.0.1:4173/", soft = Number(process.env.SOFTWARE ?? 0), slow = soft === 2;
mkdirSync("pictures", { recursive: true });
const args = soft ? [...(slow ? ["--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"] : ["--disable-features=WebGPU,WebGPUService"]), "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"] : ["--ignore-gpu-blocklist"];
const browser = await chromium.launch({ channel: "chrome", args });
const report = { browser: browser.version(), runs: [], problems: [] }, needed = new Set();
const note = (level, text, title = "") => console.log(`::${level}${title && ` title=${title}`}::${text.replaceAll("\n", " ").slice(0, 3800)}`);
/** Metres east and north of the region's corner and above the ground: where to stand, and where to look. */
const VIEWS = { whole: [1100, -100, 520, 2900, 1700, 60], home: [2690, 1370, 28, 2800, 1465, 6] };

async function run(name, quality, options, views) {
  const context = await browser.newContext(options), page = await context.newPage(), out = { name, ms: {} };
  page.setDefaultTimeout(200_000);
  page.on("request", (r) => needed.add(new URL(r.url()).pathname));
  // The short copy of the map on the Mac lacks files nobody looks at.
  page.on("console", (m) => m.type() === "error" && !/404|didn't load/.test(m.text()) && report.problems.push(`${name}: ${m.text().slice(0, 600)}`));
  page.on("console", (m) => /smoke/.test(m.text()) && (out.said = [...(out.said ?? []), m.text().slice(0, 300)]));
  page.on("pageerror", (e) => report.problems.push(`${name} crashed: ${e.message}`));
  try {
    await page.goto(`${url}?quality=${quality}${slow ? "&smoke=full" : ""}`);
    await page.waitForSelector("body[data-sharp]", { state: "attached" });
    await page.waitForFunction(() => window.canyon?.session.ready);
    await page.evaluate(async ({ soft }) => {
      const { app, session, view } = window.canyon;
      if (soft) view.hold(true);
      const [x, z] = app.world(2105, 595);
      await app.reach(x, z, true);
      while (!session.ready) await new Promise((ok) => setTimeout(ok, 50));
      session.ignite(...app.cell(x, z));
      session.send({ type: "until", t: 2160 });
      session.playing = false;
      while (session.ahead < 2160) await new Promise((ok) => setTimeout(ok, 50));
      session.seek(2100);
      if (soft !== 1) for (let k = 0; k < 600 && !view.layer; k++) await new Promise((ok) => setTimeout(ok, 100));
      view.hold(true);
      delete document.body.dataset.sharp; // no trading sharpness for speed while timing
      document.getElementById("ui").style.display = "none";
    }, { soft });
    for (const [where, at] of Object.entries(views)) {
      const got = await page.evaluate(async ({ at, soft }) => {
        const { view, app, session } = window.canyon, S = app.land.info.size, spot = (e, n, up) => [e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + up, S / 2 - n];
        const [x, y, up, tx, ty, tup] = at, look = () => view.flyTo(view.camera.position.clone().set(...spot(x, y, up)), view.controls.target.clone().set(...spot(tx, ty, tup)), true);
        look(); await view.arrive(); look(); await view.arrive();
        const layer = view.layer, r = view.renderer, gl = r.getContext(), px = new Uint8Array(4), res = { ms: {}, shots: {}, small: {} };
        const done = async () => { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); if (layer) await layer.device.queue.onSubmittedWorkDone(); };
        const info = layer?.device.adapterInfo, ext = gl.getExtension("WEBGL_debug_renderer_info");
        Object.assign(res, { card: `${gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)} / ${info ? `${info.vendor} ${info.architecture}` : "no WebGPU"}`, size: [view.canvas.width, view.canvas.height] });
        session.speed = 1;
        for (const kind of layer ? ["simple", "full"] : ["simple"]) {
          view.layer = kind === "full" ? layer : null;
          session.seek(2100);
          session.playing = true;
          for (let k = 0; k < (soft ? 1 : 60); k++) {
            view.draw(1 / 30); // the sky fills
            if (soft && kind === "full") layer.catchUp = 0; // or it would take minutes
            await done();
          }
          const each = [], n = soft ? 1 : 150;
          for (let k = 0; k < n; k++) { const t = performance.now(); view.draw(1 / 60); await done(); each.push(performance.now() - t); }
          each.sort((a, b) => a - b);
          res.ms[kind] = [each[n >> 1], each[Math.floor(n * 0.95)]].map((v) => +v.toFixed(1));
          view.draw(0.001);
          const c = document.createElement("canvas"), from = kind === "full" ? layer.canvas : view.canvas;
          Object.assign(c, { width: from.width, height: from.height });
          c.getContext("2d").drawImage(from, 0, 0); // in the same turn as the drawing, or it may be gone
          res.shots[kind] = c.toDataURL("image/jpeg", 0.85);
          const t = document.createElement("canvas"), k = Math.min(1, 440 / Math.max(c.width, c.height));
          Object.assign(t, { width: Math.round(c.width * k), height: Math.round(c.height * k) });
          t.getContext("2d").drawImage(c, 0, 0, t.width, t.height);
          for (let q = 0.75; (res.small[kind] = t.toDataURL("image/jpeg", q)).length > 21000 && q > 0.2;) q -= 0.1;
        }
        view.layer = layer;
        res.full = view.full;
        return res;
      }, { at, soft });
      for (const [kind, data] of Object.entries(got.shots)) writeFileSync(`pictures/smoke-${name}-${where}-${kind}.jpg`, Buffer.from(data.split(",")[1], "base64"));
      // A small copy in the run's notes, in pieces, for reading where downloads are blocked.
      const level = { "computer whole": "notice", "phone whole": slow ? "notice" : "warning" }[`${name} ${where}`];
      if (process.env.PREVIEW === "1" && level && got.small.full) got.small.full.split(",")[1].match(/.{1,3600}/g).forEach((part, k) => note(level, part, `${name} ${k}`));
      Object.assign(out, { card: got.card, size: got.size, full: got.full });
      out.ms[where] = got.ms;
    }
    if (soft === 1 && out.full) out.failed = "expected the simple smoke here";
    if (soft !== 1 && !out.full) out.failed = "the fuller smoke never came";
  } catch (e) {
    out.failed = e.message.slice(0, 500);
  }
  if (out.failed) report.problems.push(`${name}: ${out.failed}`);
  report.runs.push(out);
  note("notice", JSON.stringify(out));
  await context.close();
}

if (!slow) await run("computer", "high", { viewport: soft ? { width: 640, height: 400 } : { width: 1600, height: 1000 } }, VIEWS);
await run("phone", "low", { viewport: slow ? { width: 360, height: 300 } : { width: 390, height: 844 }, deviceScaleFactor: soft ? 1 : 3, isMobile: true, hasTouch: true }, { whole: VIEWS.whole });
await browser.close();
writeFileSync("pictures/smoke.json", JSON.stringify(report, null, 1));
if (process.env.NEEDED) writeFileSync(process.env.NEEDED, [...needed].filter((f) => f.includes("/data/")).map((f) => f.slice(1)).join("\n"));
for (const p of report.problems) note("error", p);
process.exit(report.problems.length ? 1 : 0);
