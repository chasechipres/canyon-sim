// Opens the demo (`npm run demo`) in Chrome on a Mac with a real graphics card, and takes pictures of the new smoke and the
// simple one, with the film look and without, at the same moment. Then counts pictures a second, and tries a phone's screen.
// `node scripts/smoke_film_check.mjs` looks; with a picture's name it prints that picture as notes.
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";

const note = (level, text, title = "") => console.log(`::${level}${title && ` title=${title}`}::${String(text).replaceAll("\n", " | ").slice(0, 3800)}`);
if (process.argv[2]) {
  const name = process.argv[2];
  if (!existsSync(`${name}.png`)) process.exit(0);
  let data;
  for (const [side, q] of [[960, 55], [860, 50], [760, 45], [660, 40], [560, 35], [480, 30]]) {
    execFileSync("sips", ["-Z", side, "-s", "format", "jpeg", "-s", "formatOptions", q, `${name}.png`, "--out", `${name}.jpg`], { stdio: "ignore" });
    if ((data = readFileSync(`${name}.jpg`).toString("base64")).length < 25200) break;
  }
  data.match(/.{1,3600}/g).forEach((part, k) => note("notice", part, `${name} ${k}`));
  process.exit(0);
}

const ROOT = new URL("../dist-demo", import.meta.url).pathname, TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", webp: "image/webp" };
const server = createServer((q, r) => {
  const f = ROOT + new URL(q.url, "http://x").pathname.replace(/\/$/, "/index.html");
  if (!existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  r.writeHead(200, { "Content-Type": TYPES[f.split(".").pop()] ?? "application/octet-stream" }).end(readFileSync(f));
}).listen(4176, "127.0.0.1");
const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", args: ["--ignore-gpu-blocklist"] });
const said = {}, trouble = [];

async function visit(name, options, minutes) {
  const page = await (await browser.newContext(options)).newPage();
  page.on("console", (m) => /error|warning/.test(m.type()) && !/404/.test(m.text()) && trouble.push(`${name}: ${m.text().slice(0, 250)}`));
  page.on("pageerror", (e) => trouble.push(`${name} crashed: ${e.message.slice(0, 250)}`));
  await page.goto("http://127.0.0.1:4176/");
  await page.waitForSelector("body[data-sharp]", { state: "attached", timeout: 90_000 });
  // Run on to the same moment, then hold it there: only the air keeps moving.
  await page.evaluate(async (until) => {
    const { session: s, view } = window.canyon;
    view.controls.autoRotate = false;
    s.speed = 240;
    while (s.now < until) await new Promise((ok) => setTimeout(ok, 50));
    s.playing = false;
    delete document.body.dataset.sharp; // no going softer by itself: every picture here is at full size
  }, minutes * 60);
  const look = async (id, film, fuller) => {
    said[`${name} ${id}`] = await page.evaluate(async ([film, fuller]) => {
      const { view } = window.canyon;
      if (view.filmed !== film) await view.setFilm(film ? {} : null);
      if (fuller) await view.fuller(true); else if (view.layer3d) view.simpler("not this one");
      await new Promise((ok) => setTimeout(ok, 6000));
      let n = 0;
      const from = performance.now();
      while (performance.now() - from < 4000) await new Promise((ok) => requestAnimationFrame(() => ok(n++)));
      return `${(n / 4).toFixed(0)} a second, new smoke ${view.full ? "on" : `off ${view.whySimple}`}, film ${view.filmed ? "on" : "off"}`;
    }, [film, fuller]);
    await page.screenshot({ path: `${name}-${id}.png`, timeout: 60_000 });
  };
  await look("film-new", true, true);
  await look("plain-new", false, true);
  if (name === "computer") {
    await look("film-simple", true, false);
    await look("film-again", true, true);
  }
  await page.close();
}
try {
  await visit("computer", { viewport: { width: 1280, height: 720 } }, 35);
  await visit("phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, 35);
} catch (e) {
  trouble.push(e.message.slice(0, 600));
}
await browser.close();
server.close();
note("warning", JSON.stringify(said), "said");
if (trouble.length) note("warning", [...new Set(trouble)].join("\n"), "trouble");
