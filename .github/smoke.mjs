// Temporary: the same moments of a fire at a phone's size with the smoke as it is on main, the lighter one and the simple one.
import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "chrome", args: ["--disable-gpu-watchdog", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader", "--enable-features=Vulkan,WebGPU"] });
const p = await b.newPage({ viewport: { width: 440, height: 820 }, deviceScaleFactor: 2 });
p.setDefaultTimeout(1_500_000);
p.on("pageerror", (e) => console.error(`crash: ${e.message}`));
p.on("console", (m) => /smoke|rror|WGSL|alid/.test(m.text()) && console.log(`said: ${m.text().slice(0, 900)}`));
await p.addInitScript(() => { if (window.GPUAdapterInfo) Object.defineProperty(GPUAdapterInfo.prototype, "isFallbackAdapter", { get: () => false }); });
await p.goto("http://127.0.0.1:4173/?quality=low&look=plain");
await p.waitForSelector("body[data-sharp]", { state: "attached" });
await p.evaluate(async () => {
  const { view } = window.canyon;
  delete document.body.dataset.sharp;
  view.hold(true);
  view.insist = true;
  view.sharp = 0.2;
  view.resize();
  view.controls.autoRotate = view.controls.enableDamping = false;
  view.controls.update();
  window.wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  await window.canyon.page.open("wildfire");
  const c = window.canyon, s = c.session;
  while (!s.ready) await wait(50);
  const [x, z] = c.app.world(2105, 595);
  await c.app.reach(x, z, true);
  while (!s.ready) await wait(50);
  s.spec.starts.length ? s.clear() : 0;
  s.ignite(...c.app.cell(x, z));
  s.playing = false;
  for (let k = 0; k < 200 && !view.layer; k++) await wait(100);
});
const on = await p.evaluate(() => (window.canyon.view.layer ? "yes" : window.canyon.view.whySimple));
console.log("fuller smoke:", on);
const VIEWS = { opening: [1560, 60, 470, 2650, 1450, 0], near: [1750, 250, 160, 2150, 800, 0] };
for (const cheap of [0, 1]) for (const hours of (process.env.HOURS ?? "6").split(",").map(Number)) {
  console.log(await p.evaluate(async (t) => {
    const { session: s, view } = window.canyon;
    s.send({ type: "until", t });
    while (s.ahead < t) await wait(50);
    s.seek(t);
    view.onFrame(0.01);
    view.onFrame = () => {};
    view.setTime(new Date("2026-08-20T17:00-06:00"), 0);
    return `${t / 3600} h: ${(s.stats.burnedHa * 2.471).toFixed(0)} acres`;
  }, hours * 3600));
  await p.evaluate((cheap) => { const l = (window.kept ??= window.canyon.view.layer); l.smoke.numbers[58] = cheap; l.covered = false; l.lookedAt = NaN; }, cheap);
  for (const [name, v] of Object.entries(VIEWS)) for (const kind of ["full", "simple"]) {
    if (process.env.ONLY && process.env.ONLY !== kind) continue;
    const got = await p.evaluate(async ([v, kind, t]) => {
      const { view } = window.canyon, S = view.meta.size_m, spot = (e, n, up) => { const x = e - S / 2, z = S / 2 - n; return view.camera.position.clone().set(x, view.terrain.heightAt(x, z) + up, z); };
      const layer = (window.kept ??= view.layer), said = [], device = layer?.device;
      if (kind === "full" && !layer) return { said: "none" };
      view.layer = kind === "full" ? layer : null;
      if (kind !== "full") layer?.show(false);
      view.setMoment(t, 1);
      view.sharp = 0.2;
      view.resize();
      if (layer && !layer.faked) {
        // This Chrome can't show WebGPU on a page without a graphics card, so draw into a texture and read that.
        layer.faked = true;
        layer.screen = { getCurrentTexture: () => {
          const { width, height } = layer.canvas;
          if (window.shown?.width !== width || window.shown?.height !== height) window.shown = device.createTexture({ size: [width, height], format: navigator.gpu.getPreferredCanvasFormat(), usage: 1 | 16 });
          return window.shown;
        } };
      }
      view.layer = null;
      for (let k = 0; k < 2; k++) { view.flyTo(spot(v[0], v[1], v[2]), spot(v[3], v[4], v[5]), true); await view.arrive(); view.still(); await wait(1000); }
      console.log('smoke: in place');
      view.layer = kind === 'full' ? layer : null;
      await view.arrive();
      if (kind === "full") {
        for (let k = 0; k < 26; k++) { const a = performance.now(); view.draw(1 / 12); await device.queue.onSubmittedWorkDone(); if (k < 3 || k % 8 === 0) console.log(`smoke: picture ${k} took ${Math.round(performance.now() - a)} ms`); }
      } else for (let k = 0; k < 12; k++) view.draw(1 / 12);
      view.sharp = 1;
      view.resize();
      for (let k = 0; k < 2; k++) view.draw(0.03);
      if (kind === "full") {
        layer.flicker = 5;
        const sm = layer.smoke, time = async (f) => { const a = performance.now(); f(); await device.queue.onSubmittedWorkDone(); return Math.round(performance.now() - a); };
        await device.queue.onSubmittedWorkDone();
        const light = layer.land.light(), eye = layer.land.eye(), out = device.createTexture({ size: [layer.canvas.width, layer.canvas.height], format: navigator.gpu.getPreferredCanvasFormat(), usage: 16 });
        const list = {}, was = sm.run;
        for (const f of [() => sm.draw(out.createView(), light, eye, 5), () => sm.step(2, t, light)]) {
          const calls = [];
          sm.run = (q, name, names, size) => { calls.push([name, names.map((n) => sm.tex[n]), size]); was.call(sm, q, name, names, size); };
          f();
          sm.run = was;
          await device.queue.onSubmittedWorkDone();
          for (const [name, tex, size] of calls) {
            const enc = device.createCommandEncoder(), q = enc.beginComputePass(), k = sm.kernels[name], keep = sm.view;
            let at = 0;
            sm.view = () => tex[at++].createView();
            q.setPipeline(k.pipe); q.setBindGroup(0, sm.bind(k.layout, tex.map(String), name === "smoke")); q.dispatchWorkgroups(Math.ceil(size[0] / k.group[0]), Math.ceil(size[1] / k.group[1]), Math.ceil((size[2] ?? 1) / k.group[2]));
            q.end(); sm.view = keep;
            const a = performance.now(); device.queue.submit([enc.finish()]); await device.queue.onSubmittedWorkDone();
            list[name] = (list[name] ?? 0) + performance.now() - a;
          }
        }
        said.push(Object.entries(list).sort((a, b) => b[1] - a[1]).map(([n, v]) => `${n} ${Math.round(v)}`).join(" "));
        said.push(`drawing ${await time(() => sm.draw(out.createView(), light, eye, 5))} ms, a step ${await time(() => sm.step(2, t, light))} ms, on this machine without a graphics card; canvas ${layer.canvas.width} x ${layer.canvas.height}`);
      }
      view.draw(0.001);
      const c = Object.assign(document.createElement("canvas"), { width: view.canvas.width, height: view.canvas.height }), g = c.getContext("2d");
      g.imageSmoothingQuality = "medium";
      g.drawImage(view.canvas, 0, 0);
      if (kind === "full" && !layer.canvas.hidden) {
        const { width: w, height: h, format } = window.shown, row = Math.ceil((4 * w) / 256) * 256, buf = device.createBuffer({ size: row * h, usage: 1 | 8 }), enc = device.createCommandEncoder();
        enc.copyTextureToBuffer({ texture: window.shown }, { buffer: buf, bytesPerRow: row }, [w, h]);
        device.queue.submit([enc.finish()]);
        await buf.mapAsync(1);
        const raw = new Uint8Array(buf.getMappedRange()), img = new ImageData(w, h), bgr = format.startsWith("bgra"), thin = !!layer.smoke.quality.thin;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = y * row + 4 * x, o = 4 * (y * w + x), a = thin ? raw[i + 3] : 255;
          for (let k = 0; k < 3; k++) img.data[o + k] = a ? Math.min(255, (raw[i + (bgr ? 2 - k : k)] * 255) / a) : 0;
          img.data[o + 3] = a;
        }
        const small = Object.assign(document.createElement("canvas"), { width: w, height: h });
        small.getContext("2d").putImageData(img, 0, 0);
        g.drawImage(small, 0, 0, c.width, c.height);
      }
      view.layer = layer;
      return { said: said.join(), jpg: c.toDataURL("image/jpeg", 0.8) };
    }, [v, kind, hours * 3600]);
    console.log(`${name} ${kind} ${hours} h: ${got.said}`);
    if (got.jpg) console.log(`PIC ${name}-${kind}-${hours}h-${cheap} ${got.jpg.split(",")[1]}`);
  }
}
await b.close();
