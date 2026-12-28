// Opens the built demo in a real browser, on a computer's screen and a phone's, and checks that it starts with only the canyon, that
// the weather is the real one and any kind can be picked, that fingers move the canyon on the phone's and a mouse and keys on the
// computer's, that the car drives and animals can be found, that nothing on the page complains, that nothing but the weather is
// fetched from anywhere else, and how much it downloads.
// Run by .github/workflows/pages.yml before anything is published. To run it yourself: `npm run demo`, then this.
// WHICH=site checks the live site instead (`npm run site`). The demo never asks for the real weather, so only there it's checked.
// The answer of the weather service is a made-up one, so a check never depends on it. LIVE=1 asks the real one.
// CHROME=path uses that browser instead of the installed Chrome. BROWSER=webkit tries Safari's engine, the one iPhones use. SCREENS=phone checks only that.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import * as playwright from "playwright-core";

const SITE = process.env.WHICH === "site";
const ROOT = new URL(SITE ? "../dist-site" : "../dist-demo", import.meta.url).pathname, MOST = { computer: 40, phone: 32 };
/** Where the camera first stands (src/app/explore.ts): east, north and metres above the ground. */
const FROM = { computer: [1450, 150, 330], phone: [1560, 60, 470] };
const TYPES = { avif: "image/avif", html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", webp: "image/webp" };
/** The only place it may ask for anything: the weather, and only the live site. */
const WEATHER = "https://api.open-meteo.com";
const POLICY = `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:${SITE ? ` ${WEATHER}` : ""}; worker-src 'self' blob:`;
// Under a folder, as on GitHub Pages.
const server = createServer((q, r) => {
  const f = ROOT + new URL(q.url, "http://x").pathname.replace(/^\/canyon-sim/, "").replace(/\/$/, "/index.html");
  if (!q.url.startsWith("/canyon-sim/") || !existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  r.writeHead(200, { "Content-Type": TYPES[f.split(".").pop()] ?? "application/octet-stream", "Content-Security-Policy": POLICY }).end(readFileSync(f));
}).listen(4175, "127.0.0.1");
const url = "http://127.0.0.1:4175/canyon-sim/";
const engine = process.env.BROWSER ?? "chromium";
const browser = await playwright[engine].launch(engine === "chromium" ? { ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } : {});

/** What a person sees: the buttons on the screen, by their words or labels. */
const buttons = (page) => page.evaluate(() => [...document.querySelectorAll("#ui button")].filter((b) => b.offsetWidth && b.getClientRects().length).map((b) => b.ariaLabel || b.textContent));
/** The first screen's buttons. */
const FIRST = (sky) => `${sky},View,Drive,Find animals`;
/** What Open-Meteo would send: the same weather for three days. */
const answer = () => {
  const from = Math.floor(Date.now() / 864e5) * 864e5 - 864e5, time = Array.from({ length: 72 }, (_, k) => new Date(from + k * 36e5).toISOString().slice(0, 16));
  const v = { temperature_2m: -3, precipitation: 0.5, snowfall: 0.35, snow_depth: 0.3, weather_code: 71, cloud_cover: 100, cloud_cover_low: 100, cloud_cover_mid: 80, cloud_cover_high: 0, visibility: 4000, wind_speed_10m: 4, wind_gusts_10m: 8, wind_direction_10m: 315 };
  return { hourly: { time, ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, time.map(() => x)])) } };
};
const REAL = process.env.LIVE === "1" ? null : "27°F, light snow";
const sky = (page) => page.evaluate(() => document.getElementById("weather").textContent);

/** Nothing but the canyon to begin with. */
async function arrive(page, asked) {
  const wrong = [], on = await buttons(page);
  if (on.join() !== FIRST(await sky(page))) wrong.push(`the first screen has these buttons: ${on.join(", ")}`);
  // On its side too.
  const size = page.viewportSize();
  if (size.width < 500) {
    await page.setViewportSize({ width: size.height, height: size.width });
    const out = await page.evaluate(() => [...document.querySelectorAll(".start button, .corner button")].filter((b) => b.offsetWidth).filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; }).map((b) => b.ariaLabel || b.textContent));
    if (out.length || (await buttons(page)).join() !== FIRST(await sky(page))) wrong.push(`with the phone on its side these don't fit, or some are missing: ${out.join(", ")}`);
    await page.setViewportSize(size);
  }
  const early = asked().filter((u) => /\/plants\/|\/car\.glb|\/models\/animals\//.test(u));
  if (early.length) wrong.push(`fetched before anyone asked for it: ${early.slice(0, 3).join(", ")}`);
  return wrong;
}
/** Move around with one and two fingers, and check that the ground went along and the page stayed put. Chrome gets real
 * touches. Safari's engine has no way to send two at once from outside, so there the page gets made-up ones, bar the taps. */
async function fingers(page) {
  const wrong = [], cdp = engine === "chromium" ? await page.context().newCDPSession(page) : null;
  const frame = () => page.evaluate(() => {
    const { view } = window.canyon;
    view.steer(0.016); // what drawing does, without the slow part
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
    const { view } = window.canyon, p = view.camera.position, d = view.controls.target.clone().sub(p), v = visualViewport;
    return { up: p.y - view.terrain.heightAt(p.x, p.z), yaw: Math.atan2(d.x, -d.z), pitch: Math.atan2(-d.y, Math.hypot(d.x, d.z)), page: [v.scale, v.pageLeft, v.pageTop, scrollX, scrollY].join() };
  });
  /** How far the camera is from the ground at a spot on the screen, keeping hold of that ground. */
  const mark = (x, y) => page.evaluate(([x, y]) => (window.mark = window.canyon.view.pick(x, y)).distanceTo(window.canyon.view.camera.position), [x, y]);
  const seen = () => page.evaluate(() => [...window.canyon.view.project(window.mark), window.mark.distanceTo(window.canyon.view.camera.position)]);
  const check = (ok, what) => ok || wrong.push(`fingers: ${what}`);
  await page.evaluate(() => { const { view } = window.canyon; view.flyHome(true); view.steer(0.03); });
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

  // Taps: two are a zoom, and one does nothing.
  const tap = async (x = 200, y = 300) => {
    await page.touchscreen.tap(x, y);
    await frame();
  };
  far = await mark(200, 300);
  await send([[200, 300]]);
  await send([]);
  await tap();
  for (let k = 0; k < 30; k++) await frame();
  await page.waitForTimeout(500);
  await frame();
  check((await seen())[2] < far * 0.6, "a double tap didn't zoom");
  // Fingers on the buttons mustn't zoom the page: there'd be no way to zoom it back.
  if (cdp) {
    const { y: top } = await page.locator(".start").boundingBox();
    await send([[180, top + 20], [210, top + 20]]);
    for (let k = 1; k <= 8; k++) await send([[180 - 15 * k, top + 20], [210 + 15 * k, top + 20]]);
    await send([]);
  }
  await page.locator("#view-menu").tap();
  await page.locator("#home").tap();
  await page.locator("#view-menu").tap();
  const end = await now();
  check(end.page === "1,0,0,0,0", `the page itself moved or zoomed: ${end.page}`);
  console.log(`${engine}: fingers move, zoom, turn and tilt the canyon${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** Move around with a real mouse, its wheel and the keys, the way Google Earth does it (src/scene/mouse.ts). */
async function mouse(page) {
  const wrong = [], check = (ok, what) => ok || wrong.push(`mouse: ${what}`), { mouse: m, keyboard } = page;
  const frame = (n = 1) => page.evaluate((n) => { const { view } = window.canyon; for (; n > 0; n--) view.steer(0.03); view.camera.updateMatrixWorld(); }, n);
  const mark = (x, y) => page.evaluate(([x, y]) => (window.mark = window.canyon.view.pick(x, y)).distanceTo(window.canyon.view.camera.position), [x, y]);
  const seen = () => page.evaluate(() => [...window.canyon.view.project(window.mark), window.mark.distanceTo(window.canyon.view.camera.position)]);
  const pose = () => page.evaluate(() => { const { view } = window.canyon; return { ...view.controls.pose, page: [visualViewport.scale, scrollX, scrollY].join() }; });
  const drag = async (from, to, button = "left") => {
    await m.move(...from);
    await m.down({ button });
    for (let k = 1; k <= 8; k++) {
      await m.move(from[0] + ((to[0] - from[0]) * k) / 8, from[1] + ((to[1] - from[1]) * k) / 8);
      await frame();
    }
    await page.waitForTimeout(150); // held still, so it's no flick
    await frame();
    await m.up({ button });
    await frame();
  };
  await page.evaluate(() => { const { view } = window.canyon; view.flyHome(true); view.steer(0.03); });
  const begin = await pose();
  await m.move(700, 400);
  await m.down();
  await m.move(708, 400);
  await frame();
  await mark(708, 400);
  for (const [x, y] of [[640, 460], [520, 560]]) {
    await m.move(x, y);
    await frame();
  }
  const [x, y] = await seen(), dragged = await pose();
  check(Math.hypot(x - 520, y - 560) < 2, `a drag ended at 520, 560 and its ground at ${x.toFixed()}, ${y.toFixed()}`);
  check(Math.abs(dragged.yaw - begin.yaw) < 0.001 && Math.abs(dragged.pitch - begin.pitch) < 0.001, "a drag turned the view");
  await page.waitForTimeout(150);
  await frame();
  await m.up();

  await m.move(800, 420);
  const far = await mark(800, 420);
  await m.wheel(0, -400);
  await page.waitForTimeout(100);
  await frame(30);
  const [wx, wy, closer] = await seen();
  check(closer < 0.7 * far && Math.hypot(wx - 800, wy - 420) < 3, `the wheel went from ${far.toFixed()} m to ${closer.toFixed()} m, at ${wx.toFixed()}, ${wy.toFixed()}`);

  const before = await pose();
  await keyboard.down("Shift");
  await drag([700, 380], [860, 300]);
  await keyboard.up("Shift");
  const turned = await pose();
  check(turned.pitch < before.pitch - 0.1 && turned.yaw > before.yaw + 0.3, `Shift and a drag went from ${JSON.stringify(before)} to ${JSON.stringify(turned)}`);
  await drag([700, 200], [700, 300], "middle");
  check((await pose()).pitch > turned.pitch + 0.1, "the middle button didn't tilt");
  const right = await pose();
  await drag([700, 420], [860, 420], "right");
  check((await pose()).yaw > right.yaw + 0.3, "a right drag didn't turn the view");
  await mark(700, 420);
  const double = (await seen())[2];
  await m.dblclick(700, 420);
  await frame(30);
  check((await seen())[2] < 0.6 * double, "a double click didn't come closer");

  const keys = await pose();
  await keyboard.down("ArrowUp");
  await frame(20);
  await keyboard.up("ArrowUp");
  await frame(20);
  const gone = await pose();
  check(Math.hypot(gone.x - keys.x, gone.z - keys.z) > 50 && Math.abs(gone.yaw - keys.yaw) < 0.001, "an arrow key didn't move the view");
  await keyboard.press("n");
  await frame(120);
  await keyboard.press("u");
  await frame(120);
  const down = await pose();
  check(Math.abs(down.yaw) < 0.01 && down.pitch > 1.5, `N and U led to ${JSON.stringify(down)}`);
  await keyboard.press("r");
  await frame(120);
  check(Math.abs((await pose()).pitch - begin.pitch) < 0.01, "R didn't bring back the whole canyon");
  await page.waitForTimeout(500);
  await frame();
  const end = await pose();
  check(end.page === "1,0,0", `it left ${JSON.stringify(end)}`);
  console.log(`${engine}: a mouse and the keys move, zoom, turn and tilt the canyon${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** Nobody touches it: the view sways. A touch stops that. */
async function drift(page) {
  const wrong = [], swayed = (seconds) => page.evaluate((seconds) => { const { view } = window.canyon, was = view.camera.position.clone(); for (let t = 0; t < seconds; t += 0.05) view.steer(0.05); return view.camera.position.distanceTo(was); }, seconds);
  const alone = await swayed(5);
  if (alone < 5) wrong.push(`left alone, the view moved only ${alone.toFixed(1)} m`);
  await page.evaluate(() => { const { view } = window.canyon; view.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 1, clientX: 600, clientY: 300, cancelable: true })); });
  await swayed(0.5);
  const still = await swayed(5);
  if (still > 1) wrong.push(`it went on moving by itself after a touch: ${still.toFixed(1)} m`);
  return wrong;
}

/** The real weather, then each kind from the small menu, with an hour and a day. */
async function weather(page, name) {
  const wrong = [], check = (ok, what) => ok || wrong.push(`weather: ${what}`), size = page.viewportSize();
  const look = () => page.evaluate(() => {
    const { view, skies } = window.canyon;
    skies.finish();
    for (let k = 0; k < 3; k++) { view.onFrame(0.1); view.still(); }
    const { drops, flakes } = view.falling, { rain, snow, cover, mist, cloud, wet } = view.airs;
    return { says: document.getElementById("weather").textContent, drops: drops.visible, flakes: flakes.visible, rain, snow, cover, mist, cloud, wet, up: view.sky.uniforms.uNight.value < 0.01, own: document.getElementById("own").offsetHeight > 0 };
  });
  if (SITE) {
    const real = await look();
    if (REAL) check(real.says === REAL && real.flakes && !real.drops && real.cover === 1, `the real weather came out as ${JSON.stringify(real)}`);
    else check(/^-?\d+°F, [a-z]/.test(real.says), `the real weather says "${real.says}"`);
    console.log(`${engine}, ${name}: the weather is "${real.says}"`);
  }
  await page.locator("#weather").click();
  const fits = await page.evaluate(() => { const r = document.getElementById("skies").getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height > 60; });
  check(fits, "the menu doesn't fit on the screen");
  const want = { clear: (a) => !a.drops && !a.flakes && a.cloud < 0.1, clouds: (a) => a.cloud > 0.3 && a.cloud < 0.7, fog: (a) => a.mist > 0, rain: (a) => a.drops && !a.flakes && a.wet > 0.5, storm: (a) => a.drops && a.rain > 15, snow: (a) => a.flakes && !a.drops && a.cover === 1 };
  for (const [id, ok] of Object.entries(want)) {
    await page.locator(`label:has(#weather-${id})`).click();
    const is = await look();
    check(ok(is) && is.own, `${id} came out as ${JSON.stringify(is)}`);
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}-${id}.jpg`, type: "jpeg", quality: 80, timeout: 240_000 });
  }
  const slide = (id, v) => page.evaluate(([id, v]) => { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event("input")); }, [id, v]);
  await page.locator("label:has(#weather-clear)").click();
  await slide("day", 190);
  await slide("hour", 13);
  const noon = await look();
  await slide("hour", 1);
  const night = await look();
  await slide("hour", 13);
  await slide("day", 20);
  const january = await look();
  check(noon.up && !night.up && noon.cover === 0 && january.cover === 1, `noon, night and January came out as ${JSON.stringify([noon, night, january])}`);
  const open = await page.evaluate(() => { const p = document.getElementById("skies").getBoundingClientRect(); return p.bottom <= innerHeight && (p.width * p.height) / (innerWidth * innerHeight); });
  check(open && open < 0.5, `open, the menu covers ${(100 * open).toFixed()}% of a ${size.width} by ${size.height} screen, or runs off it`);
  if (SITE) await page.locator("label:has(#weather-now)").click();
  await page.locator("#weather").click();
  check(!(await page.locator("#skies").isVisible()), "the menu didn't close");
  console.log(`${engine}, ${name}: every kind of weather can be picked, at any hour and time of year${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** Drive up the canyon with a thumb or the keys, get out, and find some animals. */
async function drive(page, touch) {
  const wrong = [], check = (ok, what) => ok || wrong.push(`exploring: ${what}`), press = (what) => page.evaluate((q) => document.querySelector(q).click(), what);
  /** Nothing moves by itself while the view is held: step it along, as drawing would. */
  const run = (seconds) => page.evaluate((s) => { const { view } = window.canyon; for (let k = 0; k < s * 30; k++) { view.onFrame(1 / 30); view.steer(1 / 30); } }, seconds);
  await page.waitForFunction(() => window.canyon.explore, null, { polling: 300 });
  await run(0.1);
  await page.evaluate(() => window.canyon.explore.at(null)); // the check of the pins may have left them at one
  await press("#drive");
  await page.waitForFunction(() => window.canyon.explore.drive?.on, null, { polling: 300 });
  await run(2);
  const where = () => page.evaluate(() => { const { car } = window.canyon.explore.drive, { view } = window.canyon; return { x: car.x, z: car.z, yaw: car.yaw, mph: car.speed * 2.237, over: car.on.over, road: car.on.way.name, eye: view.camera.position.distanceTo(view.controls.target) }; });
  await page.evaluate(() => window.canyon.view.onFrame(0)); // as when the view gets ready for what's not been near yet
  await run(0.1);
  // It starts at the bottom of the canyon, and can start at every other pin.
  const starts = () => page.evaluate(() => [...document.querySelectorAll("#starts button")].map((b) => b.textContent)), away = () => page.evaluate(() => { const { car } = window.canyon.explore.drive; return [car.x, car.z]; });
  check((await where()).road === "Tollgate Canyon Road", `it starts on ${(await where()).road}`);
  const names = await starts(), usual = "Tollgate Entrance";
  check(names.length >= 3 && names.includes(usual), `it can start at ${names}`);
  for (const name of [...names.filter((n) => n !== usual), usual]) {
    const was = await away();
    await press("#from");
    await page.evaluate((n) => [...document.querySelectorAll("#starts button")].find((b) => b.textContent === n).click(), name);
    await page.waitForFunction(([x, z]) => { const { car } = window.canyon.explore.drive; return Math.hypot(car.x - x, car.z - z) > 1000; }, was, { polling: 300, timeout: 30000 }).catch(() => check(false, `it didn't start at ${name}`));
    const at = await where();
    check(at.over < 0, `at ${name} it stands ${at.over.toFixed(1)} m off the road`);
  }
  await run(5); // the view flies there
  const from = await where();
  check(from.eye < 1e4, "getting in early lost the car");
  const hold = async (on) => {
    if (!touch) return on ? page.keyboard.down("ArrowUp") : page.keyboard.up("ArrowUp");
    await page.evaluate((t) => document.querySelector(".pedals .go").dispatchEvent(new PointerEvent(t, { pointerId: 7, pointerType: "touch", bubbles: true, cancelable: true })), on ? "pointerdown" : "pointerup");
  };
  if (!touch) {
    // How far round to the right of the car the camera looks.
    const right = () => page.evaluate(() => { const { view, explore: { drive: { car } } } = window.canyon, e = view.camera.matrixWorld.elements; return Math.sin(car.yaw + Math.atan2(-e[10], -e[8])); });
    const was = await right(), m = page.mouse;
    await m.move(700, 300);
    await m.down();
    await m.move(850, 300, { steps: 5 });
    await m.up();
    await run(0.1);
    check(Math.abs(was) < 0.1 && (await right()) > 0.4, `dragging right in the car turned the view from ${was.toFixed(2)} to ${(await right()).toFixed(2)}`);
  }
  // Nobody steers here, so let it follow the road: tests/explore.test.ts has it going only where it's steered.
  const follow = (on) => page.evaluate((f) => { window.canyon.explore.drive.car.follows = f; }, on);
  await follow(true);
  await hold(true);
  await run(15);
  await follow(false);
  const going = await where();
  check(going.mph > 5 && Math.hypot(going.x - from.x, going.z - from.z) > 40 && going.over < 6.1, // it may be turning round where the road ends
     `after 15 s of Go it's ${Math.hypot(going.x - from.x, going.z - from.z).toFixed()} m away at ${going.mph.toFixed()} mph, ${going.over.toFixed(1)} m past the road's edge`);
  check(going.eye < 20, `the camera is ${going.eye.toFixed()} m behind`);
  if (touch) {
    const box = await page.locator(".drive .steer").boundingBox(), go = await page.locator(".pedals .go").boundingBox();
    check(box.x >= 0 && go.x + go.width <= 390 && box.x + box.width < go.x, "the thumbs' controls don't fit");
    await page.evaluate(() => { const pad = document.querySelector(".steer"); for (const [t, x] of [["pointerdown", 100], ["pointermove", 40]]) pad.dispatchEvent(new PointerEvent(t, { pointerId: 8, pointerType: "touch", clientX: x, clientY: 760, bubbles: true, cancelable: true })); });
    await run(0.5);
    check(await page.evaluate(() => window.canyon.explore.drive.car.wheel > 0.6), "sliding left didn't steer left");
    await page.evaluate(() => document.querySelector(".steer").dispatchEvent(new PointerEvent("pointerup", { pointerId: 8, pointerType: "touch", bubbles: true })));
  }
  await hold(false);
  await run(12);
  const still = await where();
  check(still.mph < 1, `it still rolls at ${still.mph.toFixed()} mph`);
  // Being driven, and taking over again.
  await press("#self");
  await run(20);
  const driven = await where();
  check(driven.mph > 3 && Math.hypot(driven.x - still.x, driven.z - still.z) > 40 && driven.over < 6.1, `after 20 s of being driven it's ${Math.hypot(driven.x - still.x, driven.z - still.z).toFixed()} m on, ${driven.over.toFixed(1)} m past the road's edge`);
  check(await page.evaluate(() => !document.querySelector(".drive .pedals").checkVisibility() && document.getElementById("self").checkVisibility()), "the pedals stayed on screen while being driven");
  // Up to some animals while the car waits, and on again.
  await page.evaluate(() => window.canyon.explore.animals());
  await page.waitForFunction(() => window.canyon.explore.wild?.herds.length, null, { polling: 300 });
  await run(0.1);
  await page.evaluate(() => { const { drive, wild } = window.canyon.explore, { car } = drive, off = (o) => Math.hypot(o.home[0] - car.x, o.home[1] - car.z); drive.watch([...wild.herds].sort((a, b) => off(a) - off(b))[0]); });
  await run(6);
  const look = await page.evaluate(() => { const { explore: { drive }, view } = window.canyon, r = document.getElementById("to-car").getBoundingClientRect(), [x, z] = drive.watched.home; return { mph: drive.car.speed * 2.237, off: Math.hypot(view.camera.position.x - x, view.camera.position.z - z), in: r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, pedals: document.querySelector(".drive .dash").checkVisibility() }; });
  check(look.mph < 1 && look.off < 80 && look.in && !look.pedals, `a closer look at a herd from the car: ${JSON.stringify(look)}`);
  await press("#to-car");
  await run(8);
  const on = await where();
  check(on.mph > 3 && on.eye < 20, `after the look it does ${on.mph.toFixed()} mph with the camera ${on.eye.toFixed()} m behind`);
  await press("#self");
  await run(12);
  check((await where()).mph < 1, "it drove on after they took over");
  await press("#get-out");
  await run(0.1);
  check(await page.evaluate(() => !document.body.dataset.driving && document.querySelector(".drive").hidden && !window.canyon.view.controls.busy), "getting out left the car's view on");
  // By day, whenever this runs: the birds are asleep once the sun is down, and the list is shorter.
  await page.evaluate(() => { document.getElementById("weather-clear").click(); window.canyon.skies.set(13); });
  await press("#animals");
  await page.waitForSelector("#finder:not([hidden])");
  const list = await page.evaluate(() => { const r = document.getElementById("finder").getBoundingClientRect(); return { in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, kinds: document.querySelectorAll("#finder button:not(:disabled) small").length, counts: document.getElementById("find-moose").textContent }; });
  check(list.in && list.kinds > 6 && /\d+ recorded/.test(list.counts), `the list of animals: ${JSON.stringify(list)}`);
  await press("#find-elk");
  await page.waitForFunction(() => /sighting/.test(document.querySelector(".hint").textContent) && window.canyon.view.flight, null, { polling: 300 });
  const herd = await page.evaluate(() => { const { view, explore } = window.canyon; Object.assign(view.flight, { t: 1 }); view.still(); for (let k = 0; k < 60; k++) view.onFrame(1 / 30); view.still(); return { ...explore.wild.beasts.drawn, says: document.querySelector(".hint").textContent }; });
  check(herd.near + herd.far > 0, `no animals to see: ${JSON.stringify(herd)}`);
  // On to another kind somewhere else, with the buttons on screen, then done.
  const seen = () => page.evaluate(() => { const r = document.querySelector(".along").getBoundingClientRect(), t = document.querySelector(".hint").getBoundingClientRect(), { x, z } = window.canyon.view.camera.position; return { name: document.querySelector(".along p").textContent, x, z, in: r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, clear: t.bottom <= r.top }; });
  const first = await seen();
  await page.evaluate(() => { document.querySelector(".hint").textContent = ""; });
  await press("#next-animal");
  await page.waitForFunction(() => /sighting/.test(document.querySelector(".hint").textContent), null, { polling: 300 });
  await page.evaluate(() => { const { view } = window.canyon; if (view.flight) view.flight.t = 1; view.still(); });
  await run(5);
  const next = await seen();
  check(first.in && first.clear && next.in && next.clear && next.name !== first.name && Math.hypot(next.x - first.x, next.z - first.z) > 50, `Next went from ${JSON.stringify(first)} to ${JSON.stringify(next)}`);
  await press("#leave-animal");
  await run(0.1);
  check(await page.evaluate(() => document.querySelector(".along").hidden && document.getElementById("animals").checkVisibility()), "Done left the animal's buttons on screen");
  // Another day while they're near: others stand elsewhere.
  for (const day of [20, 200]) {
    await page.evaluate((day) => { document.getElementById("weather-clear").click(); window.canyon.skies.set(13, day); }, day);
    await run(1);
    await page.waitForTimeout(500);
    await run(1);
  }
  // Along with a bird, and back.
  await press("#weather");
  await press("#animals");
  check(!(await page.locator("#skies").isVisible()) && (await page.locator("#find-raven").isVisible()), "the list of animals didn't take the place of the weather's menu");
  await press("#find-raven");
  await page.waitForFunction(() => window.canyon.explore.wild.following, null, { polling: 300 });
  await run(8);
  const bird = await page.evaluate(() => { const { view } = window.canyon; view.still(); return { off: view.camera.position.distanceTo(view.controls.target), up: view.controls.target.y - view.terrain.heightAt(view.controls.target.x, view.controls.target.z), bar: !!document.querySelector(".along button")?.offsetWidth }; });
  check(bird.off < 8 && bird.up > 5 && bird.bar, `flying along with a raven: ${JSON.stringify(bird)}`);
  await press("#leave-animal");
  await run(0.1);
  check(await page.evaluate(() => !window.canyon.explore.wild.following && !window.canyon.view.controls.busy && document.querySelector(".along").hidden), "it still flies along after Done");
  console.log(`${engine}: drove ${Math.hypot(still.x - from.x, still.z - from.z).toFixed()} m on ${going.road || "a road"} at up to ${going.mph.toFixed()} mph; "${herd.says}", ${herd.near + herd.far} drawn, ${Math.round(herd.triangles)} triangles`);
  return wrong;
}

/** Both pins show from the south, one goes away behind a hill, and a tap on one flies there. */
async function pins(page) {
  const wrong = [], check = (ok, what) => ok || wrong.push(`pins: ${what}`);
  const stand = (...where) => page.evaluate(([e, n, up, te, tn]) => {
    const { view, first } = window.canyon, half = first.meta.size_m / 2, at = (x, y, h) => [x - half, view.terrain.heightAt(x - half, half - y) + h, half - y];
    view.flyTo(view.camera.position.clone().set(...at(e, n, up)), view.controls.target.clone().set(...at(te, tn, 0)), true);
    for (let k = 0; k < 12; k++) { view.steer(0.02); view.onStood(0.05); }
    return [...document.querySelectorAll(".pin:not(.off)")].map((p) => p.textContent).join();
  }, where);
  const floor = await stand(2900, 1000, 6, 3000, 3000), both = await stand(2600, 3300, 700, 3440, 8500);
  check(floor === "" && both === "Lewis Peak,Elk Road", `from the canyon's floor there's "${floor}", from above "${both}"`);
  const { x, y, width, height } = await page.locator(".pin span").first().boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.waitForTimeout(400); // it could have been a double click
  await page.evaluate(() => window.canyon.view.steer(0.016));
  await page.waitForTimeout(200);
  const far = await page.evaluate(() => { const { view } = window.canyon, was = view.flying; for (let k = 0; k < 200; k++) view.steer(0.03); return was && view.camera.position.distanceTo(view.controls.target); });
  check(Math.abs(far - 1500) < 5, `a tap on Lewis Peak led to ${far} m from it`);
  return wrong;
}

/** Nothing moves the canyon or opens anything while it's still loading. */
async function held(page) {
  const [moved, open] = await page.evaluate(async () => {
    const { view } = window.canyon, sign = document.getElementById("loading"), from = view.camera.position.clone(), at = { bubbles: true, cancelable: true, clientX: 200, clientY: 300, pointerId: 5 };
    const under = () => document.elementFromPoint(200, 300);
    for (const [k, el] of [under(), document.body].entries()) {
      el.dispatchEvent(new PointerEvent("pointerdown", { ...at, isPrimary: true }));
      el.dispatchEvent(new PointerEvent("pointermove", { ...at, clientX: 320, isPrimary: true }));
      el.dispatchEvent(new WheelEvent("wheel", { ...at, deltaY: -400 }));
      for (const code of ["ArrowLeft", "KeyW", "Equal"]) el.dispatchEvent(new KeyboardEvent("keydown", { code, key: code, bubbles: true }));
      if (k) el.dispatchEvent(new PointerEvent("pointerup", at));
    }
    for (let k = 0; k < 10; k++) view.steer(0.05);
    document.getElementById("drive").focus();
    return [view.camera.position.distanceTo(from), sign.className !== "over" || under() !== sign && !sign.contains(under()) || document.activeElement.id === "drive"];
  });
  return moved > 0.01 ? [`the canyon moved ${moved.toFixed(1)} m while it was loading`] : open ? ["buttons could be reached while it was loading"] : [];
}

/** Everything that went wrong, and the numbers. */
async function visit(name, screen) {
  const page = await browser.newPage(screen), wrong = [];
  page.setDefaultTimeout(240_000);
  if (SITE && REAL) await page.route(`${WEATHER}/**`, (r) => r.fulfill({ json: answer(), headers: { "Access-Control-Allow-Origin": "*" } }));
  page.on("pageerror", (e) => wrong.push(`crash: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && wrong.push(m.text()));
  page.on("requestfailed", (q) => wrong.push(`failed: ${q.url()}`));
  page.on("response", (r) => {
    if (r.url().startsWith("blob:") || r.url().startsWith("data:")) return;
    if (SITE && r.url().startsWith(`${WEATHER}/v1/forecast?`)) return;
    if (!r.url().startsWith(url)) wrong.push(`asked elsewhere: ${r.url()}`);
    if (r.ok()) sizes.set(r.url(), statSync(fileOf(r.url())).size);
  });
  const sizes = new Map(), began = Date.now(), fileOf = (u) => ROOT + new URL(u).pathname.replace("/canyon-sim", "").replace(/\/$/, "/index.html");
  // Simple shading: there is no graphics card here. The phone picks it by itself.
  await page.goto(`${url}?quality=low`);
  // Everything on the first screen is there as soon as the canyon is, not once the hills, the trees and the look have come too.
  await page.waitForSelector("#loading.over", { state: "attached" });
  if ((await buttons(page)).join() !== FIRST(await sky(page))) wrong.push(`when the canyon came up there were only these buttons: ${(await buttons(page)).join(", ")}`);
  wrong.push(...await held(page));
  await page.waitForSelector("#loading.done", { state: "attached", timeout: 150_000 }).catch(() => wrong.push("the loading sign never went away"));
  const seen = (Date.now() - began) / 1000, [e, n, high] = FROM[name];
  wrong.push(...await arrive(page, () => [...sizes.keys()]));
  const up = await page.evaluate(([e, n]) => { const { view, first } = window.canyon, half = first.meta.size_m / 2; return view.camera.position.y - view.terrain.heightAt(e - half, half - n); }, [e, n]);
  if (Math.abs(up - high) > 20) wrong.push(`the first view is from ${up.toFixed(0)} m up, not ${high}`);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}-first.jpg`, type: "jpeg", quality: 80, timeout: 240_000 });
  await page.evaluate(() => window.canyon.view.hold(true)); // drawing in software is slow
  wrong.push(...await weather(page, name));
  const detail = await page.evaluate(() => window.canyon.view.detail);
  const mb = [...sizes.values()].reduce((a, b) => a + b, 0) / 1e6;
  // GitHub Pages squeezes text on the way.
  const sent = [...sizes].reduce((a, [u, n]) => a + (/\.(js|css|json|html)$|\/(\?.*)?$/.test(u) ? gzipSync(readFileSync(fileOf(u))).length : n), 0) / 1e6;
  const files = sizes.size;
  if (mb > MOST[name]) wrong.push(`it downloads ${mb.toFixed(1)} MB, over ${MOST[name]}`);
  wrong.push(...await drift(page));
  wrong.push(...await (screen.hasTouch ? fingers(page) : mouse(page)));
  wrong.push(...await pins(page));
  wrong.push(...await drive(page, screen.hasTouch));
  await page.close();
  console.log(`${engine}, ${name}: up after ${seen.toFixed(0)} s, ${mb.toFixed(1)} MB in ${files} files, ${sent.toFixed(1)} MB as GitHub Pages sends it; detailed trees and homes ${detail ? "on" : "off"}`);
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
