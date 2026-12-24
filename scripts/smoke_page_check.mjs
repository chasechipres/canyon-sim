// Opens the smoke test page (`SMOKE_TEST=1 npm run demo`) in browsers with a real graphics card, on a Mac: Safari, which
// is what iPhones use, and Chrome. Reads the page's own panel for both kinds of smoke and takes a small picture of each.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";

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
/** Both canvases in one small picture, taken in the turn they were drawn in. */
const SHOT = `const done = arguments[0], v = window.canyon.view; const all = [...document.querySelectorAll("#view canvas")].filter((c) => !c.hidden), from = all.at(-1); requestAnimationFrame(() => { v.draw(0.001); const k = Math.min(1, 460 / Math.max(from.width, from.height)), t = document.createElement("canvas"); t.width = from.width * k; t.height = from.height * k; t.getContext("2d").drawImage(from, 0, 0, t.width, t.height); let s; for (let q = 0.75; (s = t.toDataURL("image/jpeg", q)).length > 21000 && q > 0.2;) q -= 0.1; done(s); })`;
const picture = (name, data) => data.split(",")[1].match(/.{1,3600}/g).forEach((part, k) => note("notice", part, `${name} ${k}`));
let bad = 0;

async function look(name, run, later, click) {
  try {
    for (let k = 0; k < 90 && !/pictures a second/.test(await run(READ)); k++) await wait(1);
    await wait(14);
    note("notice", await run(READ), `${name} first`);
    picture(`${name} pic`, await later(SHOT));
    await click();
    await wait(9);
    note("notice", await run(READ), `${name} swapped`);
    await click();
    await wait(9);
    const last = await run(READ);
    note("notice", last, `${name} back`);
    if (!/New smoke is on/.test(last)) bad++;
  } catch (e) {
    bad++;
    note("error", `${name}: ${e.message}`);
  }
}

if (process.env.SAFARI !== "0") {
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
    await look("safari", (script) => ask("POST", `${s}/execute/sync`, { script, args: [] }), (script) => ask("POST", `${s}/execute/async`, { script, args: [] }),
      () => ask("POST", `${s}/execute/sync`, { script: `document.querySelector(".smoke-test button").click()`, args: [] }));
    await ask("DELETE", s);
  } catch (e) {
    bad++;
    note("error", `safari: ${e.message}`);
  }
  driver.kill();
}
const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ channel: "chrome", args: ["--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })).newPage();
page.on("console", (m) => /error|warning/.test(m.type()) && note("warning", m.text(), "chrome says"));
page.on("pageerror", (e) => note("warning", e.message, "chrome crash"));
await page.goto(url);
await look("chrome", (s) => page.evaluate((s) => new Function(s)(), s), (s) => page.evaluate((s) => new Promise((ok) => new Function(s)(ok)), s), () => page.evaluate(() => document.querySelector(".smoke-test button").click()));
await browser.close();
server.close();
process.exit(bad ? 1 : 0);
