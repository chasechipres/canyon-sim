// Takes pictures of the app in a real browser (Chrome with software 3D). Run by .github/workflows/pictures.yml on
// GitHub's machines. To run it yourself: `npm run build && npm run preview`, then `npm run screenshots` in another
// terminal. Writes pictures/*.png and pictures/console.txt, which holds anything the page complained about.
// Only made-up tags are ever used here, never yours: the browser starts empty.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const url = process.env.SCREENSHOT_URL ?? "http://127.0.0.1:4173/";
mkdirSync("pictures", { recursive: true });
const log = { lines: [], push(x) { this.lines.push(x); writeFileSync("pictures/console.txt", this.lines.join("\n") + "\n"); } }; // saved as it goes
let bad = 0;
const watch = (page, who) => {
  page.setDefaultTimeout(150_000);
  page.on("console", (m) => {
    // The app looks for NOAA's newest weather run, and the browser notes each one that isn't there yet. That's expected.
    if (m.type() === "error" && !/hrrrzarr/.test(m.location().url)) bad++;
    if (m.type() !== "debug") log.push(`[${who} ${m.type()}] ${m.text()}`);
  });
  page.on("pageerror", (e) => {
    bad++;
    log.push(`[${who} crash] ${e.message}`);
  });
};
const step = async (name, f) => {
  const t = Date.now();
  try {
    await f();
    log.push(`${name}: ${((Date.now() - t) / 1000).toFixed(0)} s`);
  } catch (e) {
    bad++;
    log.push(`${name} FAILED: ${e.message.split("\n")[0]}`);
  }
};
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const snap = (page, name) => page.screenshot({ path: `pictures/${name}.png`, timeout: 150_000 });
/** Stand somewhere and look somewhere. Metres east and north of the region's corner (data/region.json), and above the ground, so
 * the same numbers show the same view whatever the size of the map. */
const look = (page, ...p) => page.evaluate(([x, y, up, tx, ty, tup]) => {
  const { view, app } = window.canyon, S = app.first.meta.size_m, at = (e, n, h) => [e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + h, S / 2 - n];
  view.flyTo(view.camera.position.clone().set(...at(x, y, up)), view.controls.target.clone().set(...at(tx, ty, tup)), true);
}, p);
/** The views to compare from one version to the next. */
const VIEWS = {
  "view-homes": [2920, 1000, 130, 2750, 1500, 10],
  "view-home-close": [3056, 580, 30, 2984, 652, 3],
  "view-trees-close": [2440, 3470, 24, 2490, 3570, 7],
  "view-hillside": [2100, 900, 220, 1500, 2600, 0],
  "view-north": [2600, 3300, 700, 3840, 10500, 0],
  "view-lewis-peak": [4300, 9300, 260, 3840, 10500, 0],
  "view-i80": [8300, 7600, 420, 10700, 8900, 0],
  "view-another-home": [11043, 5847, 16, 11021, 5877, 3],
  "view-whole-map": [950, -800, 1600, 2500, 2100, 0],
  "view-summit-park": [-6700, -200, 350, -7900, -1700, 0],
  "view-parleys-fire": [-10500, -100, 450, -10500, -2700, 0], // where the 2021 fire burned
  "view-lambs-canyon": [-10000, -2400, 450, -11000, -4600, 0],
  "view-reservoir": [-12000, 900, 300, -13200, 2300, 0],
  "view-all": [-1500, -13000, 11000, -1500, 2500, 0],
};
/** Light a fire at a place on the map, in the same metres. */
const light = (page, e, n) => page.evaluate(async ([e, n]) => {
  const { app, session } = window.canyon, [x, z] = app.world(e, n);
  await app.reach(x, z, true);
  while (!session.ready) await new Promise((ok) => setTimeout(ok, 50));
  session.ignite(...app.cell(x, z));
}, [e, n]);
/** Burn for a while, then hold that moment. */
const burn = async (page, minutes) => {
  await page.evaluate((m) => { const s = window.canyon.session; s.playing = false; window.until = m * 60; s.send({ type: "until", t: window.until }); }, minutes);
  await page.waitForFunction(() => window.canyon.session.ahead >= window.until);
  await page.evaluate(() => window.canyon.session.seek(window.until));
  await page.waitForTimeout(2500);
};

const open = async (page, quality) => {
  await page.goto(`${url}?quality=${quality}`);
  await page.waitForSelector("body[data-sharp]", { state: "attached" });
  await page.waitForTimeout(1500);
};
/** Ask for a wildfire, as its button does. */
const wildfire = async (page) => {
  await page.click("#simulate");
  await page.click("#simulate-wildfire");
  await page.waitForFunction(() => window.canyon.session?.ready);
};
/** Open one of its steps, bringing them all in if they aren't yet. */
const go = (page, id) => page.evaluate((id) => { if (document.getElementById(`open-${id}`).hidden) document.getElementById("every").click(); document.getElementById(`open-${id}`).click(); }, id);
const home = (page) => page.evaluate(() => { const v = window.canyon.view; v.flyHome(); v.flight.t = 0.999; });

// Full quality, one picture at a time: software 3D is far too slow to run it live.
const fine = await browser.newPage({ viewport: { width: 1280, height: 800 } });
watch(fine, "full quality");
await step("full quality", async () => { await open(fine, "high"); await wildfire(fine); });
await fine.evaluate(() => {
  window.canyon.view.hold(true);
  document.getElementById("ui").style.display = "none";
}).catch(() => {});
const keep = async (name) => {
  const png = await fine.evaluate(() => { const { view } = window.canyon; view.still(); return view.canvas.toDataURL("image/png"); });
  writeFileSync(`pictures/${name}.png`, Buffer.from(png.split(",")[1], "base64"));
};
for (const [name, where] of Object.entries(VIEWS)) await step(name, async () => {
  await look(fine, ...where);
  await fine.evaluate(() => window.canyon.view.arrive());
  await look(fine, ...where); // the ground under the camera may be finer now
  await fine.evaluate(() => window.canyon.view.arrive());
  await fine.evaluate(() => { for (let k = 0; k < 3; k++) window.canyon.view.still(); });
  await keep(name);
});
await step("fire at full quality", async () => {
  await light(fine, 2105, 595);
  await burn(fine, 60);
  for (const [name, ...where] of [["fire-fine", 300, 200, 700, 2300, 1300, 0], ["fire-fine-close", 0, 0, 0, 0, 0, 0]]) {
    if (where[0]) await look(fine, ...where);
    else {
      const at = await fine.evaluate(() => { const f = window.canyon.view.flames, b = f.reduce((a, q) => (q.tall > a.tall ? q : a), f[0]), S = window.canyon.app.first.meta.size_m; return [b.x + S / 2, S / 2 - b.z]; });
      await look(fine, at[0] - 250, at[1] - 300, 110, at[0], at[1], 10);
    }
    await fine.evaluate(async () => { const { view } = window.canyon; await view.arrive(); view.fillSky(); for (let k = 0; k < 4; k++) view.still(); });
    await keep(name);
  }
});
await fine.close();

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
watch(page, "desktop");
await step("canyon", async () => {
  await open(page, "low");
  await snap(page, "canyon");
  await wildfire(page);
  await snap(page, "where");
});
await step("fire", async () => {
  await light(page, 2105, 595);
  await burn(page, 60);
  await home(page);
  await page.waitForTimeout(1500);
  await snap(page, "fire");
});
await step("fire close", async () => {
  const at = await page.evaluate(() => { const f = window.canyon.view.flames, b = f.reduce((a, q) => (q.tall > a.tall ? q : a), f[0]); const S = window.canyon.app.first.meta.size_m; return [b.x + S / 2, S / 2 - b.z]; });
  await look(page, at[0] - 330, at[1] - 420, 150, at[0], at[1], 10);
  await page.waitForTimeout(2500);
  await snap(page, "fire-close");
});
await step("firefighters", async () => {
  await go(page, "crews");
  await page.click("#crews-typical");
  await burn(page, 90);
  await page.waitForFunction(() => /Edge held by crews/.test(document.querySelector(".side").textContent));
  log.push(`firefighters: ${await page.evaluate(() => { const s = window.canyon.session.stats; return `${Math.round(s.line)} m of line, ${Math.round(100 * s.contained)}% held`; })}`);
  await snap(page, "firefighters");
  await page.click("#crews-none");
});
/** Go through the firefighters' card and the drone, as someone would. */
const watchAll = async (page, name) => {
  await go(page, "crews");
  await page.click("#crews-big");
  await page.click("#watch-crews");
  await page.waitForFunction(() => window.canyon.session.spec.settings.aircraft === 8 && !window.canyon.session.catchingUp);
  await burn(page, 100);
  await page.waitForSelector(".kind");
  await page.waitForTimeout(3000);
  await snap(page, `${name}-crews`);
  for (const craft of ["engine", "crew", "dozer", "helicopter"]) {
    await page.click(`.kind[data-craft=${craft}]`);
    await page.waitForFunction(() => document.querySelector(".watch .doing")?.textContent);
    if (craft === "helicopter") { // the moment of its last drop
      const at = await page.evaluate(() => { const { watch } = window.canyon, u = watch.unit, d = u.drops.filter((q) => q.t < 6000).at(-1); window.canyon.session.seek(d.t + 1.2); return d.t; });
      log.push(`${name}: helicopter dropped at ${(at / 60).toFixed(1)} min`);
    }
    await page.evaluate(() => window.canyon.view.arrive());
    await page.waitForTimeout(6000);
    await snap(page, `${name}-${craft}`);
    log.push(`${name} ${craft}: ${(await page.innerText(".watch")).replaceAll("\n", " ").slice(0, 160)}`);
    await page.click(".watch .x[aria-label='Stop watching']");
    await page.click("#watch-crews");
  }
  await page.click(".watch .x[aria-label='Stop watching']"); // on a phone the panel with the buttons comes back
  await page.click("#watch-drone");
  await page.waitForSelector(".hot");
  await page.waitForTimeout(6000);
  await snap(page, `${name}-heat`);
  await page.click(".watch .row button:nth-child(2)");
  await page.waitForTimeout(4000);
  if (await page.evaluate(() => window.canyon.view.lens !== null)) throw new Error("the heat picture stayed on");
  await page.click(".watch .x");
  if (!(await page.isHidden(".watch"))) throw new Error("the card didn't close");
};
await step("firefighters and drone to watch", async () => {
  await watchAll(page, "watch");
  await page.click("#crews-none");
});
await step("weather and wind", async () => {
  await home(page);
  await go(page, "weather");
  await snap(page, "weather");
  await go(page, "closer");
  await page.click("#wind");
  await page.waitForTimeout(4000);
  await snap(page, "wind");
  await page.click("#wind");
});
await step("live weather", async () => {
  await go(page, "weather");
  await page.evaluate(() => { document.getElementById("real-weather").open = true; });
  await page.click("#live");
  await page.waitForFunction(() => window.canyon.app.conditions.label === "Right now");
  log.push(`fine wind: ${await page.textContent("label:has(#fine-wind) small")}`);
  await page.waitForTimeout(2500);
  await snap(page, "live");
  await page.selectOption("#preset", "redflag");
});
await step("settings", async () => {
  await go(page, "fine");
  await page.evaluate(() => { const d = document.getElementById("numbers"); d.open = d.querySelector("details").open = true; });
  await page.evaluate(() => { const i = document.querySelector("#set-spreadRate"); i.value = "1.2"; i.dispatchEvent(new Event("change")); });
  await page.waitForTimeout(1500);
  await snap(page, "settings");
  await page.click("#reset-settings");
});
await step("compare", async () => {
  await go(page, "protect");
  await page.evaluate(() => { document.querySelector("#runs").closest("details").open = true; });
  await page.selectOption("#runs", "3");
  await page.selectOption("#hours", "1");
  await page.evaluate(() => { window.canyon.session.playing = false; });
  await page.click("#compare");
  await page.waitForFunction(() => document.querySelector(".answer strong") && document.querySelector("#compare").textContent === "Try them again", null, { timeout: 400_000 });
  await page.waitForTimeout(800);
  await snap(page, "compare");
});
await step("tags", async () => {
  await go(page, "closer");
  await page.click("#fuel");
  await page.waitForTimeout(2500);
  await snap(page, "fuel");
  await page.click("#fuel");
  await go(page, "fine");
  await page.evaluate(() => { document.getElementById("numbers").open = false; document.getElementById("tags").open = true; });
  await page.click("#tag-propane");
  await page.mouse.click(820, 430);
  await page.waitForSelector(".tags li");
  await snap(page, "tags");
});
await page.close();

// The replay of a real fire, from its button to its last hour and back.
const past = await browser.newPage({ viewport: { width: 1280, height: 800 } });
watch(past, "replay");
await step("replay", async () => {
  await open(past, "low");
  await wildfire(past);
  await past.click("#replay-parleys-canyon-2021");
  await past.waitForFunction(() => window.canyon.app.past && window.canyon.session.ready && window.canyon.session.spec.starts.length === 2);
  await burn(past, 300);
  await past.waitForFunction(() => /Of the real burn, also burned here/.test(document.querySelector(".past").textContent));
  log.push(`replay after 5 h: ${await past.evaluate(() => document.querySelector(".past dl").innerText.replaceAll("\n", " "))}`);
  if (await past.evaluate(() => !document.querySelector("#crews-record").checked)) throw new Error("the crews on record didn't come");
  await snap(past, "replay");
  if (!(await past.isChecked("#real-edge"))) throw new Error("the real edge shows, but its switch is off");
  await past.uncheck("#real-edge");
  if (await past.evaluate(() => window.canyon.view.edgeShown)) throw new Error("the real edge didn't go away");
  await past.click("#replay-leave");
  await past.waitForFunction(() => !window.canyon.app.past && window.canyon.session.ready && !window.canyon.session.spec.starts.length);
});
await past.close();

// A fire that outgrows the square it's simulated in: the square gets bigger, and what has burned stays where it was.
const far = await browser.newPage({ viewport: { width: 1280, height: 800 } });
watch(far, "outgrown");
await step("outgrown", async () => {
  await open(far, "low");
  await wildfire(far);
  await far.evaluate(() => {
    const { app } = window.canyon, weather = { windSpeed: 13, windGust: 20, windFromDeg: 250, tempC: 33, rh: 8, solar: 500, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 70 };
    app.setConditions({ label: "A gale", start: Date.parse("2026-08-20T10:00-06:00"), weather, before: [] });
  });
  await light(far, 3500, 3000);
  await burn(far, 60);
  const look = () => far.evaluate(() => { const { app, session } = window.canyon, f = session.frame, w = app.first.window; return { from: [w.x, w.y, w.wide ?? 12000, w.tall ?? 12000], start: session.spec.starts.map((s) => app.cellWorld(s.col, s.row)), east: w.x + 10 * (f.box.c + f.box.w), acres: session.stats.burnedHa * 2.471, over: session.stats.leftMap }; });
  const before = await look();
  await burn(far, 480);
  const after = await look();
  log.push(`outgrown: ${JSON.stringify(before)}, then ${JSON.stringify(after)}`);
  if (after.from[2] <= before.from[2]) throw new Error("the square didn't grow");
  if (after.east <= before.from[0] + before.from[2]) throw new Error("the fire didn't pass the old edge");
  if (String(after.start) !== String(before.start)) throw new Error("the fire's start moved");
  await far.evaluate((e) => { const { app, view } = window.canyon; view.lookAt(...app.world(e - 1500, 4000), 5000); view.flight.t = 0.999; }, before.from[0] + before.from[2]);
  await far.waitForTimeout(4000);
  await snap(far, "outgrown");
});
await far.close();

const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
watch(phone, "phone");
await step("phone", async () => {
  await open(phone, "low");
  await snap(phone, "phone-canyon");
  await wildfire(phone);
  await phone.touchscreen.tap(200, 330); // a real tap on the canyon
  await phone.waitForFunction(() => window.canyon.session.spec.starts.length === 1);
  await burn(phone, 60);
  await snap(phone, "phone");
});
await step("firefighters and drone on a phone", () => watchAll(phone, "watch-phone"));
await phone.close();

/** A storm on both screens, from its two sliders to a flooded road, and what a picture costs with and without it. */
const storm = async (name, options, quality) => {
  const page = await browser.newPage(options);
  watch(page, `storm ${name}`);
  await step(`storm, ${name}`, async () => {
    await open(page, quality);
    const cost = () => page.evaluate(async () => {
      const { view } = window.canyon, gl = view.renderer.getContext(), T = [];
      view.hold(true);
      await view.arrive();
      for (let k = 0; k < 7; k++) { const t = performance.now(); view.onFrame(0.016); view.still(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); T.push(performance.now() - t); }
      view.hold(false);
      const { render, memory } = view.renderer.info;
      return `${T.sort((a, b) => a - b)[3].toFixed(0)} ms, ${render.calls} calls, ${render.triangles} triangles, ${memory.geometries} geometries, ${memory.textures} textures, heap ${Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6)} MB`;
    });
    log.push(`${name} before: ${await cost()}`);
    await page.click("#simulate");
    await page.waitForTimeout(600);
    await snap(page, `storm-${name}-pick`);
    await page.click("#simulate-rain");
    await page.waitForFunction(() => window.canyon.page.running()?.scene && !document.getElementById("rain").disabled);
    await page.waitForTimeout(800);
    await snap(page, `storm-${name}-question`);
    await page.click("#rain");
    await page.waitForFunction(() => window.canyon.page.running().scene.result);
    const at = async (minutes) => {
      await page.evaluate((s) => { const r = window.canyon.page.running(); if (document.getElementById("play").hasAttribute("data-on")) document.getElementById("play").click(); r.scene.now = s; }, minutes * 60);
      await page.waitForTimeout(2500);
    };
    await at(30);
    log.push(`${name} in the rain: ${await cost()}`);
    await snap(page, `storm-${name}-rain`);
    const worst = await page.evaluate(() => window.canyon.page.running().scene.frames.reduce((a, f) => (f.shut.length > a.shut.length ? f : a)).t / 60);
    await at(worst);
    log.push(`${name} at its highest: ${await cost()}`);
    await snap(page, `storm-${name}-flood`);
    if (await page.evaluate(() => document.querySelector(".side").classList.contains("folded"))) await page.click(".grip");
    await page.waitForTimeout(500);
    await snap(page, `storm-${name}-now`);
    await page.click("#see");
    await page.waitForTimeout(500);
    await page.evaluate(async () => { const { view } = window.canyon; if (view.flight) view.flight.t = 0.999; await new Promise((ok) => setTimeout(ok, 3000)); await view.arrive(); });
    await page.waitForTimeout(3000);
    log.push(`${name} by a flooded road: ${await cost()}`);
    await snap(page, `storm-${name}-road`);
    await page.click("#leave");
    await page.waitForTimeout(1500);
    log.push(`${name} after: ${await cost()}`);
    await snap(page, `storm-${name}-after`);
  });
  await page.close();
};
await storm("computer", { viewport: { width: 1280, height: 800 } }, "low");
await storm("phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, "low");
await browser.close();
log.push(bad ? `${bad} problems` : "No problems");
console.log(log.lines.join("\n"));
process.exit(bad ? 1 : 0);
