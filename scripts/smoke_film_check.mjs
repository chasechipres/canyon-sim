// Opens the demo (`npm run demo`) in Chrome on a Mac with a real graphics card and makes sheets of pictures of the smoke at
// dusk: the simple one and the new one, with the film look and without, and a few ways to light it.
// `node scripts/smoke_film_check.mjs` looks; with a sheet's name it prints that sheet as notes.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";

const note = (level, text, title = "") => console.log(`::${level}${title && ` title=${title}`}::${String(text).replaceAll("\n", " | ").slice(0, 3800)}`);
if (process.argv[2]) {
  const name = process.argv[2];
  if (!existsSync(`${name}.jpg`)) process.exit(0);
  const data = readFileSync(`${name}.jpg`).toString("base64");
  data.match(/.{1,3600}/g).forEach((part, k) => note(k < 10 ? "notice" : "warning", part, `${name} ${k}`));
  process.exit(0);
}

const ROOT = new URL("../dist-demo", import.meta.url).pathname, TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", webp: "image/webp" };
const server = createServer((q, r) => {
  const f = ROOT + new URL(q.url, "http://x").pathname.replace(/\/$/, "/index.html");
  if (!existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  r.writeHead(200, { "Content-Type": TYPES[f.split(".").pop()] ?? "application/octet-stream" }).end(readFileSync(f));
}).listen(4176, "127.0.0.1");
/** No graphics card: only the simple smoke, a picture at a time. */
const soft = process.env.SOFTWARE === "1";
const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", args: ["--ignore-gpu-blocklist", ...(soft ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-gpu-watchdog"] : [])] });
const said = {}, trouble = [];

const page = await (await browser.newContext({ viewport: soft ? { width: 480, height: 300 } : { width: 1120, height: 700 } })).newPage();
page.on("console", (m) => /error|warning/.test(m.type()) && !/404|not this one/.test(m.text()) && trouble.push(m.text().slice(0, 250)));
page.on("pageerror", (e) => trouble.push(`crashed: ${e.message.slice(0, 250)}`));
/** Run on to a moment, then hold it there: only the air keeps moving. */
const until = (minutes) => page.evaluate(async ([until, soft]) => {
  const { session: s, view } = window.canyon;
  view.controls.autoRotate = false;
  if (soft) {
    s.playing = false;
    s.send({ type: "until", t: until });
    while (s.ahead < until) await new Promise((ok) => setTimeout(ok, 200));
    s.seek(until);
    view.hold(true);
    await view.arrive();
    for (let k = 0; k < 3; k++) view.still();
    return;
  }
  s.speed = 600;
  s.playing = true;
  while (s.now < until) await new Promise((ok) => setTimeout(ok, 50));
  s.playing = false;
  delete document.body.dataset.sharp;
}, [minutes * 60, soft]);
const shot = async (film, fuller, light) => {
  await page.evaluate(async ([film, fuller, light, soft]) => {
    const { view } = window.canyon;
    if (!soft && view.light) throw new Error("this is the phone version");
    if (view.filmed !== film) await view.setFilm(film ? {} : null);
    else if (film) view.setTime(...view.hour);
    if (fuller) await view.fuller(true); else if (view.layer3d) view.simpler("not this one");
    if (light) {
      Object.assign(view.sky.onSmoke, light);
      view.sky.smokeSun(view.plume.shade.uSun.value).multiplyScalar(0.3 * view.sky.onSmoke.share);
    }
    if (soft) for (let k = 0; k < 4; k++) view.still();
    else await new Promise((ok) => setTimeout(ok, 3500));
  }, [film, fuller, light, soft]);
  return page.screenshot({ type: "jpeg", quality: 90, timeout: 200_000 });
};
const sheet = async (name, rows) => {
  const made = [];
  for (const [label, film, light] of rows) for (const fuller of soft ? [false] : [false, true]) made.push([`${label}, ${fuller ? "new" : "simple"}`, (await shot(film, fuller, light)).toString("base64")]);
  const flat = await (await browser.newContext({ viewport: { width: 1440, height: 465 * rows.length } })).newPage();
  await flat.setContent(`<body style="margin:0;display:grid;grid-template-columns:720px 720px;font:16px sans-serif">${made.map(([l, d]) => `<div style="position:relative;height:465px"><img src="data:image/jpeg;base64,${d}" width="720" height="450"><b style="position:absolute;left:8px;bottom:22px;color:#fff;background:#000a;padding:2px 6px">${l}</b></div>`).join("")}</body>`);
  await flat.waitForTimeout(500);
  for (const q of [70, 60, 50, 40, 32, 25, 18]) {
    const d = await flat.screenshot({ type: "jpeg", quality: q });
    writeFileSync(`${name}.jpg`, d);
    if (d.length < 53_000) break;
  }
};
try {
  await page.goto(`http://127.0.0.1:4176/${soft ? "?look=plain" : "?quality=high"}`);
  await page.waitForSelector("body[data-sharp]", { state: "attached", timeout: 400_000 });
  page.setDefaultTimeout(400_000);
  await page.addStyleTag({ content: ".side, .top, .timeline, .hint, .card { visibility: hidden !important; }" });
  await until(66);
  await sheet("before", [["7:26 plain", false], ["7:26 film as it was", true, { grey: 0, share: 1 }], ["7:26 film now", true]]);
  await until(98);
  await sheet("dusk", [["7:58 plain", false], ["7:58 film as it was", true, { grey: 0, share: 1 }], ["7:58 film now", true]]);
  said.done = await page.evaluate(() => [window.canyon.view.whySimple, JSON.stringify(window.canyon.view.sky.toSun)].join());
} catch (e) {
  trouble.push(e.message.slice(0, 600));
}
await browser.close();
server.close();
note("warning", JSON.stringify(said), "said");
if (trouble.length) note("warning", [...new Set(trouble)].join("\n"), "trouble");
