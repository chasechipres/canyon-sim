// Temporary: a fire watched at 1 hour a second, and the same moments of it before and after, printed as small pictures.
import * as playwright from "playwright-core";
const soft = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader", "--enable-features=Vulkan,WebGPU"];
const kinds = { phone: ["webkit", "low", { width: 393, height: 700 }], computer: ["chromium", "high", { width: 800, height: 450 }] };
const [engine, quality, viewport] = kinds[process.env.KIND];
const b = await playwright[engine].launch(engine === "chromium" ? { channel: "chrome", args: soft } : {});
const p = await b.newPage({ viewport, deviceScaleFactor: 1 });
p.setDefaultTimeout(900_000);
p.on("pageerror", (e) => console.error(`crash: ${e.message}`));
p.on("console", (m) => /smoke|rror/.test(m.text()) && console.log(`said: ${m.text().slice(0, 300)}`));
await p.addInitScript(() => { if (window.GPUAdapterInfo) Object.defineProperty(GPUAdapterInfo.prototype, "isFallbackAdapter", { get: () => false }); });
await p.goto(`http://127.0.0.1:4173/?quality=${quality}`);
await p.waitForSelector("body[data-sharp]", { state: "attached" });
await p.evaluate(async () => {
  const { view } = window.canyon;
  delete document.body.dataset.sharp;
  view.hold(true);
  view.sharp = 1;
  view.resize();
  view.controls.autoRotate = view.controls.enableDamping = false;
  view.controls.update();
  window.wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  window.light = async () => {
    const c = window.canyon, s = c.session;
    while (!s.ready) await wait(50);
    const [x, z] = c.app.world(2105, 595);
    await c.app.reach(x, z, true);
    while (!s.ready) await wait(50);
    s.ignite(...c.app.cell(x, z));
  };
  await window.canyon.page.open("wildfire");
  await window.light();
  window.canyon.session.playing = false;
  for (let k = 0; k < 100 && !view.layer; k++) await wait(100);
});
console.log("fuller smoke:", await p.evaluate(() => (window.canyon.view.layer ? "yes" : window.canyon.view.whySimple)));
if (process.env.PART === "pace") {
  // What the browser's page processes hold, MB.
  let most = 0;
  const { execSync } = await import("node:child_process"), held = () => execSync("ps -eo rss,comm,args").toString().split("\n").filter((l) => /WebKitWebProcess|WPEWebProcess|MiniBrowser.*Web|WebProcess/.test(l)).reduce((a, l) => a + parseInt(l) / 1e3, 0);
  console.log(`held before playing: ${held().toFixed(0)} MB`);
  const watch = setInterval(() => (most = Math.max(most, held())), 500);
  const out = await p.evaluate(async () => {
    const { session: s, view } = window.canyon, lines = [], start = performance.now();
    s.speed = 3600;
    s.playing = true;
    let last = start, mark = start, times = [], still = 0, longest = 0, smoke = 0, was = s.now;
    while (performance.now() - start < 60e3) {
      const t = performance.now(), dt = Math.min(0.06, (t - last) / 1000);
      last = t;
      view.onFrame(dt);
      const u = performance.now();
      view.layer?.wants(view.now);
      const e = performance.now();
      smoke += e - u;
      times.push(e - t);
      if (s.now > was) { longest = Math.max(longest, still); still = 0; } else still += dt;
      was = s.now;
      if (t - mark > 5000) {
        times.sort((a, c) => a - c);
        lines.push(`${Math.round((t - start) / 1000)} s: at ${(s.now / 3600).toFixed(2)} h, worked out to ${(s.ahead / 3600).toFixed(2)} h, ${(s.stats.burnedHa * 2.471).toFixed(0)} acres; chores ${(times.reduce((a, c) => a + c, 0) / times.length).toFixed(2)} ms a picture (smoke ${(smoke / times.length).toFixed(2)}), worst ${times[times.length - 1].toFixed(0)}, over 16 ms ${times.filter((x) => x > 16).length} of ${times.length}; stood still ${longest.toFixed(2)} s; the page holds ${s.frame.count ?? s.frame.lit.length} cells of fire, ${((s.frame.lit.byteLength + s.frame.look.byteLength + (s.frame.order?.byteLength ?? 0)) / 1e6).toFixed(1)} MB`);
        mark = t; times = []; longest = smoke = 0;
      }
      await wait(8);
    }
    return lines.join("\n");
  });
  clearInterval(watch);
  console.log(out);
  console.log(`held at most while playing: ${most.toFixed(0)} MB, at the end ${held().toFixed(0)} MB`);
} else {
  const VIEWS = { fire: [1750, 250, 160, 2150, 800, 0], firenear: [2050, 560, 22, 2150, 700, 0], opening: [1450, 150, 330, 2650, 1450, 0] };
  await p.evaluate(async () => {
    const { session: s, view } = window.canyon;
    // A minute at a time, as it comes while watching.
    for (let t = 600; t <= 10800; t += 600) { while (s.ahead < t) { s.send({ type: "until", t }); await wait(30); } if (t <= 3600) { s.seek(t); view.setMoment(t, 0); view.layer?.wants(t); } }
    s.seek(3600);
    view.onFrame(0.01);
    view.onFrame = () => {};
    view.setTime(new Date("2026-08-20T17:00-06:00"), 0);
    view.plume.group.visible = false;
  });
  for (const at of [3600, 10800]) for (const kind of at === 3600 ? ["simple", "full"] : ["simple"]) for (const [name, v] of Object.entries(VIEWS)) {
    if (process.env.KIND === "computer" && (kind === "full" ? name !== "fire" : at > 3600)) continue; // slow without a graphics card
    const jpg = await p.evaluate(async ([v, kind, at]) => {
      const { view } = window.canyon, S = view.meta.size_m, spot = (e, n, up) => { const x = e - S / 2, z = S / 2 - n; return view.camera.position.clone().set(x, view.terrain.heightAt(x, z) + up, z); };
      const layer = (window.kept ??= view.layer);
      if (kind === "full" && !layer) return "";
      view.layer = null;
      view.setMoment(at, 0);
      for (let k = 0; k < 2; k++) { view.flyTo(spot(v[0], v[1], v[2]), spot(v[3], v[4], v[5]), true); await view.arrive(); view.still(); await wait(1500); }
      await view.arrive();
      if (kind === "full") view.layer = layer;
      for (let k = 0; k < 3; k++) { view.fire.uniforms.uTime.value = k; if (layer) layer.flicker = k; view.still(); }
      const c = document.createElement("canvas"), from = kind === "full" && !layer.canvas.hidden ? layer.canvas : view.canvas;
      Object.assign(c, { width: from.width, height: from.height });
      c.getContext("2d").drawImage(from, 0, 0);
      view.layer = layer;
      return c.toDataURL("image/jpeg", 0.75);
    }, [v, kind, at]);
    if (jpg) console.log(`PIC ${name}-${kind}-${at / 3600}h ${jpg.split(",")[1]}`);
  }
}
await b.close();
