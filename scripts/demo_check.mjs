// Opens the built demo in a real browser, on a computer's screen and a phone's, and checks that the fire lights itself and
// spreads, that fingers move the canyon on the phone's, that nothing on the page complains, that nothing is fetched from
// anywhere else, and how much it downloads.
// Run by .github/workflows/pages.yml before anything is published. To run it yourself: `npm run demo`, then this.
// WHICH=site checks the live site instead (`npm run site`), and there also a fire that outgrows its square, and the replay.
// WHICH=whole checks the same on the demo with the whole map (`npm run demo:whole`), and that every corner of the map loads.
// NET=50 holds the first visit to 50 megabits a second, in Chrome.
// BROWSER=webkit tries Safari's engine, the one iPhones use. SCREENS=phone checks only that.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import * as playwright from "playwright-core";

const WHOLE = process.env.WHICH === "whole", SITE = WHOLE || process.env.WHICH === "site";
const ROOT = new URL(SITE && !WHOLE ? "../dist-site" : "../dist-demo", import.meta.url).pathname, MOST = WHOLE ? { computer: 50, phone: 48 } : { computer: 40, phone: 32 }; // packs of 16 bring neighbours along
/** Where the camera first stands (src/app/demo.ts): east, north and metres above the ground. */
const FROM = { computer: [1450, 150, 330], phone: [1300, -300, 560] };
const TYPES = { avif: "image/avif", html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", webp: "image/webp" };
// The strictest host it has to work on: its own files and nothing else.
const POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:";
// Under a folder, as on GitHub Pages.
const squeezed = new Map(), squeeze = (f) => squeezed.get(f) ?? squeezed.set(f, gzipSync(readFileSync(f))).get(f);
const server = createServer((q, r) => {
  const f = ROOT + new URL(q.url, "http://x").pathname.replace(/^\/canyon-sim/, "").replace(/\/$/, "/index.html");
  if (!q.url.startsWith("/canyon-sim/") || !existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  const text = /\.(js|css|json|html)$/.test(f);
  r.writeHead(200, { "Content-Type": TYPES[f.split(".").pop()] ?? "application/octet-stream", "Content-Security-Policy": POLICY, ...(text && { "Content-Encoding": "gzip" }) }).end(text ? squeeze(f) : readFileSync(f));
}).listen(4175, "127.0.0.1");
const url = "http://127.0.0.1:4175/canyon-sim/";
const engine = process.env.BROWSER ?? "chromium";
const browser = await playwright[engine].launch(engine === "chromium" ? { channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } : {});

/** Move around with one and two fingers, and check that the ground went along and the page stayed put. Chrome gets real
 * touches. Safari's engine has no way to send two at once from outside, so there the page gets made-up ones, bar the taps. */
async function fingers(page) {
  const wrong = [], cdp = engine === "chromium" ? await page.context().newCDPSession(page) : null;
  // A made-up finger can't be captured, and OrbitControls asks for that.
  if (!cdp) await page.evaluate(() => { const c = window.canyon.view.canvas; c.setPointerCapture = c.releasePointerCapture = () => {}; });
  const frame = () => page.evaluate(() => {
    const { view } = window.canyon;
    view.touch.update(0.016); // what drawing does, without the slow part
    view.controls.update();
    view.camera.updateMatrixWorld();
  });
  let last = [];
  const send = async (points) => {
    if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: !points.length ? "touchEnd" : points.length > last.length ? "touchStart" : "touchMove", touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    else await page.evaluate(([now, before]) => {
      for (let id = 0; id < Math.max(now.length, before.length); id++) {
        const [clientX, clientY] = now[id] ?? before[id], type = !now[id] ? "pointerup" : before[id] ? "pointermove" : "pointerdown";
        window.canyon.view.canvas.dispatchEvent(new PointerEvent(type, { pointerId: 100 + id, pointerType: "touch", isPrimary: id === 0, clientX, clientY, bubbles: true, cancelable: true }));
      }
    }, [points, last]);
    last = points;
    await frame();
  };
  /** Fingers down, along, held a moment and up. */
  const swipe = async (from, to) => {
    await send(from);
    for (let k = 1; k <= 8; k++) await send(from.map(([x, y], n) => [x + ((to[n][0] - x) * k) / 8, y + ((to[n][1] - y) * k) / 8]));
    await page.waitForTimeout(150);
    await frame();
  };
  const now = () => page.evaluate(() => {
    const { view, session } = window.canyon, p = view.camera.position, d = view.controls.target.clone().sub(p), v = visualViewport;
    return { up: p.y - view.terrain.heightAt(p.x, p.z), yaw: Math.atan2(d.x, -d.z), pitch: Math.atan2(-d.y, Math.hypot(d.x, d.z)), starts: session.spec.starts.length, page: [v.scale, v.pageLeft, v.pageTop, scrollX, scrollY].join() };
  });
  /** How far the camera is from the ground at a spot on the screen, keeping hold of that ground. */
  const mark = (x, y) => page.evaluate(([x, y]) => (window.mark = window.canyon.view.pick(x, y)).distanceTo(window.canyon.view.camera.position), [x, y]);
  const seen = () => page.evaluate(() => [...window.canyon.view.project(window.mark), window.mark.distanceTo(window.canyon.view.camera.position)]);
  const check = (ok, what) => ok || wrong.push(`fingers: ${what}`);
  const begin = await now();

  await send([[200, 450]]);
  await send([[200, 462]]); // past the wobble of a tap
  await mark(200, 462);
  await swipe([[200, 462]], [[120, 640]]);
  let [x, y, far] = await seen();
  check(Math.hypot(x - 120, y - 640) < 2, `one finger ended at 120, 640 and its ground at ${x.toFixed()}, ${y.toFixed()}`);
  await send([]);
  const moved = await now();
  check(Math.abs(moved.yaw - begin.yaw) < 0.001 && Math.abs(moved.pitch - begin.pitch) < 0.001, "one finger turned the view");

  await send([[160, 500], [240, 500]]);
  await send([[148, 500], [252, 500]]);
  far = await mark(200, 500);
  await swipe([[148, 500], [252, 500]], [[96, 500], [304, 500]]);
  const [px, py, closer] = await seen();
  check(Math.hypot(px - 200, py - 500) < 2 && Math.abs(closer / far - 0.5) < 0.05, `a pinch to twice the width went from ${far.toFixed()} m to ${closer.toFixed()} m, at ${px.toFixed()}, ${py.toFixed()}`);
  await send([]);

  const turn = (a) => [[200 - 90 * Math.cos(a), 500 - 90 * Math.sin(a)], [200 + 90 * Math.cos(a), 500 + 90 * Math.sin(a)]], before = await now();
  for (let k = 0; k <= 10; k++) await send(turn(k / 10));
  const after = await now();
  check(Math.abs(before.yaw - after.yaw - 1) < 0.2, `a turn of 1 radian turned the view by ${(before.yaw - after.yaw).toFixed(2)}`);
  await page.waitForTimeout(150);
  await frame();
  await send([]);

  await swipe([[150, 600], [250, 600]], [[150, 480], [250, 480]]);
  await send([]);
  const flat = await now();
  check(flat.pitch < after.pitch - 0.2 && flat.up > 3.9, `two fingers up tilted from ${after.pitch.toFixed(2)} to ${flat.pitch.toFixed(2)}, ${flat.up.toFixed()} m up`);
  await swipe([[150, 400], [250, 400]], [[150, 640], [250, 640]]);
  await send([]);

  // Taps: two are a zoom, one lights a fire.
  const starts = (await now()).starts, tap = async () => {
    await page.touchscreen.tap(200, 520);
    await frame();
  };
  far = await mark(200, 520);
  await send([[200, 520]]);
  await send([]);
  await tap();
  for (let k = 0; k < 30; k++) await frame();
  await page.waitForTimeout(500);
  await frame();
  check((await now()).starts === starts && (await seen())[2] < far * 0.6, "a double tap didn't zoom, or lit a fire");
  await tap();
  await page.waitForTimeout(500);
  await frame();
  await page.waitForTimeout(500);
  check((await now()).starts === starts + 1, "a tap didn't light a fire");

  // Fingers on the buttons mustn't zoom the page: there'd be no way to zoom it back.
  if (cdp) {
    const { y: top } = await page.locator(".tabs").boundingBox();
    await send([[180, top + 20], [210, top + 20]]);
    for (let k = 1; k <= 8; k++) await send([[180 - 15 * k, top + 20], [210 + 15 * k, top + 20]]);
    await send([]);
  }
  await page.locator("#home").tap();
  const end = await now();
  check(end.page === "1,0,0,0,0", `the page itself moved or zoomed: ${end.page}`);
  await page.waitForTimeout(1000);
  console.log(`${engine}: fingers move, zoom, turn and tilt the canyon${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** Send firefighters, follow one, and look at the heat, with the buttons someone would press. */
async function crews(page) {
  const wrong = [], check = (ok, what) => ok || wrong.push(`firefighters: ${what}`);
  const press = (what) => page.evaluate((q) => document.querySelector(q).click(), what), draw = () => page.evaluate(() => window.canyon.view.still());
  /** Nothing moves by itself while the view is held, so step it along until something is there. */
  const until = async (what) => {
    for (let k = 0; k < 400; k++) {
      if (await page.evaluate((q) => { window.canyon.view.onFrame(0.05); return !!document.querySelector(q); }, what)) return;
      await page.waitForTimeout(100);
    }
    throw new Error(`${what} never came`);
  };
  const waits = await page.evaluate(() => document.querySelector("#watching").hidden);
  check(waits, "the way in to the firefighters showed before any were sent");
  await page.evaluate(() => { const list = document.querySelector("#crews"); list.value = "big"; list.dispatchEvent(new Event("change")); });
  await until("#watching:not([hidden])");
  await press("#watch-crews");
  await page.evaluate(() => { const s = window.canyon.session; s.send({ type: "until", t: 3600 }); });
  await page.waitForFunction(() => { const s = window.canyon.session; return !s.catchingUp && s.shifts.length > 6; }, null, { polling: 500 });
  await until(".kind[data-craft=engine]");
  await press(".kind[data-craft=engine]");
  for (let k = 0; k < 40; k++) await page.evaluate(() => window.canyon.view.onFrame(0.05));
  const near = await page.evaluate(() => { const { view, session } = window.canyon; return { far: view.camera.position.distanceTo(view.controls.target), says: document.querySelector(".watch .doing").textContent, speed: session.speed }; });
  check(near.far < 90 && near.says.length > 5, `following an engine from ${near.far.toFixed()} m, "${near.says}"`);
  await press("#watch-drone");
  await until(".hot");
  await draw();
  const hot = await page.evaluate(() => ({ spots: document.querySelectorAll(".hot").length, lens: !!window.canyon.view.lens }));
  check(hot.spots > 0 && hot.lens, `the drone marks ${hot.spots} hot places${hot.lens ? "" : " and shows no heat"}`);
  await press("#watch-drone");
  await page.evaluate(() => window.canyon.view.onFrame(0.05));
  check(await page.evaluate(() => !window.canyon.view.lens && document.querySelector(".watch").hidden), "the drone stayed on");
  await page.evaluate(() => { const { app, view } = window.canyon; app.setNumbers({}); view.flyHome(); view.flight.t = 0.999; view.still(); });
  await page.waitForFunction(() => !window.canyon.session.catchingUp, null, { polling: 500 });
  console.log(`${engine}: an engine was followed ("${near.says}") and ${hot.spots} hot places marked${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** On the whole map only: a fire that burns past the square it started in, then a real fire's replay and back. */
async function further(page) {
  const wrong = [], until = async (minutes) => {
    await page.evaluate((m) => { const s = window.canyon.session; s.playing = false; window.until = m * 60; s.send({ type: "until", t: window.until }); }, minutes);
    await page.waitForFunction(() => window.canyon.session.ahead >= window.until, null, { polling: 500 });
    await page.evaluate(() => { window.canyon.session.seek(window.until); window.canyon.view.still(); });
  };
  const look = () => page.evaluate(() => { const { app, session } = window.canyon, w = app.first.window, { box } = session.frame, tall = w.tall ?? 12000; return { x: w.x, y: w.y, wide: w.wide ?? 12000, tall, north: w.y + tall - 10 * box.r, acres: Math.round(session.stats.burnedHa * 2.47105), start: app.cellWorld(session.spec.starts[0].col, session.spec.starts[0].row).join() }; });
  await page.evaluate(() => document.getElementById("again").click());
  await page.waitForFunction(() => window.canyon.session.spec.starts.length === 1 && window.canyon.session.frame, null, { polling: 500 });
  const before = await look();
  await until(600);
  const after = await look();
  if (after.tall <= before.tall || after.north <= before.y + before.tall) wrong.push(`the fire stopped at its square's edge: ${JSON.stringify([before, after])}`);
  if (after.start !== before.start) wrong.push("the fire's start moved when its square grew");
  console.log(`${engine}: after 10 hours ${after.acres} acres, ${((after.north - before.y - before.tall) / 1000).toFixed(1)} km past where the square ended, in ${after.wide / 1000} by ${after.tall / 1000} km`);
  await page.evaluate(() => document.getElementById("replay-parleys-canyon-2021") && window.canyon.session.clear());
  await page.evaluate(() => document.getElementById("replay-parleys-canyon-2021").click());
  await page.waitForFunction(() => { const { app, session } = window.canyon; return app.past && session.ready && session.spec.starts.length === 2; }, null, { polling: 500 });
  await until(300);
  const replay = await look();
  if (!(replay.acres > 100)) wrong.push(`the replay burned only ${replay.acres} acres in 5 hours`);
  console.log(`${engine}: 5 hours into the replay ${replay.acres} acres`);
  await page.evaluate(() => document.getElementById("again").click());
  await page.waitForFunction((s) => { const { app, session } = window.canyon; return !app.past && session.ready && session.spec.starts.length === 1 && session.frame && app.cellWorld(session.spec.starts[0].col, session.spec.starts[0].row).join() === s; }, before.start, { polling: 500 });
  return wrong;
}

/** Every corner of the whole map, from up close: the finest ground there, trees and homes. */
async function corners(page) {
  const wrong = [];
  for (const [e, n] of [[-14300, -5300], [-14300, 11300], [11300, 11300], [11300, -5300]]) {
    const at = await page.evaluate(async ([e, n]) => {
      const { app, view } = window.canyon, [x, z] = app.world(e, n), p = view.camera.position.clone();
      await view.terrain.under(x, z);
      const y = view.terrain.heightAt(x, z), [mx, mz] = app.world(-1500, 3000), k = 700 / Math.hypot(mx - x, mz - z);
      view.flyTo(p.clone().set(x, y + 260, z), p.clone().set(x + (mx - x) * k, y, z + (mz - z) * k), true);
      await view.arrive();
      view.still();
      return { inside: view.terrain.covers(x, z), y };
    }, [e, n]).catch((err) => ({ trouble: err.message }));
    if (at.trouble || !at.inside) wrong.push(`the corner at ${e}, ${n}: ${JSON.stringify(at)}`);
  }
  console.log(`${engine}: all four corners of the map load${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** Everything that went wrong, and the numbers. */
async function visit(name, screen) {
  const page = await browser.newPage(screen), wrong = [];
  page.setDefaultTimeout(240_000);
  page.on("pageerror", (e) => wrong.push(`crash: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && wrong.push(m.text()));
  page.on("requestfailed", (q) => wrong.push(`failed: ${q.url()}`));
  page.on("response", (r) => {
    if (r.url().startsWith("blob:") || r.url().startsWith("data:")) return;
    if (!r.url().startsWith(url)) wrong.push(`asked elsewhere: ${r.url()}`);
    if (r.ok()) sizes.set(r.url(), statSync(fileOf(r.url())).size);
  });
  const sizes = new Map(), began = Date.now(), fileOf = (u) => ROOT + new URL(u).pathname.replace("/canyon-sim", "").replace(/\/$/, "/index.html");
  // Simple shading: there is no graphics card here. The phone picks it by itself.
  if (process.env.NET && engine === "chromium") {
    const net = await page.context().newCDPSession(page);
    await net.send("Network.enable");
    await net.send("Network.emulateNetworkConditions", { offline: false, latency: 40, downloadThroughput: process.env.NET * 125e3, uploadThroughput: 1e6 });
  }
  await page.goto(`${url}?quality=low`);
  await page.waitForSelector("#loading.done", { state: "attached" });
  const seen = (Date.now() - began) / 1000;
  await page.waitForFunction(() => /burned/.test(document.querySelector(".tally")?.textContent ?? ""), null, { polling: 500 });
  const lit = (Date.now() - began) / 1000;
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  // Software 3D is slow, so wind the clock on rather than wait: an hour in.
  await page.evaluate(() => { const s = window.canyon.session; s.playing = false; s.send({ type: "until", t: 3600 }); });
  await page.waitForFunction(() => window.canyon.session.ahead >= 3600, null, { polling: 500 });
  await page.evaluate(async () => {
    const { session, view } = window.canyon;
    session.seek(3600);
    view.hold(true);
    await view.arrive();
    for (let k = 0; k < 4; k++) view.still();
  });
  await page.waitForTimeout(500);
  const now = await page.evaluate(() => ({ acres: window.canyon.session.stats.burnedHa * 2.47105, tally: document.querySelector(".tally").textContent, detail: window.canyon.view.detail }));
  // About 66 acres is normal at the spread speeds set on real fires. Well under that, something has stopped it.
  if (!(now.acres > 40)) wrong.push(`after an hour only ${now.acres.toFixed(0)} acres have burned`);
  if (name === "computer") for (const width of [1280, 1100, 1000, 900, 780, 721]) {
    await page.setViewportSize({ width, height: 760 });
    const over = await page.evaluate(() => {
      const side = document.querySelector(".side").getBoundingClientRect(), on = [...document.querySelectorAll(".top button")].filter((b) => b.offsetWidth);
      return on.filter((b) => { const r = b.getBoundingClientRect(); return r.left < side.right && r.top < side.bottom; }).map((b) => b.textContent);
    });
    if (over.length) wrong.push(`${width} wide, these cover the panel: ${over.join(", ")}`);
  }
  const mb = [...sizes.values()].reduce((a, b) => a + b, 0) / 1e6;
  // GitHub Pages squeezes text on the way.
  const sent = [...sizes].reduce((a, [u, n]) => a + (/\.(js|css|json|html)$|\/(\?.*)?$/.test(u) ? gzipSync(readFileSync(fileOf(u))).length : n), 0) / 1e6;
  const files = sizes.size;
  if (mb > MOST[name]) wrong.push(`it downloads ${mb.toFixed(1)} MB, over ${MOST[name]}`);
  const [e, n, high] = FROM[name], up = await page.evaluate(([e, n]) => { const { app, view } = window.canyon; return view.camera.position.y - view.terrain.heightAt(...app.world(e, n)); }, [e, n]);
  if (Math.abs(up - high) > 20) wrong.push(`the first view is from ${up.toFixed(0)} m up, not ${high}`);
  wrong.push(...await crews(page));
  if (screen.hasTouch) wrong.push(...await fingers(page));
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.jpg`, type: "jpeg", quality: 80, timeout: 240_000 });
  if (SITE) wrong.push(...await further(page));
  if (WHOLE) wrong.push(...await corners(page));
  await page.close();
  console.log(`${engine}, ${name}: canyon after ${seen.toFixed(0)} s, fire after ${lit.toFixed(0)} s, ${mb.toFixed(1)} MB in ${files} files, ${sent.toFixed(1)} MB squeezed; after an hour: ${now.tally}; detailed trees and homes ${now.detail ? "on" : "off"}`);
  return wrong.map((w) => `${name}: ${w}`);
}

const SCREENS = {
  computer: { viewport: { width: 1280, height: 760 } },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const wrong = [];
for (const name of (process.env.SCREENS ?? "computer,phone").split(",")) wrong.push(...await visit(name, SCREENS[name]));
await browser.close();
server.close();
if (wrong.length) console.error([...new Set(wrong)].join("\n"));
process.exit(wrong.length ? 1 : 0);
