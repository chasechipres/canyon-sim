// Temporary: pictures and timings of what's new in this branch, beside main. Usage: node .github/snow.mjs <look|pace> <phone|computer> <webgl|webgpu> old=DIR new=DIR
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright-core";
const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".avif": "image/avif" };
const [job, size, api, ...builds] = process.argv.slice(2), phone = size === "phone", plain = size === "soft", dirs = Object.fromEntries(builds.map((b) => b.split("=")));
Object.values(dirs).forEach((dir, k) => createServer((q, a) => {
  const file = join(dir, normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html"));
  if (!existsSync(file) || !statSync(file).isFile()) return a.writeHead(404).end();
  a.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size });
  createReadStream(file).pipe(a);
}).listen(4180 + k, "127.0.0.1"));
if (job === "pace" && +process.env.PART > 2) process.exit(0); // three things to time
const args = ["--no-sandbox", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"];
const options = phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } };
const browser = await chromium.launch({ channel: "chrome", args });
const T = Date.now(), say = (...a) => console.log(`${((Date.now() - T) / 1000).toFixed(0)}s`, ...a);

/** Runs in the page. */
const helpers = () => {
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), H = (window.H = {});
  H.land = async () => { const { renderer } = window.canyon.view; if (renderer.made) await renderer.made(); };
  H.still = async (n = 2) => { const { view } = window.canyon; if (view.film) view.film.fresh = 3; for (let k = 0; k < n; k++) { view.still(); await H.land(); } view.still(); };
  H.ready = async () => {
    const { view } = window.canyon;
    view.hold(true);
    view.pacing = () => {};
    document.getElementById("drive").click();
    while (!window.canyon.explore?.drive?.on) await wait(100);
    document.getElementById("ui").style.display = "none";
  };
  H.sky = (kind, hour, day = 20) => { const { skies } = window.canyon; document.getElementById(`weather-${kind}`).click(); skies.set(hour, day); for (let k = 0; k < 4; k++) skies.finish(); };
  /** Drive from a spot for some seconds without drawing, and stop the clock. */
  H.drive = async ({ at, to, secs, yaw = 0, far, pitch, steer = 0, look, top }) => {
    const { view, explore: { drive } } = window.canyon;
    if (!drive.on) await drive.begin();
    await drive.put({ name: "", at, far: 0, up: 0, drive: { at, to } });
    drive.sit();
    const step = (s) => { for (let t = 0; t < s; t += 1 / 30) { drive.car.follows = true; drive.thumb.go = drive.car.speed < (top ?? 99); drive.thumb.steer = steer; if (look) { drive.handAt = drive.time; drive.chase.yaw = yaw; if (far) drive.chase.far = far; if (pitch) drive.chase.pitch = pitch; } view.onFrame(1 / 30); view.time.value += 1 / 30; view.blow(1 / 30); view.steer(1 / 30); } };
    step(1);
    await view.arrive();
    step(secs - 1);
    await view.arrive();
    step(0.2);
    H.tick = view.onFrame;
    return { mph: Math.round(drive.car.speed * 2.24), road: drive.car.on?.way.name, feel: drive.car.on?.way.feel, rough: drive.car.rough, over: drive.car.on?.over, thrown: drive.look.puffs.filter((p) => p.age < p.life).length };
  };
  /** Stand on foot: metres east and north, up, and what to look at. Without the car. */
  H.stand = async ({ at: [e, n], up, to: [te, tn], tup, fov }) => {
    const { view, explore: { drive }, first } = window.canyon, h = first.meta.size_m / 2, p = (x, y, z) => view.camera.position.clone().set(x - h, view.terrain.heightAt(x - h, h - y) + z, h - y);
    if (drive.on || drive.parked) drive.end(true);
    view.eyeUp = 0.5;
    for (let k = 0; k < 2; k++) { view.flyTo(p(e, n, up), p(te, tn, tup), true); view.drift.still(); await view.arrive(); }
    view.flyTo(p(e, n, up), p(te, tn, tup), true);
    if (fov) { view.camera.fov = fov; view.camera.updateProjectionMatrix(); }
  };
  /** One picture's time, to the end of the card's work, ms. */
  H.one = async () => {
    const { view } = window.canyon, r = view.renderer, gl = r.getContext?.();
    const t = performance.now();
    view.draw(0.0001);
    if (gl?.readPixels) { r.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); } else await r.device.queue.onSubmittedWorkDone();
    return performance.now() - t;
  };
  H.parts = () => { const { view, explore } = window.canyon, f = view.falling; return { wheels: [explore.drive.look.dust], beams: [f.lit, f.beam?.mesh].filter(Boolean) }; };
};
const open = async (name) => {
  const page = await (await browser.newContext(options)).newPage();
  page.setDefaultTimeout(900_000);
  page.on("pageerror", (e) => say(`${name} CRASH ${e.message}`));
  page.on("console", (m) => (m.type() === "error" || /WGSL|Invalid|shader|THREE/.test(m.text())) && !/Failed to load|GPU stall/.test(m.text()) && say(`${name} ${m.type()}: ${m.text().slice(0, 700)}`));
  await page.route("https://api.open-meteo.com/**", (r) => r.abort());
  await page.goto(`http://127.0.0.1:${4180 + Object.keys(dirs).indexOf(name)}/${api === "webgpu" ? "webgpu/" : ""}${plain ? "" : `?quality=${phone ? "low" : "high"}`}`);
  await page.waitForSelector("#loading.done", { state: "attached" });
  await page.evaluate(helpers);
  await page.evaluate(() => window.H.ready());
  say(`${name} open, ${await page.evaluate(() => { const v = window.canyon.view; return `film ${v.filmed}, soft ${v.soft}, light ${v.light}, held ${v.held}, beam ${!!v.falling.beam}`; })}`);
  return page;
};
const { SCENES, PACE } = await import("./snow-scenes.mjs");
const set = async (page, s) => page.evaluate(async (s) => { const { H } = window; H.sky(...s.sky); const r = s.drive ? await H.drive(s.drive) : await H.stand(s.stand); H.sky(...s.sky); return r; }, s);
if (job === "look") {
  const only = (s) => !s.only || s.only.includes(size) || s.only.includes(api);
  // Each machine takes its share of the scenes, and both builds at once: there are cores enough.
  const share = SCENES.filter(only).filter((_, k) => k % +(process.env.PARTS ?? 1) === +(process.env.PART ?? 0));
  await Promise.all(Object.keys(dirs).map(async (name) => {
    if (!share.some((s) => name === "new" || !s.fresh)) return;
    const page = await open(name);
    for (const s of share) try {
      if (name === "old" && s.fresh) continue;
      const got = await set(page, s);
      const url = await page.evaluate(async () => { await window.H.still(); return window.canyon.view.canvas.toDataURL("image/jpeg", 0.88); });
      say(`${name} ${s.name} ${JSON.stringify(got)}`);
      if (url.length < 9000) say("EMPTY");
      console.log(`IMAGE ${s.name}|${size}|${api}|${name}|${url}`);
    } catch (e) { say(`${name} ${s.name} FAILED ${e.message.slice(0, 500)}`); }
    await page.context().close();
  }));
} else {
  const pages = { old: await open("old"), new: await open("new") }, mid = (v) => [...v].sort((a, b) => a - b)[v.length >> 1], r = (v) => v.toFixed(1);
  say(await pages.new.evaluate(() => { const { view } = window.canyon; return `${view.canvas.width} x ${view.canvas.height}, ${navigator.hardwareConcurrency} cores`; }));
  for (const [what, s] of Object.entries(PACE).filter(([, ], k) => !process.env.PARTS || k % +process.env.PARTS === +process.env.PART)) {
    for (const p of Object.values(pages)) { say(what, JSON.stringify(await set(p, s))); await p.evaluate(async () => { await window.H.still(); const { view } = window.canyon; window.was = view.onFrame; view.onFrame = () => {}; }); }
    const one = (p) => p.evaluate(() => window.H.one()), t = { old: [], new: [], without: [] };
    const mask = (m) => pages.new.evaluate(([what, m]) => window.H.parts()[what]?.forEach((o) => o.layers.mask = m), [what, m]);
    for (const p of Object.values(pages)) for (let k = 0; k < 2; k++) await one(p);
    for (let k = 0; k < (phone ? 24 : 14); k++) for (const which of k % 2 ? ["old", "new", "without"] : ["without", "new", "old"]) {
      if (which === "without") { if (what === "glow") continue; await mask(0); await one(pages.new); }
      t[which].push(await one(which === "old" ? pages.old : pages.new));
      if (which === "without") { await mask(1); await one(pages.new); }
    }
    say(`PACE ${size} ${api} ${what}: main ${r(mid(t.old))}, new ${r(mid(t.new))}${t.without.length ? `, new without it ${r(mid(t.without))}` : ""} ms; spread new ${r(Math.min(...t.new))} to ${r(Math.max(...t.new))}`);
    for (const p of Object.values(pages)) await p.evaluate(() => { window.canyon.view.onFrame = window.was; });
  }
  say("BLOW " + await pages.new.evaluate(() => { const { explore: { drive: d }, view } = window.canyon; if (!d.look.blow) return "-"; const t = performance.now(); for (let k = 0; k < 5000; k++) d.look.blow(d.car, 0.016, 0, 1, 1); return `${((performance.now() - t) / 5).toFixed(1)} us a picture of the page's time`; }));
}
await browser.close();
say("done");
process.exit(0);
