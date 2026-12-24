// Opens the smoke test page (`SMOKE_TEST=1 npm run demo`) in browsers with a real graphics card, on a Mac: Safari, which
// is what iPhones use, and Chrome. Reads the page's own panel for both kinds of smoke and takes a small picture of each.
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";

const ROOT = new URL("../dist-demo", import.meta.url).pathname, TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", webp: "image/webp" };
const POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:";
const server = createServer((q, r) => {
  const f = ROOT + new URL(q.url, "http://x").pathname.replace(/\/$/, "/index.html");
  if (!existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  r.writeHead(200, { "Content-Type": TYPES[f.split(".").pop()] ?? "application/octet-stream", "Content-Security-Policy": POLICY }).end(readFileSync(f));
}).listen(4176, "127.0.0.1");
const url = "http://127.0.0.1:4176/", wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
const note = (level, text, title = "") => console.log(`::${level}${title && ` title=${title}`}::${String(text).replaceAll("\n", " | ").slice(0, 3800)}`);
const READ = `const p = document.querySelector(".smoke-test"), c = document.querySelector("#view canvas"); return JSON.stringify({ says: p ? p.innerText : document.body.innerText.slice(0, 300), tally: (document.querySelector(".tally") || {}).textContent, gpu: !!navigator.gpu, size: c && [c.width, c.height], inner: [innerWidth, innerHeight, devicePixelRatio] })`;
/** What the browser says of the graphics card. */
const CARD = `return navigator.gpu ? navigator.gpu.requestAdapter().then((a) => a ? JSON.stringify([a.info?.vendor, a.info?.architecture, a.info?.description, a.info?.isFallbackAdapter]) : "no card") : "no WebGPU"`;
/** A picture of the page as seen, small enough for a few notes. */
const picture = (name, level, png) => {
  writeFileSync("shot.png", png);
  let data;
  for (const [side, q] of [[720, 60], [640, 50], [560, 45], [480, 40], [400, 35]]) {
    execFileSync("sips", ["-Z", side, "-s", "format", "jpeg", "-s", "formatOptions", q, "shot.png", "--out", "shot.jpg"], { stdio: "ignore" });
    if ((data = readFileSync("shot.jpg").toString("base64")).length < 28800) break;
  }
  data.match(/.{1,3600}/g).forEach((part, k) => note(level, part, `${name} ${k}`));
};
let bad = 0;

async function look(name, run, shot, click) {
  try {
    for (let k = 0; k < 90 && !/pictures a second/.test(await run(READ)); k++) await wait(1);
    const said = [];
    for (let k = 0; k < 20 && !/New smoke is on/.test(await run(READ)); k++) await wait(1);
    await wait(12);
    said.push(await run(READ));
    picture(`${name} new`, "notice", await shot());
    await click();
    await wait(9);
    said.push(await run(READ));
    picture(`${name} today`, "warning", await shot());
    await click();
    await wait(9);
    said.push(await run(READ), await run(CARD));
    note("notice", said.join("\n"), `${name} said`);
    if (!/New smoke is on/.test(said[2])) bad++;
  } catch (e) {
    bad++;
    note("error", `${name}: ${e.message}`);
  }
}

if (process.argv[2] !== "chrome") {
  const driver = spawn("safaridriver", ["-p", "4444"], { stdio: "ignore" });
  await wait(2);
  const ask = async (method, path, body) => {
    const r = await (await fetch(`http://127.0.0.1:4444${path}`, { method, body: body && JSON.stringify(body) })).json();
    if (r.value?.error) throw new Error(`${r.value.error}: ${r.value.message}`);
    return r.value;
  };
  try {
    const s = `/session/${(await ask("POST", "/session", { capabilities: { alwaysMatch: { browserName: "safari" } } })).sessionId}`;
    await ask("POST", `${s}/window/rect`, { width: 520, height: 900 });
    await ask("POST", `${s}/timeouts`, { script: 60000, pageLoad: 60000 });
    await ask("POST", `${s}/url`, { url });
    await look("safari", (script) => ask("POST", `${s}/execute/sync`, { script, args: [] }), async () => Buffer.from(await ask("GET", `${s}/screenshot`), "base64"),
      () => ask("POST", `${s}/execute/sync`, { script: `document.querySelector(".smoke-test button").click()`, args: [] }));
    await ask("DELETE", s);
  } catch (e) {
    bad++;
    note("error", `safari: ${e.message}`);
  }
  driver.kill();
}
if (process.argv[2] !== "safari") {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", args: ["--ignore-gpu-blocklist"] });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })).newPage();
  page.on("console", (m) => /error|warning/.test(m.type()) && note("warning", m.text(), "chrome says"));
  page.on("pageerror", (e) => note("warning", e.message, "chrome crash"));
  await page.goto(url);
  await look("chrome", (s) => page.evaluate((s) => new Function(s)(), s), () => page.screenshot(), () => page.evaluate(() => document.querySelector(".smoke-test button").click()));
  await browser.close();
}
server.close();
process.exit(bad ? 1 : 0);
