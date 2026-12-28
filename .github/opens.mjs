// Temporary: how long the loading screen stays with software drawing, over and over.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import * as playwright from "playwright-core";
const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" }, [name, dir] = process.argv.slice(2);
createServer((q, a) => { const f = join(dir, normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html")); if (!existsSync(f)) return a.writeHead(404).end(); a.writeHead(200, { "content-type": kinds[extname(f)] ?? "application/octet-stream", "content-length": statSync(f).size }); createReadStream(f).pipe(a); }).listen(4190, "127.0.0.1");
for (let k = 0; k < 5; k++) {
  const browser = await playwright.chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }), page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { window.__long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => e.duration > 3000 && __long.push([Math.round(e.startTime / 1000), Math.round(e.duration / 1000)]))).observe({ entryTypes: ["longtask"] }); });
  const t = Date.now();
  await page.goto("http://127.0.0.1:4190/?quality=low", { waitUntil: "commit" });
  const ok = await page.waitForSelector("#loading.done", { state: "attached", timeout: 150_000 }).then(() => true, () => false), took = ((Date.now() - t) / 1000).toFixed(1);
  console.log(`OPENS ${name} ${ok ? took : "NEVER"} ${await page.evaluate(() => JSON.stringify({ long: __long, sharp: canyon.view.sharp, detail: canyon.view.detail, says: document.querySelector(".hint").textContent.slice(0, 40) }))}`);
  await browser.close();
}
process.exit(0);
