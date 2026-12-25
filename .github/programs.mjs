// Temporary: which drawing code gets made when, along the speed test's flight, at a phone's settings.
import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "chrome", args: ["--disable-gpu-watchdog", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 220, height: 410 }, deviceScaleFactor: 1 });
p.setDefaultTimeout(1_500_000);
p.on("pageerror", (e) => console.error(`crash: ${e.message}`));
await p.goto("http://127.0.0.1:4173/?quality=low&look=plain");
await p.waitForSelector("body[data-sharp]", { state: "attached" });
await p.evaluate(async () => {
  const { view } = window.canyon;
  delete document.body.dataset.sharp;
  view.hold(true);
  view.controls.autoRotate = view.controls.enableDamping = false;
  window.wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  window.seen = new Set();
  window.fresh = (when) => {
    const out = [];
    for (const g of view.renderer.info.programs) if (!window.seen.has(g.id)) {
      window.seen.add(g.id);
      // Who uses it.
      const who = new Set();
      view.scene.traverse((o) => { for (const m of [o.material, o.customDepthMaterial].flat()) if (m && view.renderer.properties?.get(m)?.programs?.has?.(g.cacheKey)) who.add(`${o.parent?.name || ""}/${o.name || o.type}`); });
      out.push(`   ${g.id} ${g.name || g.type} ${g.cacheKey.split(",").filter((x) => x.length < 40).slice(0, 12).join(" ")} :: ${[...who].slice(0, 3)}`);
    }
    return `${when}: ${out.length} new of ${view.renderer.info.programs.length}\n${out.join("\n")}`;
  };
});
for (let k = 0; k < 40 && !(await p.evaluate(() => window.canyon.view.detail)); k++) await p.waitForTimeout(500);
console.log(await p.evaluate(() => { window.canyon.view.still(); return window.fresh("first look, details on"); }));
const ROUTE = [[1450, 150, 330, 2650, 1450, 0], [2300, 700, 200, 2750, 1500, 10], [2600, 1100, 60, 2800, 1465, 10], [3000, 1500, 25, 3400, 1700, 10], [4000, 1700, 20, 4300, 1720, 5], [4600, 2600, 120, 4400, 3600, 20], [4300, 5600, 420, 4000, 8000, 50], [4300, 9300, 260, 3840, 10500, 0]];
for (const v of ROUTE) console.log(await p.evaluate(async (v) => {
  const { view } = window.canyon, S = view.meta.size_m, spot = (e, n, up) => { const x = e - S / 2, z = S / 2 - n; return view.camera.position.clone().set(x, view.terrain.heightAt(x, z) + up, z); };
  for (let k = 0; k < 2; k++) { view.flyTo(spot(v[0], v[1], v[2]), spot(v[3], v[4], v[5]), true); await view.arrive(); view.still(); await wait(1500); }
  view.still();
  return window.fresh(v.slice(0, 3).join());
}, v));
console.log(await p.evaluate(async () => {
  await window.canyon.page.open("wildfire");
  const c = window.canyon, s = c.session, { view } = c;
  while (!s.ready) await wait(50);
  const [x, z] = c.app.world(2105, 595);
  await c.app.reach(x, z, true);
  while (!s.ready) await wait(50);
  s.ignite(...c.app.cell(x, z));
  s.send({ type: "until", t: 3600 });
  while (s.ahead < 3600) await wait(50);
  s.seek(3600);
  const S = view.meta.size_m; const at = (e, n, up) => view.camera.position.clone().set(e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + up, S / 2 - n);
  view.flyTo(at(1750, 250, 160), at(2150, 800, 0), true); await view.arrive(); view.still(); await wait(500); view.still();
  return window.fresh("a fire, an hour in");
}));
await b.close();
