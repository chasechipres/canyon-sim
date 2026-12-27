// Temporary: what each part costs the page, and how much it asks of the graphics card, for two builds on one machine.
// Usage: node .github/stills.mjs <phone|computer> name=url [name=url]
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import * as playwright from "playwright-core";
const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".avif": "image/avif" };
const serve = (dir) => new Promise((ok) => {
  const s = createServer((q, a) => {
    const file = join(dir, normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html"));
    if (!existsSync(file)) return a.writeHead(404).end();
    a.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size });
    createReadStream(file).pipe(a);
  }).listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${s.address().port}/`));
});
const [size, ...builds] = process.argv.slice(2), phone = size === "phone", quality = phone ? "low" : "high";
const browser = await playwright.chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"] });
const options = phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1600, height: 900 } };
{
  // The same places drawn for real by both, and how long each took. Slow without a graphics card, so small.
  const shots = {}, S = (e, n, up, te, tn, tup) => [e, n, up, te, tn, tup];
  const H = S(2700, 3400, 2600, 3300, 7400, 0), places = [["snow lying, night, from high up", H, "clear", 1, 361, 1], ["snow lying, day, from high up", H, "clear", 12, 361, 1], ["thin snow, day, from high up", H, "clear", 12, 361, 0.55], ["thin snow, night, from high up", H, "clear", 1, 361, 0.55], ["snow lying, day, opening", S(1450, 150, 330, 2650, 1450, 0), "clear", 13, 15, 1], ["snow lying, day, low", S(2600, 900, 250, 2700, 2300, 100), "clear", 11, 15, 1]]; const unused = [["opening, clear", S(1450, 150, 330, 2650, 1450, 0), "clear", 15, 262], ["opening, snow at night", S(1450, 150, 330, 2650, 1450, 0), "snow", 23, 15], ["close to the ground, clear", S(2690, 1370, 28, 2800, 1465, 6), "clear", 9, 262], ["homes, snow by day", S(2920, 1000, 130, 2750, 1500, 10), "snow", 13, 15], ["low sun, high up", S(450, -1400, 1600, 2000, 1500, 0), "clear", 18, 262], ["car", null, "clear", 15, 262], ["car, snow at night", null, "snow", 23, 15], ["elk", "elk", "clear", 10, 262]];
  for (const b of builds) {
    const [name, dir] = b.split(/=(.*)/), url = await serve(dir), page = await (await browser.newContext(phone ? { viewport: { width: 390, height: 700 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { viewport: { width: 760, height: 430 } })).newPage();
    page.setDefaultTimeout(600_000);
    page.on("pageerror", (e) => console.log(`${name} crashed: ${e.message}`));
    page.on("console", (m) => /warn|error/.test(m.type()) && console.log(`${name} says: ${m.text().slice(0, 300)}`));
    await page.goto(`${url}?quality=${quality}`);
    await page.waitForFunction(() => window.canyon);
    await page.evaluate(() => { const { view } = window.canyon; view.onDetail = () => {}; });
    await page.waitForSelector("body[data-sharp=yes]", { state: "attached" });
    for (const [what, at, kind, hour, day, lying] of places) try {
      const got = await page.evaluate(async ([at, kind, hour, day, lying]) => {
        const { view, first, skies, explore, page } = window.canyon, S = first.meta.size_m, px = new Uint8Array(4), gl = view.renderer.getContext();
        delete document.body.dataset.sharp;
        view.hold(true);
        view.sharp = 1; view.resize();
        document.getElementById(`weather-${kind}`).click(); skies.set(hour, day); skies.finish();
        const spot = (e, n, up) => view.camera.position.clone().set(e - S / 2, view.terrain.heightAt(e - S / 2, S / 2 - n) + up, S / 2 - n);
        const tick = view.onFrame;
        if (explore.drive?.on) explore.drive.end(true);
        if (Array.isArray(at)) for (let k = 0; k < 2; k++) { view.flyTo(spot(...at.slice(0, 3)), spot(...at.slice(3)), true); await view.arrive().catch(() => {}); }
        else if (at === "elk") {
          const w = await explore.animals(), herd = await w.find("elk");
          await view.terrain.under(...herd.home);
          const { from, to } = w.stand(herd), p = view.camera.position;
          for (let k = 0; k < 2; k++) { view.flyTo(p.clone().set(...from), p.clone().set(...to), true); await view.arrive().catch(() => {}); }
        } else {
          view.flyTo(spot(4215, 1735, 5), spot(4270, 1700, 3), true); await view.arrive().catch(() => {});
          await explore.getIn();
          for (let k = 0; k < 90; k++) explore.drive.tick(1 / 60);
          await view.arrive().catch(() => {});
        }
        if (view.flight) view.flight = null;
        const one = (dt) => { view.draw(dt); view.renderer.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
        view.onFrame = (dt) => { tick(dt); skies.finish(); if (lying) view.setAir({ ...view.airs, cover: lying, laden: 0.3, cloud: 0.7 }); };
        for (let k = 0; k < 6; k++) one(0.2);
        const ms = [];
        for (let k = 0; k < 7; k++) { const t = performance.now(); one(0.016); ms.push(performance.now() - t); }
        ms.sort((a, b) => a - b);
        view.time.value = 5; if (view.film) view.film.time = 5;
        view.draw(0.016);
        const png = view.canvas.toDataURL("image/png"), webp = view.canvas.toDataURL("image/webp", 0.82);
        view.onFrame = tick;
        return { ms: Math.round(ms[3]), png, webp };
      }, [at, kind, hour, day, lying]);
      (shots[what] ??= {})[name] = got;
      console.log(`${name} ${size} picture, ${what}: ${got.ms} ms`);
    } catch (e) { console.log(`${name} ${size} ${what}: ${e.message}`); }
    await page.close();
  }
  const page = await browser.newPage();
  for (const [what, o] of Object.entries(shots)) if (o.old && o.new) {
    const off = await page.evaluate(async ([a, b]) => {
      const px = async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = Object.assign(document.createElement("canvas"), { width: i.width, height: i.height }), g = c.getContext("2d"); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; };
      const p = await px(a), q = await px(b);
      let sum = 0, big = 0;
      for (let k = 0; k < p.length; k += 4) { const d = (Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2])) / 3; sum += d; if (d > 24) big++; }
      return { mean: Math.round((sum / (p.length / 4)) * 100) / 100, wide: Math.round((big / (p.length / 4)) * 10000) / 100 };
    }, [o.old.png, o.new.png]);
    console.log(`${size} same picture? ${what}: ${off.mean} of 255 apart on average, ${off.wide}% of dots clearly different; ${o.old.ms} ms, now ${o.new.ms}`);
    for (const n of ["old", "new"]) console.log(`IMAGE ${size}|${what}|${n}|${o[n].webp}`);
  }
  await browser.close();
  process.exit(0);
}
