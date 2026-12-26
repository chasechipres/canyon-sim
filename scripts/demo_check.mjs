// Opens the built demo in a real browser, on a computer's screen and a phone's, and checks that it starts with only the canyon,
// that a wildfire is set up with one card, spreads, and leaves the canyon the screen, that fingers move the canyon on the phone's and a
// mouse and keys on the computer's, that the car drives and animals can be found, that a storm floods roads, that nothing on the page
// complains, that nothing is fetched from anywhere else, and how much it downloads.
// Run by .github/workflows/pages.yml before anything is published. To run it yourself: `npm run demo`, then this.
// WHICH=site checks the live site instead (`npm run site`), and there also a fire that outgrows its square, and the replay.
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
// The strictest host it has to work on: its own files and nothing else.
const POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:";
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
/** The start marker's point on the screen, and how many fires are burning. */
const marker = (page) => page.evaluate(() => { const { page: shell, app, view, session } = window.canyon; shell.tick(0); const m = document.querySelector(".starts-here"), r = m.getBoundingClientRect(), card = document.querySelector(".setup").getBoundingClientRect(); return { x: r.left, y: r.top, shown: !m.hidden, label: m.firstChild.getBoundingClientRect().toJSON(), card: card.toJSON(), spot: app.spot.map(Math.round), exact: app.spot.join(), under: Math.round(view.terrain.heightAt(...app.spot)), starts: session.spec.starts.length }; });
/** Start the fire that's set up. */
const light = async (page) => {
  await page.evaluate(() => document.getElementById("go").click());
  await page.waitForFunction(() => window.canyon.session.spec.starts.length === 1 && window.canyon.session.frame && !window.canyon.session.catchingUp, null, { polling: 250 });
};

/** The first screen's buttons. */
const FIRST = "View,Drive,Find animals,Simulate something";
/** Pick something to simulate, as someone would. */
const simulate = async (page, id) => {
  await page.locator("#simulate").click();
  await page.locator(`#simulate-${id}`).click();
};

/** Nothing but the canyon to begin with, and nothing of a simulation until it's asked for. */
async function arrive(page, asked) {
  const wrong = [], on = await buttons(page);
  if (on.join() !== FIRST) wrong.push(`the first screen has these buttons: ${on.join(", ")}`);
  // On its side too.
  const size = page.viewportSize();
  if (size.width < 500) {
    await page.setViewportSize({ width: size.height, height: size.width });
    const out = await page.evaluate(() => [...document.querySelectorAll(".start button, .corner button")].filter((b) => b.offsetWidth).filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; }).map((b) => b.ariaLabel || b.textContent));
    if (out.length || (await buttons(page)).join() !== FIRST) wrong.push(`with the phone on its side these don't fit, or some are missing: ${out.join(", ")}`);
    await page.setViewportSize(size);
  }
  if (await page.evaluate(() => !!window.canyon.session)) wrong.push("something is being simulated before anyone asked");
  const early = asked().filter((u) => /wildfire-|storm-|creeks|\/worker-|rain\.worker|\/fire\/|\/(car|animals|wildlife)\.glb/.test(u));
  if (early.length) wrong.push(`fetched before anyone asked for it: ${early.slice(0, 3).join(", ")}`);
  return wrong;
}
/** One card, with a place already chosen in the open, the weather, and one button. Nothing burns until that's pressed. */
async function setting(page, name) {
  await page.evaluate(() => { const { view, page } = window.canyon; page.tick(0); if (view.flight) view.flight.t = 0.999; view.still(); page.tick(0); });
  const wrong = [], check = (ok, what) => ok || wrong.push(`setting up: ${what}`), first = await marker(page), over = (m) => m.label.right > m.card.left && m.label.left < m.card.right && m.y > m.card.top - 4 && m.label.top < m.card.bottom;
  const size = page.viewportSize(), inside = (m) => m.shown && m.label.left >= 0 && m.label.right <= size.width && m.label.top >= 0 && m.y <= size.height && !over(m);
  const on = await buttons(page);
  check(on.join() === "View,Stop and go back to exploring,Or replay the 2021 Parleys Canyon Fire,Start the fire" || (!SITE && on.join() === "View,Stop and go back to exploring,Start the fire"), `it has these buttons: ${on.join(", ")}`);
  check(inside(first) && !first.starts, `the marker is at ${JSON.stringify(first)}`);
  // A tap puts it somewhere else, and so does dragging it.
  const tap = (x, y) => (name === "phone" ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)), to = name === "phone" ? [70, 330] : [size.width - 260, 420];
  // A tap waits to see if there's a second, and nothing is drawing. On a busy machine the finger can come up too late to be a tap: then again.
  for (let k = 0; k < 6 && (await marker(page)).exact === first.exact; k++) {
    await tap(...to);
    await page.waitForTimeout(500);
    await page.evaluate(() => window.canyon.view.steer(0.016));
  }
  const tapped = await marker(page);
  check(Math.hypot(tapped.x - to[0], tapped.y - to[1]) < 3 && !tapped.starts, `a tap at ${to} left the marker at ${tapped.x.toFixed()}, ${tapped.y.toFixed()}, ${tapped.starts} fires`);
  if (name === "computer") {
    const by = [tapped.x, tapped.label.top + 14], camera = () => page.evaluate(() => window.canyon.view.camera.position.toArray()), stood = await camera();
    await page.mouse.move(...by);
    await page.mouse.down();
    for (let k = 1; k <= 5; k++) await page.mouse.move(by[0] - 24 * k, by[1] + 10 * k);
    await page.mouse.up();
    const dragged = await marker(page);
    const went = Math.hypot(...(await camera()).map((v, i) => v - stood[i]));
    check(Math.hypot(dragged.x - tapped.x + 120, dragged.y - tapped.y - 50) < 4 && went < 3, `dragging the marker by -120, 50 moved it by ${(dragged.x - tapped.x).toFixed()}, ${(dragged.y - tapped.y).toFixed()} and the camera by ${went.toFixed(1)} m`);
  }
  // Any weather, and their own.
  const weather = () => page.evaluate(() => ({ on: document.querySelector('.weathers :checked')?.value ?? "none", ...window.canyon.app.conditions.weather.findLast((h) => h.time.getTime() <= window.canyon.app.conditions.start).w,
    sliders: ["own-wind", "own-from", "own-dry"].map((id) => Number(document.getElementById(id).value)) }));
  check((await weather()).on === "evening", "dry and windy isn't what it starts with");
  await page.locator("label:has(#weather-spring)").click();
  const spring = await weather();
  check(spring.on === "spring" && spring.liveWoody > 100, `a cool spring day gave ${JSON.stringify(spring)}`);
  await page.locator("#own-weather summary").click();
  await page.evaluate(() => { for (const [id, v] of [["own-wind", 15], ["own-from", 90], ["own-dry", 80]]) { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event("input")); } });
  const own = await weather();
  check(own.on === "none" && own.sliders.join() === "15,90,80" && Math.abs(own.windSpeed - 15) < 3 && own.windGust > own.windSpeed, `their own weather came out as ${JSON.stringify(own)}`);
  const low = await page.evaluate(() => { const go = document.getElementById("go").getBoundingClientRect(); return go.bottom <= innerHeight && go.height > 40; });
  check(low, "with their own weather open, the start button isn't in view");
  await page.locator("#own-weather summary").click();
  await page.locator("label:has(#weather-evening)").click();
  // Back to where it was, so the fire that follows is always the same one.
  await page.evaluate((at) => { window.canyon.app.spot = at.split(",").map(Number); }, first.exact);
  console.log(`${engine}, ${name}: the marker moves with a tap${name === "computer" ? " and a drag" : ""}, and any weather can be set${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** While it burns: the canyon, a few words, the clock, and nothing over anything else. */
async function burning(page, screen) {
  const wrong = [], on = await buttons(page), size = page.viewportSize();
  if (on.join() !== "Start over,Firefighters,View,Stop and go back to exploring,Play") wrong.push(`while it burns there are these buttons: ${on.join(", ")}`);
  for (const [width, height] of screen.hasTouch ? [[390, 844], [360, 640]] : [[1280, 760], [900, 600], [721, 600]]) {
    await page.setViewportSize({ width, height });
    const { hits, share, out } = await page.evaluate(() => {
      const all = [".tally", ".corner > .row", ".timeline"].map((q) => [q, document.querySelector(q).getBoundingClientRect()]), hits = [], out = [];
      for (const [i, [a, p]] of all.entries()) {
        if (p.left < 0 || p.top < 0 || p.right > innerWidth || p.bottom > innerHeight) out.push(a);
        for (const [b, q] of all.slice(i + 1)) if (p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom) hits.push(`${a} and ${b}`);
      }
      return { hits, out, share: all.reduce((a, [, r]) => a + r.width * r.height, 0) / (innerWidth * innerHeight) };
    });
    if (hits.length || out.length) wrong.push(`${width} wide, these overlap: ${hits}; these stick out: ${out}`);
    if (share > 0.2) wrong.push(`${width} wide, ${(100 * share).toFixed()}% of the screen is covered while it burns`);
  }
  await page.setViewportSize(size);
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
    const { view, session } = window.canyon, p = view.camera.position, d = view.controls.target.clone().sub(p), v = visualViewport;
    return { up: p.y - view.terrain.heightAt(p.x, p.z), yaw: Math.atan2(d.x, -d.z), pitch: Math.atan2(-d.y, Math.hypot(d.x, d.z)), starts: session?.spec.starts.length ?? 0, page: [v.scale, v.pageLeft, v.pageTop, scrollX, scrollY].join() };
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

  // Taps: two are a zoom. One lights a fire, but only where a fire was asked for.
  const starts = (await now()).starts, tap = async (x = 200, y = 300) => {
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
  check((await now()).starts === starts && (await seen())[2] < far * 0.6, "a double tap didn't zoom, or lit a fire");
  const once = async (...at) => {
    await tap(...at);
    await page.waitForTimeout(500);
    await frame();
    await page.waitForTimeout(500);
  };
  await once();
  check(!(await page.evaluate(() => window.canyon.session)), "a tap while exploring started something");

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
  // While a fire is set up a tap only moves the marker, and while it burns it does nothing.
  await simulate(page, "wildfire");
  await page.waitForFunction(() => window.canyon.session?.ready, null, { polling: 250 });
  const settle = () => page.evaluate(() => { const { view, page } = window.canyon; page.tick(0); if (view.flight) view.flight.t = 0.999; view.still(); page.tick(0); });
  await settle();
  const was = await marker(page);
  for (let k = 0; k < 6 && (await marker(page)).exact === was.exact; k++) await once(70, 330); // see setting(). Not on the marker, which would be a drag
  const is = await marker(page);
  check(is.spot.join() !== was.spot.join() && !is.starts, `a tap while setting up went from ${JSON.stringify(was.spot)} to ${JSON.stringify(is.spot)}, with ${is.starts} fires`);
  await light(page);
  await settle();
  await once();
  await page.evaluate(() => window.canyon.page.tick(0));
  check((await now()).starts === 1 && (await page.evaluate(() => document.querySelector(".starts-here").hidden)), "a tap while it burns lit another fire, or the marker stayed");
  await page.evaluate(() => document.getElementById("leave").click());
  console.log(`${engine}: fingers move, zoom, turn and tilt the canyon${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** Move around with a real mouse, its wheel and the keys, the way Google Earth does it (src/scene/mouse.ts). */
async function mouse(page) {
  const wrong = [], check = (ok, what) => ok || wrong.push(`mouse: ${what}`), { mouse: m, keyboard } = page;
  const frame = (n = 1) => page.evaluate((n) => { const { view } = window.canyon; for (; n > 0; n--) view.steer(0.03); view.camera.updateMatrixWorld(); }, n);
  const mark = (x, y) => page.evaluate(([x, y]) => (window.mark = window.canyon.view.pick(x, y)).distanceTo(window.canyon.view.camera.position), [x, y]);
  const seen = () => page.evaluate(() => [...window.canyon.view.project(window.mark), window.mark.distanceTo(window.canyon.view.camera.position)]);
  const pose = () => page.evaluate(() => { const { view } = window.canyon; return { ...view.controls.pose, on: !!window.canyon.session, page: [visualViewport.scale, scrollX, scrollY].join() }; });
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
  await drag([700, 300], [860, 380]);
  await keyboard.up("Shift");
  const turned = await pose();
  check(turned.pitch < before.pitch - 0.1 && turned.yaw > before.yaw + 0.3, `Shift and a drag went from ${JSON.stringify(before)} to ${JSON.stringify(turned)}`);
  await drag([700, 300], [700, 200], "middle");
  check((await pose()).pitch > turned.pitch + 0.1, "the middle button didn't tilt");
  const back = await mark(700, 420);
  await drag([700, 420], [700, 330], "right");
  check((await seen())[2] > 1.2 * back, "a right drag up didn't go further out");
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
  check(!end.on && end.page === "1,0,0", `it left ${JSON.stringify(end)}`);
  console.log(`${engine}: a mouse and the keys move, zoom, turn and tilt the canyon${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** Nobody touches it: the whole fire is in the picture, and the view sways. A touch stops that. */
async function drift(page) {
  const wrong = [], look = (seconds) => page.evaluate((seconds) => {
    const { view, page } = window.canyon;
    for (let t = 0; t < seconds; t += 0.05) view.steer(0.05);
    view.camera.updateMatrixWorld();
    const { x, z, radius } = page.running().subject(), at = view.camera.position;
    let out = 0;
    for (let k = 0; k < 12; k++) {
      const p = at.clone().set(x + radius * Math.cos(k / 2), 0, z + radius * Math.sin(k / 2)), q = view.project(p.setY(view.terrain.heightAt(p.x, p.z)));
      if (!q || q[0] < 0 || q[0] > innerWidth || q[1] < 0 || q[1] > innerHeight) out++;
    }
    return { at: at.toArray(), out, radius: Math.round(radius) };
  }, seconds);
  const one = await look(25), two = await look(5);
  if (one.out || two.out) wrong.push(`left alone, the view lost sight of the fire: ${JSON.stringify([one, two])}`);
  if (Math.hypot(...one.at.map((v, k) => v - two.at[k])) < 5) wrong.push("left alone, the view didn't move");
  const still = await page.evaluate(() => { const { view } = window.canyon, c = view.camera.position; view.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 1, clientX: 600, clientY: 300, cancelable: true })); view.steer(0.5); const was = c.clone(); for (let k = 0; k < 100; k++) view.steer(0.05); return c.distanceTo(was); });
  if (still > 1) wrong.push(`it went on moving by itself after a touch: ${still.toFixed(1)} m`);
  console.log(`${engine}: left alone, the view keeps all ${two.radius} m of the fire in sight${wrong.length ? ", with trouble" : ""}`);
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
  await press("#crews-menu");
  const waits = await page.evaluate(() => document.querySelector("#watching").hidden);
  check(waits, "the way in to the firefighters showed before any were sent");
  await press("#crews-big");
  await until("#watching:not([hidden])");
  await press("#watch-crews");
  check(await page.evaluate(() => document.querySelector("#tool-crews").hidden), "their list stayed open over the canyon");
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
  await page.evaluate(() => { const { app, view } = window.canyon; app.setCrews("none"); view.flyHome(); view.flight.t = 0.999; view.still(); });
  await page.waitForFunction(() => !window.canyon.session.catchingUp, null, { polling: 500 });
  console.log(`${engine}: an engine was followed ("${near.says}") and ${hot.spots} hot places marked${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** A storm, from its two sliders to the roads it floods, and back. */
async function storm(page) {
  const wrong = [], check = (ok, what) => ok || wrong.push(`storm: ${what}`), text = (q) => page.evaluate((q) => document.querySelector(q)?.innerText ?? "", q);
  const set = (id, k) => page.evaluate(([id, k]) => { const i = document.getElementById(id); i.value = k; i.dispatchEvent(new Event("input")); }, [id, k]);
  const press = (id) => page.evaluate((id) => document.getElementById(id).click(), id);
  await simulate(page, "rain");
  await page.waitForFunction(() => window.canyon.page.running()?.scene, null, { polling: 250 });
  const on = await buttons(page);
  check(on.join() === "View,Stop and go back to exploring,Start the storm", `it has these buttons: ${on.join(", ")}`);
  check(/1\.7 inches/.test(await text("#much")), `once in 100 years for an hour is ${await text("#much")}, not NOAA's 1.72 inches`);
  await set("long", 15);
  check(/3\.2 inches/.test(await text("#much")), `once in 100 years for a day is ${await text("#much")}, not NOAA's 3.19 inches`);
  await set("long", 4);
  const began = Date.now();
  await press("go");
  await page.waitForFunction(() => window.canyon.page.running().scene.result, null, { polling: 250 });
  const took = (Date.now() - began) / 1000;
  const now = await page.evaluate(() => {
    const { view, page } = window.canyon, { scene } = page.running();
    view.hold(true);
    document.getElementById("play").click();
    scene.now = scene.frames.reduce((a, f) => (f.shut.length > a.shut.length ? f : a)).t;
    view.onFrame(0.05);
    view.still();
    const { result, frame } = scene;
    return { says: [...document.querySelectorAll(".tally p")].map((p) => p.textContent).join(", "), result, shut: frame.shut.length, marked: view.terrain.marks().image.data.reduce((a, v) => a + (v ? 1 : 0), 0) };
  });
  check(now.result.road > 0 && now.shut > 0 && now.marked === now.shut, `it left ${JSON.stringify(now)}`);
  check(/in of rain, .* of road under water/.test(now.says) && (await page.locator("#see").isVisible()), `over the canyon it says "${now.says}"`);
  await press("storm-menu");
  check(/In all, this storm floods/.test(await text("#tool-storm")) && /rough/.test(await text("#tool-storm")), "it doesn't say what the storm came to, or that it's rough");
  await press("again");
  check((await page.locator("#rare").isVisible()) && !(await page.evaluate(() => window.canyon.page.running().started())), "Start over didn't lead back to the sliders");
  await press("leave");
  await page.evaluate(() => window.canyon.view.onFrame(0.05));
  check(await page.evaluate(() => !window.canyon.view.terrain.marks().image.data.some((v) => v)), "roads stayed marked after it closed");
  console.log(`${engine}: a 90 minute storm took ${took.toFixed(1)} s; ${now.says}${wrong.length ? ", with trouble" : ""}`);
  return wrong;
}

/** While exploring: drive up the canyon with a thumb or the keys, get out, find some animals, and see that a simulation puts both away. */
async function drive(page, touch) {
  const wrong = [], check = (ok, what) => ok || wrong.push(`exploring: ${what}`), press = (what) => page.evaluate((q) => document.querySelector(q).click(), what);
  /** Nothing moves by itself while the view is held: step it along, as drawing would. */
  const run = (seconds) => page.evaluate((s) => { const { view } = window.canyon; for (let k = 0; k < s * 30; k++) { view.onFrame(1 / 30); view.steer(1 / 30); } }, seconds);
  await page.waitForFunction(() => window.canyon.explore, null, { polling: 300 });
  await run(0.1);
  await press("#drive");
  await page.waitForFunction(() => window.canyon.explore.drive?.on, null, { polling: 300 });
  await run(2);
  const where = () => page.evaluate(() => { const { car } = window.canyon.explore.drive, { view } = window.canyon; return { x: car.x, z: car.z, yaw: car.yaw, mph: car.speed * 2.237, over: car.on.over, road: car.on.way.name, eye: view.camera.position.distanceTo(view.controls.target) }; });
  const from = await where();
  const hold = async (on) => {
    if (!touch) return on ? page.keyboard.down("ArrowUp") : page.keyboard.up("ArrowUp");
    await page.evaluate((t) => document.querySelector(".pedals .go").dispatchEvent(new PointerEvent(t, { pointerId: 7, pointerType: "touch", bubbles: true, cancelable: true })), on ? "pointerdown" : "pointerup");
  };
  await hold(true);
  await run(15);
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
  // Along with a bird, and back.
  await press("#animals");
  await press("#find-raven");
  await page.waitForFunction(() => window.canyon.explore.wild.following, null, { polling: 300 });
  await run(8);
  const bird = await page.evaluate(() => { const { view } = window.canyon; view.still(); return { off: view.camera.position.distanceTo(view.controls.target), up: view.controls.target.y - view.terrain.heightAt(view.controls.target.x, view.controls.target.z), bar: !!document.querySelector(".along button")?.offsetWidth }; });
  check(bird.off < 8 && bird.up > 5 && bird.bar, `flying along with a raven: ${JSON.stringify(bird)}`);
  await press("#leave-animal");
  await run(0.1);
  check(await page.evaluate(() => !window.canyon.explore.wild.following && !window.canyon.view.controls.busy && document.querySelector(".along").hidden), "it still flies along after Done");
  await simulate(page, "wildfire");
  await page.waitForFunction(() => window.canyon.session?.ready, null, { polling: 300 });
  check(await page.evaluate(() => !window.canyon.explore.wild.beasts.group.visible), "the animals stayed out in a simulation");
  await press("#leave");
  await run(0.1);
  check(await page.evaluate(() => window.canyon.explore.wild.beasts.group.visible), "the animals didn't come back after it");
  console.log(`${engine}: drove ${Math.hypot(still.x - from.x, still.z - from.z).toFixed()} m on ${going.road || "a road"} at up to ${going.mph.toFixed()} mph; "${herd.says}", ${herd.near + herd.far} drawn, ${Math.round(herd.triangles)} triangles`);
  return wrong;
}

/** On the whole map only: a fire that burns past the square it started in, then a real fire's replay, left halfway. */
async function further(page) {
  const wrong = [], until = async (minutes) => {
    await page.evaluate((m) => { const s = window.canyon.session; s.playing = false; window.until = m * 60; s.send({ type: "until", t: window.until }); }, minutes);
    await page.waitForFunction(() => window.canyon.session.ahead >= window.until, null, { polling: 500 });
    await page.evaluate(() => { window.canyon.session.seek(window.until); window.canyon.view.still(); });
  };
  const look = () => page.evaluate(() => { const { app, session } = window.canyon, w = app.first.window, { box } = session.frame, tall = w.tall ?? 12000; return { x: w.x, y: w.y, wide: w.wide ?? 12000, tall, north: w.y + tall - 10 * box.r, acres: Math.round(session.stats.burnedHa * 2.47105), start: app.cellWorld(session.spec.starts[0].col, session.spec.starts[0].row).join() }; });
  await page.evaluate(() => document.getElementById("again").click());
  await light(page);
  // Real nights are calm, so a fire can take days to get that far. Here the afternoon's wind goes on blowing.
  await page.evaluate(() => { const s = window.canyon.session, { w } = s.spec.weather.findLast((h) => h.time.getTime() <= s.spec.start); s.change({ weather: { ...w, windSpeed: 9, windGust: 14, windFromDeg: 225 } }); });
  await page.waitForFunction(() => !window.canyon.session.catchingUp, null, { polling: 500 });
  const before = await look();
  const began = await page.evaluate(() => window.canyon.app.spot);
  await until(600);
  const after = await look();
  if (after.tall <= before.tall || after.north <= before.y + before.tall) wrong.push(`the fire stopped at its square's edge: ${JSON.stringify([before, after])}`);
  if (after.start !== before.start) wrong.push("the fire's start moved when its square grew");
  console.log(`${engine}: after 10 hours ${after.acres} acres, ${((after.north - before.y - before.tall) / 1000).toFixed(1)} km past where the square ended, in ${after.wide / 1000} by ${after.tall / 1000} km`);
  await page.evaluate(() => document.getElementById("again").click());
  await page.evaluate(() => document.getElementById("replay-parleys-canyon-2021").click());
  await page.waitForFunction(() => { const { app, session } = window.canyon; return app.past && session.ready && session.spec.starts.length === 2; }, null, { polling: 500 });
  await until(300);
  const replay = await look();
  await page.evaluate(() => window.canyon.view.onFrame(0));
  if (!(await page.evaluate(() => /Blue line/.test(document.querySelector(".tally").textContent) && window.canyon.view.edgeShown))) wrong.push("the real fire's edge isn't there, or isn't explained");
  if (!(replay.acres > 100)) wrong.push(`the replay burned only ${replay.acres} acres in 5 hours`);
  console.log(`${engine}: 5 hours into the replay ${replay.acres} acres`);
  // Leaving in the middle of it: its firefighters go too, and it's the canyon again.
  await page.waitForFunction(() => {
    const { view } = window.canyon;
    if (view.flight) view.flight.t = 0.999; // be there, rather than fly
    view.still();
    view.onFrame(0.05);
    return document.querySelector(".mark:not([hidden])");
  }, null, { polling: 500 });
  await page.evaluate(() => { window.app = window.canyon.app; document.getElementById("leave").click(); });
  await page.waitForFunction(() => !window.app.past && !window.app.moving, null, { polling: 500 });
  await page.waitForTimeout(500);
  const on = await buttons(page);
  if (on.join() !== FIRST) wrong.push(`after leaving the replay, these buttons: ${on.join(", ")}`);
  await page.evaluate(() => document.getElementById("simulate-wildfire").click());
  await page.waitForFunction(() => window.canyon.session?.ready && !window.canyon.session.spec.starts.length, null, { polling: 500 });
  await page.evaluate((at) => { window.canyon.page.tick(0); window.canyon.app.spot = at; }, began);
  await light(page);
  if ((await look()).start !== before.start) wrong.push("after the replay the same spot was somewhere else");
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
  await page.goto(`${url}?quality=low`);
  // Everything on the first screen is there as soon as the canyon is, not once the hills, the trees and the look have come too.
  await page.waitForSelector("#loading.done", { state: "attached" });
  if ((await buttons(page)).join() !== FIRST) wrong.push(`when the canyon came up there were only these buttons: ${(await buttons(page)).join(", ")}`);
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  const seen = (Date.now() - began) / 1000, [e, n, high] = FROM[name];
  wrong.push(...await arrive(page, () => [...sizes.keys()]));
  const up = await page.evaluate(([e, n]) => { const { view, first } = window.canyon, half = first.meta.size_m / 2; return view.camera.position.y - view.terrain.heightAt(e - half, half - n); }, [e, n]);
  if (Math.abs(up - high) > 20) wrong.push(`the first view is from ${up.toFixed(0)} m up, not ${high}`);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}-first.jpg`, type: "jpeg", quality: 80, timeout: 240_000 });
  await simulate(page, "wildfire");
  await page.waitForFunction(() => window.canyon.session?.ready, null, { polling: 250 });
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}-setup.jpg`, type: "jpeg", quality: 80, timeout: 240_000 });
  await page.evaluate(() => window.canyon.view.hold(true)); // drawing in software is slow
  wrong.push(...await setting(page, name));
  await light(page);
  // Software 3D is slow, so wind the clock on rather than wait: an hour in.
  await page.evaluate(() => { const s = window.canyon.session; s.playing = false; s.send({ type: "until", t: 3600 }); });
  await page.waitForFunction(() => window.canyon.session.ahead >= 3600, null, { polling: 500 });
  await page.evaluate(async () => {
    const { session, view } = window.canyon;
    session.seek(3600);
    view.hold(true);
    if (view.flight) view.flight.t = 0.999;
    await view.arrive();
    for (let k = 0; k < 4; k++) view.still();
  });
  await page.waitForTimeout(500);
  wrong.push(...await drift(page));
  const now = await page.evaluate(() => ({ acres: window.canyon.session.stats.burnedHa * 2.47105, tally: [...document.querySelectorAll(".tally p")].map((p) => p.textContent).join(", "), detail: window.canyon.view.detail }));
  // About 40 acres is normal at the spread speeds set on real fires, as the evening's wind dies down. Well under that,
  // something has stopped it.
  if (!(now.acres > 25)) wrong.push(`after an hour only ${now.acres.toFixed(0)} acres have burned`);
  const mb = [...sizes.values()].reduce((a, b) => a + b, 0) / 1e6;
  // GitHub Pages squeezes text on the way.
  const sent = [...sizes].reduce((a, [u, n]) => a + (/\.(js|css|json|html)$|\/(\?.*)?$/.test(u) ? gzipSync(readFileSync(fileOf(u))).length : n), 0) / 1e6;
  const files = sizes.size;
  if (mb > MOST[name]) wrong.push(`it downloads ${mb.toFixed(1)} MB, over ${MOST[name]}`);
  wrong.push(...await burning(page, screen));
  wrong.push(...await crews(page));
  if (SITE) wrong.push(...await further(page));
  // Back to exploring: nothing burning, nothing in the way.
  await page.evaluate(() => document.getElementById("leave").click());
  await page.waitForFunction(() => !window.canyon.view.flames.length, null, { polling: 250 });
  const left = await buttons(page);
  if (left.join() !== FIRST) wrong.push(`back on the first screen, these buttons: ${left.join(", ")}`);
  wrong.push(...await (screen.hasTouch ? fingers(page) : mouse(page)));
  wrong.push(...await drive(page, screen.hasTouch));
  wrong.push(...await storm(page));
  await page.close();
  console.log(`${engine}, ${name}: up after ${seen.toFixed(0)} s, ${mb.toFixed(1)} MB in ${files} files, ${sent.toFixed(1)} MB as GitHub Pages sends it; after an hour: ${now.tally}; detailed trees and homes ${now.detail ? "on" : "off"}`);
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
