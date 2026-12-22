import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
mkdirSync("check-out", { recursive: true });
const lines = [], say = (x) => { lines.push(x); console.log(x); writeFileSync("check-out/log.txt", lines.join("\n") + "\n"); };
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const VIEWS = { oak: [1650, 2085, 5, 1675, 2115, 1.5], meadow: [1853.8, 6711.8, 4.2, 1862, 6716, 0], road: [-5996, 2905, 5, -6012, 2962, 0] };
for (const [who, size, q] of [["phone", { width: 420, height: 800 }, "low"], ["full", { width: 1100, height: 700 }, "high"]]) {
  const page = await browser.newPage({ viewport: size }); page.setDefaultTimeout(240_000);
  page.on("console", (m) => m.type() !== "debug" && say(`[${who} ${m.type()}] ${m.text()}`)); page.on("pageerror", (e) => say(`[${who} crash] ${e.message}`));
  try {
    let t = Date.now(); await page.goto(`http://127.0.0.1:4173/?quality=${q}&detail=fine`);
    await page.waitForFunction(() => window.canyon || document.body.dataset.sharp, null, {}).catch(() => {});
    await page.waitForSelector("body[data-sharp]", { state: "attached" }); say(`${who} ready ${(Date.now() - t) / 1000} s`);
    await page.evaluate(() => { delete document.body.dataset.sharp; window.canyon.view.hold(true); });
    await page.screenshot({ path: `check-out/${who}-start.png`, timeout: 240_000 });
    for (const [name, p] of Object.entries(VIEWS)) {
      t = Date.now();
      const info = await page.evaluate(async ([x, y, up, tx, ty, tup]) => {
        const { view, app } = window.canyon, S = app.land.info.size, at = (e, n, h) => [e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + h, S / 2 - n];
        const go = () => view.flyTo(view.camera.position.clone().set(...at(x, y, up)), view.controls.target.clone().set(...at(tx, ty, tup)), true);
        view.setTime(new Date("2026-08-20T21:00:00Z"), 0); view.onFrame = () => {};
        go(); await view.arrive(); go(); await view.arrive(); view.still(); view.still();
        return { detail: view.detail, trees: view.forest.drawn, homes: view.buildings.drawn, err: view.renderer.getContext().getError(), aa: view.renderer.getContext().getContextAttributes().antialias };
      }, p);
      await page.screenshot({ path: `check-out/${who}-${name}.png`, timeout: 240_000 });
      say(`${who} ${name} ${(Date.now() - t) / 1000} s ${JSON.stringify(info)}`);
    }
    await page.click("#detail"); await page.waitForTimeout(500);
    say(`${who} after pressing Detail: ${await page.evaluate(() => [window.canyon.view.detail, document.getElementById("detail").getAttribute("aria-pressed")].join())}`);
  } catch (e) { say(`${who} FAILED ${e.message.split("\n")[0]}`); }
  await page.close();
}
await browser.close();
