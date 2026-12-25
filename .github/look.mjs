// Temporary: the same views before and after, printed as small pictures.
import * as playwright from "playwright-core";
const soft = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const kinds = { phone: ["webkit", "low", { width: 393, height: 700 }], computer: ["chromium", "high", { width: 800, height: 450 }] };
const VIEWS = { opening: [1450, 150, 330, 2650, 1450, 0], homes: [2920, 1000, 130, 2750, 1500, 10], ground: [2690, 1370, 28, 2800, 1465, 6], road: [4215, 1735, 5, 4270, 1700, 3] };
const [engine, quality, viewport] = kinds[process.env.KIND];
const b = await playwright[engine].launch(engine === "chromium" ? { channel: "chrome", args: soft } : {});
const p = await b.newPage({ viewport, deviceScaleFactor: 1 });
p.setDefaultTimeout(600_000);
p.on("pageerror", (e) => console.error(`crash: ${e.message}`));
await p.goto(`http://127.0.0.1:4173/?quality=${quality}&smoke=simple`);
await p.waitForSelector("body[data-sharp]", { state: "attached" });
await p.evaluate(() => { const { view } = window.canyon; delete document.body.dataset.sharp; view.hold(true); view.sharp = 1; view.resize(); view.controls.autoRotate = view.controls.enableDamping = false; view.controls.update(); window.freeze = () => { view.onFrame = () => {}; view.setTime(new Date("2026-08-20T17:00-06:00"), 0); }; window.freeze(); });
Object.assign(VIEWS, { "fire": [1750, 250, 160, 2150, 800, 0], "firenear": [2050, 560, 22, 2150, 700, 0], "fireopening": VIEWS.opening });
for (const [name, v] of Object.entries(VIEWS)) {
  if (name === "fire") await p.evaluate(async () => {
    const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), c = window.canyon;
    await c.page.open("wildfire");
    const s = c.session, ready = async () => { while (!s.ready) await wait(50); };
    await ready();
    const [x, z] = c.app.world(2105, 595);
    await c.app.reach(x, z, true);
    await ready();
    s.ignite(...c.app.cell(x, z));
    s.playing = false;
    await wait(300);
    s.send({ type: "until", t: 3600 });
    while (s.ahead < 3600) await wait(50);
    s.seek(3600);
    c.view.setMoment(3600, 0);
    window.freeze();
    c.view.plume.group.visible = false;
  });
  const jpg = await p.evaluate(async (v) => {
    const { view } = window.canyon, S = view.meta.size_m, spot = (e, n, up) => { const x = e - S / 2, z = S / 2 - n; return view.camera.position.clone().set(x, view.terrain.heightAt(x, z) + up, z); };
    for (let k = 0; k < 2; k++) { view.flyTo(spot(v[0], v[1], v[2]), spot(v[3], v[4], v[5]), true); await view.arrive(); view.still(); await new Promise((ok) => setTimeout(ok, 1500)); }
    await view.arrive();
    for (let k = 0; k < 4; k++) { view.fire.uniforms.uTime.value = k; view.still(); }
    return view.canvas.toDataURL("image/jpeg", 0.75);
  }, v);
  console.log(`PIC ${name} ${jpg.split(",")[1]}`);
}
await b.close();
