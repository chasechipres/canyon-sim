// Opens the built demo in a real browser, on a computer's screen and a phone's, and checks that it starts with only the canyon,
// that a wildfire opens, spreads and brings in its steps one at a time, that fingers move the canyon and the panel on the
// phone's, that the car drives and animals can be found, that nothing on the page complains, that nothing is fetched from anywhere
// else, and how much it downloads.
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
/** Open one of the wildfire's steps, however far they'd got. */
const step = (page, id) => page.evaluate((id) => { if (document.getElementById(`open-${id}`).hidden) document.getElementById("every").click(); document.getElementById(`open-${id}`).click(); }, id);
/** The fire at the spot the app picks. */
const spot = async (page) => {
  await page.evaluate(() => document.getElementById("spot").click());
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
  await page.waitForSelector("#animals");
  const wrong = [], on = await buttons(page);
  if (on.join() !== FIRST) wrong.push(`the first screen has these buttons: ${on.join(", ")}`);
  if (await page.evaluate(() => !!window.canyon.session)) wrong.push("something is being simulated before anyone asked");
  const early = asked().filter((u) => /wildfire-|storm-|creeks|\/worker-|rain\.worker|\/fire\/|\/(car|animals)\.glb/.test(u));
  if (early.length) wrong.push(`fetched before anyone asked for it: ${early.slice(0, 3).join(", ")}`);
  return wrong;
}
/** Every step in turn, from the "Next" button: one more tab each time, and only that one open. */
async function steps(page) {
  const wrong = [], open = () => page.evaluate(() => ({ tabs: [...document.querySelectorAll('[role="tab"]')].filter((t) => !t.hidden).map((t) => t.textContent), on: document.querySelector('[role="tab"][aria-selected="true"]').textContent, pages: [...document.querySelectorAll('[role="tabpanel"]')].filter((p) => !p.hidden).length, focus: document.activeElement.textContent }));
  for (const [k, name] of ["Weather", "Crews", "Protect", "Look closer", "Fine-tune"].entries()) {
    await page.locator("#next").click();
    const is = await open();
    if (is.tabs.length !== k + 2 || is.on !== name || is.pages !== 1 || is.focus !== name) wrong.push(`Next led to ${JSON.stringify(is)}, not ${name}`);
  }
  if (await page.locator("#next").isVisible()) wrong.push("there's still a Next button after the last step");
  await page.keyboard.press("ArrowRight");
  if ((await open()).on !== "Fire") wrong.push("the arrow keys don't go round the tabs");
  return wrong;
}

/** The phone's panel under a finger: up, down, and still scrolling inside. */
async function panel(page) {
  const wrong = [], cdp = engine === "chromium" ? await page.context().newCDPSession(page) : null;
  const check = (ok, what) => ok || wrong.push(`panel: ${what}`);
  /** One finger along a line, in the time a person takes. Chrome gets a real one, Safari's engine a made-up one. */
  const swipe = async (x, from, to, ms = 250) => {
    const steps = Math.max(3, Math.round(ms / 16));
    if (!cdp) return page.evaluate(async ([x, from, to, steps]) => {
      const on = document.elementFromPoint(x, from), send = (type, y) => on.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }] }));
      send("touchstart", from);
      for (let k = 1; k <= steps; k++) {
        await new Promise((ok) => setTimeout(ok, 16));
        send("touchmove", from + ((to - from) * k) / steps);
      }
      send("touchend");
    }, [x, from, to, steps]);
    // The times are said, not left to how fast this machine is: a flick is a flick because of them.
    let timestamp = Date.now() / 1000;
    const send = (type, ...ys) => cdp.send("Input.dispatchTouchEvent", { type, timestamp, touchPoints: ys.map((y) => ({ x, y, id: 0 })) });
    await send("touchStart", from);
    for (let k = 1; k <= steps; k++) {
      timestamp += ms / steps / 1000;
      await send("touchMove", from + ((to - from) * k) / steps);
      await page.waitForTimeout(12);
    }
    await send("touchEnd");
  };
  const now = async () => {
    await page.waitForTimeout(600);
    return page.evaluate(() => {
      const side = document.querySelector(".side"), r = side.getBoundingClientRect(), { view } = window.canyon;
      return { top: Math.round(r.top), high: Math.round(r.height), bottom: Math.round(innerHeight - r.bottom), folded: side.classList.contains("folded"), tall: side.classList.contains("tall"), busy: side.classList.contains("pulled"), scrolled: document.querySelector(".body").scrollTop, tab: document.querySelector('[role="tab"][aria-selected="true"]').textContent, camera: view.camera.position.toArray().map(Math.round).join(), starts: window.canyon.session.spec.starts.length, page: [visualViewport.scale, scrollX, scrollY].join() };
    });
  };
  const grip = async () => (await page.locator(".grip").boundingBox()).y + 10;
  await step(page, "protect");
  await page.evaluate(() => { window.canyon.session.playing = false; document.querySelector("#own-plan").open = true; });
  await swipe(200, await grip(), 200, 400);
  const begin = await now(), asked = begin;
  check(asked.tall && asked.tab === "Protect" && asked.scrolled === 0, `a pull right up at first left it at ${JSON.stringify(asked)}`);

  await swipe(200, asked.top + 140, asked.top + 340, 700);
  let is = await now();
  check(!is.folded && !is.tall, `a slow pull down on what's in it left it at ${JSON.stringify(is)}`);
  await swipe(200, is.top + 140, is.top + 370);
  check((await now()).folded, "a pull down on what's in it didn't close it");
  await swipe(200, await grip(), 560);
  is = await now();
  check(!is.folded && !is.tall, `a pull up on the handle left it at ${JSON.stringify(is)}`);
  if (cdp) {
    await swipe(200, is.top + 260, is.top + 130, 400);
    is = await now();
    check(!is.folded && is.scrolled > 40, `a swipe up inside didn't scroll it: ${JSON.stringify(is)}`);
    await swipe(200, is.top + 140, is.top + 170, 400);
    const back = await now();
    check(!back.folded && back.scrolled < is.scrolled, `a swipe down inside didn't scroll it back: ${JSON.stringify(back)}`);
  }
  await swipe(200, await grip(), 180, 400);
  is = await now();
  check(is.tall && is.high === asked.high, `a pull right up left it at ${JSON.stringify(is)}`);
  await swipe(200, await grip(), 800, 300);
  check((await now()).folded, "a long pull down didn't close it");
  // By its name too; then a short flick.
  const title = await page.locator(".side h2").boundingBox(), x = title.x + title.width / 2;
  await swipe(x, title.y + 10, 560);
  is = await now();
  check(!is.folded && is.tab === "Protect", `a pull up on its name left it at ${JSON.stringify(is)}`);
  await swipe(200, await grip(), (await grip()) + 60, 80);
  check((await now()).folded, "a flick down didn't close it");
  await page.locator(".grip").tap();
  check(!(await now()).folded, "a tap on the handle didn't open it");
  await page.locator(".grip").tap();
  check((await now()).folded, "a tap on the handle didn't close it");
  await page.locator(".grip").focus();
  await page.keyboard.press("Enter");
  check(!(await now()).folded, "Enter on the handle didn't open it");
  await page.keyboard.press("Escape");
  is = await now();
  check(is.folded && !is.busy, "Escape didn't close it");
  check(is.camera === begin.camera && is.starts === begin.starts, "pulling the panel moved the canyon or lit a fire");
  check(is.bottom === 0 && is.page === "1,0,0", `the page moved: ${is.bottom}, ${is.page}`);
  console.log(`${engine}: the panel goes up and down with a finger, a tap and a key${wrong.length ? ", with trouble" : ""}`);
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
  const starts = (await now()).starts, tap = async () => {
    await page.touchscreen.tap(200, 300);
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
  const once = async () => {
    await tap();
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
  // Now ask for a fire, and light it with a tap.
  await simulate(page, "wildfire");
  await page.waitForFunction(() => window.canyon.session?.ready, null, { polling: 250 });
  await page.evaluate(() => window.canyon.view.stopFlight());
  await once();
  await page.waitForFunction(() => window.canyon.session.spec.starts.length, null, { polling: 250, timeout: 60_000 }).catch(() => {});
  const lit = await page.evaluate(() => ({ starts: window.canyon.session.spec.starts.length, folded: document.querySelector(".side").classList.contains("folded") }));
  check(lit.starts === 1 && lit.folded, `a tap where a fire was asked for left ${JSON.stringify(lit)}`);
  await once();
  check((await now()).starts === 1, "a second tap lit another fire without asking");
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
  const waits = await page.evaluate(() => document.querySelector("#watching").hidden);
  check(waits, "the way in to the firefighters showed before any were sent");
  await step(page, "crews");
  await press("#crews-big");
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

/** A storm, from its two sliders to the roads it floods, and back. */
async function storm(page) {
  const wrong = [], check = (ok, what) => ok || wrong.push(`storm: ${what}`), text = (q) => page.evaluate((q) => document.querySelector(q)?.innerText ?? "", q);
  const set = (id, k) => page.evaluate(([id, k]) => { const i = document.getElementById(id); i.value = k; i.dispatchEvent(new Event("input")); }, [id, k]);
  const press = (id) => page.evaluate((id) => document.getElementById(id).click(), id);
  await simulate(page, "rain");
  await page.waitForFunction(() => window.canyon.page.running()?.scene && !document.getElementById("rain").disabled, null, { polling: 250 });
  check(/1\.7 inches/.test(await text("#much")), `once in 100 years for an hour is ${await text("#much")}, not NOAA's 1.72 inches`);
  await set("long", 15);
  check(/3\.2 inches/.test(await text("#much")), `once in 100 years for a day is ${await text("#much")}, not NOAA's 3.19 inches`);
  await set("long", 4);
  const began = Date.now();
  await press("rain");
  await page.waitForFunction(() => window.canyon.page.running().scene.result, null, { polling: 250 });
  const took = (Date.now() - began) / 1000;
  const now = await page.evaluate(() => {
    const { view, page } = window.canyon, r = page.running(), { scene } = r;
    view.hold(true);
    document.getElementById("play").click();
    scene.now = scene.frames.reduce((a, f) => (f.shut.length > a.shut.length ? f : a)).t;
    view.onFrame(0.05);
    view.still();
    const { result, frame } = scene;
    return { says: r.headline(), result, shut: frame.shut.length, marked: view.terrain.overlay.image.data.reduce((a, v, i) => a + (i % 4 === 0 && v ? 1 : 0), 0) };
  });
  check(now.result.road > 0 && now.shut > 0 && now.marked === now.shut, `it left ${JSON.stringify(now)}`);
  check(/In all, this storm floods/.test(await text(".side")) || (await page.evaluate(() => document.querySelector(".side").classList.contains("folded"))), "it doesn't say what the storm came to");
  await press("again");
  check(await page.evaluate(() => !document.getElementById("rain").closest("section").hidden), "Another storm didn't lead back to the sliders");
  await press("leave");
  await page.evaluate(() => window.canyon.view.onFrame(0.05));
  check(await page.evaluate(() => !window.canyon.view.terrain.overlay.image.data.some((v) => v)), "roads stayed marked after it closed");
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
  await press("#get-out");
  await run(0.1);
  check(await page.evaluate(() => !document.body.dataset.driving && document.querySelector(".drive").hidden && !window.canyon.view.controls.busy), "getting out left the car's view on");
  await press("#animals");
  await page.waitForFunction(() => /sighting/.test(document.querySelector(".hint").textContent) && window.canyon.view.flight, null, { polling: 300 });
  const herd = await page.evaluate(() => { const { view, explore } = window.canyon; Object.assign(view.flight, { t: 1 }); view.still(); for (let k = 0; k < 60; k++) view.onFrame(1 / 30); view.still(); return { ...explore.wild.beasts.drawn, says: document.querySelector(".hint").textContent }; });
  check(herd.near + herd.far > 0, `no animals to see: ${JSON.stringify(herd)}`);
  await simulate(page, "wildfire");
  await page.waitForFunction(() => window.canyon.session?.ready, null, { polling: 300 });
  check(await page.evaluate(() => !window.canyon.explore.wild.beasts.group.visible), "the animals stayed out in a simulation");
  await press("#leave");
  await run(0.1);
  check(await page.evaluate(() => window.canyon.explore.wild.beasts.group.visible), "the animals didn't come back after it");
  console.log(`${engine}: drove ${Math.hypot(still.x - from.x, still.z - from.z).toFixed()} m on ${going.road || "a road"} at up to ${going.mph.toFixed()} mph; "${herd.says}", ${herd.near + herd.far} drawn, ${Math.round(herd.triangles)} triangles`);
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
  await page.evaluate(() => document.getElementById("clear").click());
  await spot(page);
  // Real nights are calm, so a fire can take days to get that far. Here the afternoon's wind goes on blowing.
  await page.evaluate(() => { const s = window.canyon.session, { w } = s.spec.weather.findLast((h) => h.time.getTime() <= s.spec.start); s.change({ weather: { ...w, windSpeed: 9, windGust: 14, windFromDeg: 225 } }); });
  await page.waitForFunction(() => !window.canyon.session.catchingUp, null, { polling: 500 });
  const before = await look();
  await until(600);
  const after = await look();
  if (after.tall <= before.tall || after.north <= before.y + before.tall) wrong.push(`the fire stopped at its square's edge: ${JSON.stringify([before, after])}`);
  if (after.start !== before.start) wrong.push("the fire's start moved when its square grew");
  console.log(`${engine}: after 10 hours ${after.acres} acres, ${((after.north - before.y - before.tall) / 1000).toFixed(1)} km past where the square ended, in ${after.wide / 1000} by ${after.tall / 1000} km`);
  await page.evaluate(() => document.getElementById("clear").click());
  await page.evaluate(() => document.getElementById("replay-parleys-canyon-2021").click());
  await page.waitForFunction(() => { const { app, session } = window.canyon; return app.past && session.ready && session.spec.starts.length === 2; }, null, { polling: 500 });
  await until(300);
  const replay = await look();
  await page.evaluate(() => window.canyon.view.onFrame(0));
  if (!(await page.evaluate(() => document.getElementById("real-edge").checked && window.canyon.view.edgeShown))) wrong.push("the real fire's edge and its switch don't agree");
  if (!(replay.acres > 100)) wrong.push(`the replay burned only ${replay.acres} acres in 5 hours`);
  console.log(`${engine}: 5 hours into the replay ${replay.acres} acres`);
  await page.evaluate(() => document.getElementById("replay-leave").click());
  await page.waitForFunction(() => { const { app, session } = window.canyon; return !app.past && session.ready && !session.spec.starts.length; }, null, { polling: 500 });
  await spot(page);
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
  await simulate(page, "wildfire");
  await page.waitForFunction(() => window.canyon.session?.ready, null, { polling: 250 });
  await spot(page);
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
  wrong.push(...await drift(page));
  const now = await page.evaluate(() => ({ acres: window.canyon.session.stats.burnedHa * 2.47105, tally: window.canyon.page.running().headline(), detail: window.canyon.view.detail }));
  // About 40 acres is normal at the spread speeds set on real fires, as the evening's wind dies down. Well under that,
  // something has stopped it.
  if (!(now.acres > 25)) wrong.push(`after an hour only ${now.acres.toFixed(0)} acres have burned`);
  const mb = [...sizes.values()].reduce((a, b) => a + b, 0) / 1e6;
  // GitHub Pages squeezes text on the way.
  const sent = [...sizes].reduce((a, [u, n]) => a + (/\.(js|css|json|html)$|\/(\?.*)?$/.test(u) ? gzipSync(readFileSync(fileOf(u))).length : n), 0) / 1e6;
  const files = sizes.size;
  if (mb > MOST[name]) wrong.push(`it downloads ${mb.toFixed(1)} MB, over ${MOST[name]}`);
  wrong.push(...await steps(page));
  if (name === "computer") {
    await step(page, "protect");
    await page.click("#compare");
    await page.waitForSelector(".answer strong");
    if (!(await page.locator(".plan").count())) wrong.push("trying what protects homes showed no plans");
    await page.evaluate(() => { const go = document.querySelector("#compare"); if (go.textContent === "Stop") go.click(); });
    for (const width of [1280, 900, 721]) {
      await page.setViewportSize({ width, height: 600 });
      const { over, low } = await page.evaluate(() => { const box = (q) => document.querySelector(q).getBoundingClientRect(), side = box(".side"); return { over: side.right > box("#view-menu").left, low: side.bottom > box(".timeline").top }; });
      if (over || low) wrong.push(`${width} wide, the panel covers ${over ? "the round button" : "the clock"}`);
    }
    await page.setViewportSize(screen.viewport);
  } else wrong.push(...await panel(page));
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
