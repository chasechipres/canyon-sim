// Opens the built demo in a real browser, on a computer's screen and a phone's, and checks that it starts with only the canyon,
// that a wildfire is set up with one card, spreads, and leaves the canyon the screen, that fingers move the canyon on the
// phone's, that nothing on the page complains, that nothing is fetched from anywhere else, and how much it downloads.
// Run by .github/workflows/pages.yml before anything is published. To run it yourself: `npm run demo`, then this.
// WHICH=site checks the live site instead (`npm run site`), and there also a fire that outgrows its square, and the replay.
// BROWSER=webkit tries Safari's engine, the one iPhones use. SCREENS=phone checks only that.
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
const browser = await playwright[engine].launch(engine === "chromium" ? { channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } : {});

/** What a person sees: the buttons on the screen, by their words or labels. */
const buttons = (page) => page.evaluate(() => [...document.querySelectorAll("#ui button")].filter((b) => b.offsetWidth && b.getClientRects().length).map((b) => b.ariaLabel || b.textContent));
/** The start marker's point on the screen, and how many fires are burning. */
const marker = (page) => page.evaluate(() => { const { page: shell, app, view, session } = window.canyon; shell.tick(0); const m = document.querySelector(".starts-here"), r = m.getBoundingClientRect(), card = document.querySelector(".setup").getBoundingClientRect(); return { x: r.left, y: r.top, shown: !m.hidden, label: m.firstChild.getBoundingClientRect().toJSON(), card: card.toJSON(), spot: app.spot.map(Math.round), exact: app.spot.join(), under: Math.round(view.terrain.heightAt(...app.spot)), starts: session.spec.starts.length }; });
/** Start the fire that's set up. */
const light = async (page) => {
  await page.evaluate(() => document.getElementById("go").click());
  await page.waitForFunction(() => window.canyon.session.spec.starts.length === 1 && window.canyon.session.frame && !window.canyon.session.catchingUp, null, { polling: 250 });
};

/** Nothing but the canyon to begin with, and nothing of a fire until it's asked for. */
async function arrive(page, asked) {
  const wrong = [], on = await buttons(page);
  if (on.join() !== "View,Simulate a wildfire") wrong.push(`the first screen has these buttons: ${on.join(", ")}`);
  if (await page.evaluate(() => !!window.canyon.session)) wrong.push("something is being simulated before anyone asked");
  const early = asked().filter((u) => /wildfire-|\/worker-|\/fire\//.test(u));
  if (early.length) wrong.push(`fetched before anyone asked for a fire: ${early.slice(0, 3).join(", ")}`);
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
    await page.evaluate(() => window.canyon.view.touch.update(0.016));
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
  const weather = () => page.evaluate(() => ({ on: document.querySelector('.weathers :checked')?.value ?? "none", ...window.canyon.app.conditions.weather }));
  check((await weather()).on === "evening", "dry and windy isn't what it starts with");
  await page.locator("label:has(#weather-spring)").click();
  const spring = await weather();
  check(spring.on === "spring" && spring.liveWoody > 100, `a cool spring day gave ${JSON.stringify(spring)}`);
  await page.locator("#own-weather summary").click();
  await page.evaluate(() => { for (const [id, v] of [["own-wind", 15], ["own-from", 90], ["own-dry", 80]]) { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event("input")); } });
  const own = await weather();
  check(own.on === "none" && own.windSpeed === 15 && own.windFromDeg === 90 && own.rh === 15 && own.windGust > 15, `their own weather came out as ${JSON.stringify(own)}`);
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
    return { up: p.y - view.terrain.heightAt(p.x, p.z), yaw: Math.atan2(d.x, -d.z), pitch: Math.atan2(-d.y, Math.hypot(d.x, d.z)), starts: session?.spec.starts.length ?? 0, page: [v.scale, v.pageLeft, v.pageTop, scrollX, scrollY].join() };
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
  await page.locator("#simulate").tap();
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
  if (on.join() !== "View,Simulate a wildfire") wrong.push(`after leaving the replay, these buttons: ${on.join(", ")}`);
  await page.evaluate(() => document.getElementById("simulate").click());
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
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  const seen = (Date.now() - began) / 1000, [e, n, high] = FROM[name];
  wrong.push(...await arrive(page, () => [...sizes.keys()]));
  const up = await page.evaluate(([e, n]) => { const { view, first } = window.canyon, half = first.meta.size_m / 2; return view.camera.position.y - view.terrain.heightAt(e - half, half - n); }, [e, n]);
  if (Math.abs(up - high) > 20) wrong.push(`the first view is from ${up.toFixed(0)} m up, not ${high}`);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}-first.jpg`, type: "jpeg", quality: 80, timeout: 240_000 });
  await page.locator("#simulate").click();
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
  const now = await page.evaluate(() => ({ acres: window.canyon.session.stats.burnedHa * 2.47105, tally: [...document.querySelectorAll(".tally p")].map((p) => p.textContent).join(", "), detail: window.canyon.view.detail }));
  // About 66 acres is normal at the spread speeds set on real fires. Well under that, something has stopped it.
  if (!(now.acres > 40)) wrong.push(`after an hour only ${now.acres.toFixed(0)} acres have burned`);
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
  if (left.join() !== "View,Simulate a wildfire") wrong.push(`back on the first screen, these buttons: ${left.join(", ")}`);
  if (screen.hasTouch) wrong.push(...await fingers(page));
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
