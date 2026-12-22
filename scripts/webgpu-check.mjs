// Opens the WebGPU smoke test page in a real Chrome, checks it draws, times it and takes pictures. Run by
// .github/workflows/webgpu-test.yml. To run it yourself: `npm run dev`, then `node scripts/webgpu-check.mjs`.
// Writes pictures/webgpu-*.jpg and pictures/webgpu.json. Times come from waiting for the graphics card to finish each frame.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const url = process.env.TEST_URL ?? "http://127.0.0.1:5173/webgpu-test.html", soft = process.env.SOFTWARE === "1";
mkdirSync("pictures", { recursive: true });
// Chrome with software 3D has no WebGPU, so that run checks that the page still works and shows today's smoke.
const args = soft ? ["--disable-features=WebGPU,WebGPUService", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"] : ["--ignore-gpu-blocklist"];
const browser = await chromium.launch({ channel: "chrome", headless: process.env.HEADED !== "1", args });
const report = { browser: browser.version(), runs: [], problems: [] };
const note = (level, text) => console.log(`::${level}::${text.replaceAll("\n", " ").slice(0, 3000)}`);

async function run(name, options, query, pictures) {
  const page = await browser.newPage(options), out = { name };
  page.setDefaultTimeout(400_000);
  page.on("console", (m) => { if (m.type() === "error") report.problems.push(`${name}: ${m.text().slice(0, 600)}`); });
  page.on("pageerror", (e) => report.problems.push(`${name} crashed: ${e.message}`));
  try {
    await page.goto(url + query);
    await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 240_000 }).catch(async () => { throw new Error(`stuck at: ${await page.textContent("#loading-what")}`); });
    Object.assign(out, await page.evaluate(async ({ soft, pictures }) => {
      const s = window.smokeTest;
      if (!s) return { failed: document.getElementById("loading-what").textContent };
      s.hold();
      await new Promise((ok) => setTimeout(ok, 300));
      const gl = s.land.inside.renderer.getContext(), px = new Uint8Array(4);
      const card = gl.getExtension("WEBGL_debug_renderer_info"), info = s.device.adapterInfo ?? {};
      const done = async () => { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); await s.device?.queue?.onSubmittedWorkDone?.(); };
      const res = { why: s.why, webgl: gl.getParameter(card ? card.UNMASKED_RENDERER_WEBGL : gl.RENDERER), webgpu: `${info.vendor} ${info.architecture} ${info.description}`, size: [s.view.canvas.width, s.view.canvas.height], ms: {}, shots: {}, small: {} };
      await s.view.arrive();
      const time = async (mode, n) => {
        s.set(mode);
        if (mode === "new") { s.draw(0.001); s.catchUp(); await done(); }
        for (let k = 0; k < (soft ? 1 : 30); k++) { s.draw(1 / 60); await done(); }
        const each = [];
        for (let k = 0; k < n; k++) { const t = performance.now(); s.draw(1 / 60); await done(); each.push(performance.now() - t); }
        each.sort((a, b) => a - b);
        res.ms[mode] = [each[n >> 1], each[Math.floor(n * 0.95)]].map((v) => +v.toFixed(1));
      };
      const n = soft ? 1 : 150;
      await time("today", n);
      if (s.smoke) await time("new", n);
      await new Promise((ok) => setTimeout(ok, 300));
      res.card = s.smoke?.took;
      if (pictures) for (const mode of s.smoke ? ["today", "new"] : ["today"]) {
        s.set(mode);
        s.draw(0.001);
        const c = document.createElement("canvas"), from = mode === "new" ? document.getElementById("new") : s.view.canvas;
        Object.assign(c, { width: from.width, height: from.height });
        c.getContext("2d").drawImage(from, 0, 0); // in the same turn as the drawing, or it may be gone
        res.shots[mode] = c.toDataURL("image/jpeg", 0.85);
        const t = document.createElement("canvas"), k = Math.min(1, 440 / Math.max(c.width, c.height));
        Object.assign(t, { width: Math.round(c.width * k), height: Math.round(c.height * k) });
        t.getContext("2d").drawImage(c, 0, 0, t.width, t.height);
        for (let q = 0.75; (res.small[mode] = t.toDataURL("image/jpeg", q)).length > 25000 && q > 0.2;) q -= 0.1;
      }
      return res;
    }, { soft, pictures }));
    for (const [mode, data] of Object.entries(out.shots ?? {})) writeFileSync(`pictures/webgpu-${name}-${mode}.jpg`, Buffer.from(data.split(",")[1], "base64"));
    // A small copy in the run's notes, in pieces, for reading where downloads are blocked.
    const level = { computer: "notice", "phone-size": "warning" }[name];
    if (process.env.PREVIEW === "1" && level && out.small?.new) out.small.new.split(",")[1].match(/.{1,3600}/g).slice(0, 7).forEach((part, k) => console.log(`::${level} title=${name} ${k}::${part}`));
    delete out.shots;
    delete out.small;
    if (pictures) {
      await page.evaluate(() => { window.smokeTest.set("both"); window.smokeTest.draw(0.001); });
      await page.screenshot({ path: `pictures/webgpu-${name}-page.jpg`, type: "jpeg", quality: 85, timeout: 120_000 }).catch((e) => report.problems.push(`${name} page picture: ${e.message.slice(0, 200)}`));
    }
  } catch (e) {
    out.failed = e.message.slice(0, 400);
  }
  if (soft && !out.failed && !out.why) out.failed = "expected no WebGPU here";
  if (out.failed) report.problems.push(`${name}: ${out.failed}`);
  report.runs.push(out);
  note("notice", JSON.stringify(out));
  await page.close();
}

const desk = { viewport: soft ? { width: 960, height: 600 } : { width: 1600, height: 1000 } };
await run("computer", desk, soft ? "?view=low&quality=phone" : "?view=high&quality=computer", true);
if (!soft) {
  await run("computer-finest", desk, "?view=high&quality=still", true);
  await run("phone-size", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, "?view=low&quality=phone", true);
}
await browser.close();
writeFileSync("pictures/webgpu.json", JSON.stringify(report, null, 1));
for (const p of report.problems) note("error", p);
process.exit(report.problems.length ? 1 : 0);
