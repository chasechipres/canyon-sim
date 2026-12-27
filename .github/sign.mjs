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

// Pictures of the page itself, as it loads and in other light.
const url = await serve(builds.at(-1).split("=")[1]);
const page = await (await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } }) })).newPage();
page.setDefaultTimeout(400_000);
const shot = async (what) => console.log(`IMAGE ${size}|${what}|new|data:image/jpeg;base64,${(await page.screenshot({ type: "jpeg", quality: 80, timeout: 400_000 })).toString("base64")}`);
await page.goto(`${url}?quality=low`, { waitUntil: "commit" });
await page.waitForFunction(() => document.querySelector("#loading .ring"));
await shot("0 before the first look");
await page.waitForSelector("#loading.done", { state: "attached" });
await page.waitForTimeout(900);
await shot("1 loading");
await page.waitForSelector("#arriving", { state: "detached" });
await shot("2 loaded");
await page.evaluate(() => window.canyon.view.hold(true));
for (const [what, kind, hour, day] of [["3 night", "clear", 23, 200], ["4 snow", "snow", 12, 15], ["5 snow at night", "snow", 23, 15], ["6 low sun", "clear", 18.5, 262]]) {
  await page.evaluate(([kind, hour, day]) => {
    const { view, skies, page } = window.canyon;
    document.getElementById(`weather-${kind}`).click(); skies.set(hour, day); skies.finish(); page.say("");
    document.querySelectorAll(".menu").forEach((m) => (m.hidden = true));
    if (!document.getElementById("arriving")) document.getElementById("ui").insertAdjacentHTML("beforeend", '<div id="arriving" role="status"><i class="ring"></i><span>Loading the canyon</span></div>');
    for (let k = 0; k < 3; k++) view.draw(0.05);
  }, [kind, hour, day]);
  await shot(what);
}
await browser.close();
process.exit(0);
