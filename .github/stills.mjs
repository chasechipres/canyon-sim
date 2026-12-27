// Temporary: what each part costs the page, and how much it asks of the graphics card, for two builds on one machine.
// Usage: node .github/stills.mjs <phone|computer> name=url [name=url]
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import * as playwright from "playwright-core";
const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".avif": "image/avif" };
const serve = (dir) => new Promise((ok) => {
  const s = createServer((q, a) => {
    const file = join(dir, normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html"));
    if (!existsSync(file)) return a.writeHead(404).end();
    a.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size });
    createReadStream(file).pipe(a);
  }).listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${s.address().port}/`));
});
const [size, ...builds] = process.argv.slice(2), phone = size === "phone", quality = phone ? "low" : "high";
const browser = await playwright.chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"] });
const options = phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1600, height: 900 } };

const shoot = async (name, url) => {
  const page = await (await browser.newContext(phone ? { viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } })).newPage();
  page.setDefaultTimeout(400_000);
  await page.goto(`${url}?quality=low`);
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  await page.waitForFunction(() => !document.querySelector("#arriving") && document.querySelector("#loading.done"));
  await page.evaluate(() => window.canyon.view.hold(true));
  for (const [what, hour, day, e, n, up, te, tn, tup] of [["opening", 17, 200, 1560, 60, 470, 2620, 1330, -90], ["trees", 15, 200, 2990, 6160, 5, 3040, 6230, 3], ["brush", 12, 200, 2600, 3300, 2, 2612, 3318, 0.4], ["home", 16, 262, 2640, 1240, 12, 2700, 1330, 2]]) {
    await page.evaluate(async ([hour, day, e, n, up, te, tn, tup]) => {
      const { view, skies, page, first } = window.canyon, half = first.meta.size_m / 2;
      document.getElementById("weather-clear").click(); skies.set(hour, day); skies.finish(); page.say("");
      document.querySelectorAll(".menu").forEach((m) => (m.hidden = true));
      for (const el of [document.getElementById("ui"), document.querySelector(".pins")]) el.style.visibility = "hidden";
      await view.terrain.under(e - half, half - n);
      for (let k = 0; k < 2; k++) {
        const at = (x, y, z) => view.camera.position.clone().set(x - half, view.terrain.heightAt(x - half, half - y) + z, half - y);
        view.flyTo(at(e, n, up), at(te, tn, tup), true);
        view.drift.still();
        await view.arrive();
      }
      view.time.value = 5; view.eyeUp = 1;
      for (let k = 0; k < 4; k++) view.draw(0);
    }, [hour, day, e, n, up, te, tn, tup]);
    console.log(`IMAGE ${size}|${what}|${name}|data:image/png;base64,${(await page.screenshot({ type: "png", timeout: 400_000 })).toString("base64")}`);
  }
  await page.close();
};
for (const b of builds) { const [name, dir] = b.split(/=(.*)/); await shoot(name, await serve(dir)); }
await browser.close();
process.exit(0);
