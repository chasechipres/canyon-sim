// Temporary: the site as built for GitHub Pages, a day-long fire watched at 1 hour a second, then one picture of it.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { execSync } from "node:child_process";
import * as playwright from "playwright-core";
const phone = process.env.KIND === "phone", TYPES = { avif: "image/avif", html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", webp: "image/webp" };
createServer((q, r) => {
  const f = "dist-site" + new URL(q.url, "http://x").pathname.replace(/^\/canyon-sim/, "").replace(/\/$/, "/index.html");
  if (!existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end();
  r.writeHead(200, { "Content-Type": TYPES[f.split(".").pop()] ?? "application/octet-stream" }).end(readFileSync(f));
}).listen(4175, "127.0.0.1");
const b = await playwright[phone ? "webkit" : "chromium"].launch(phone ? {} : { channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const p = await b.newPage(phone ? { viewport: { width: 393, height: 700 }, deviceScaleFactor: 1, hasTouch: true } : { viewport: { width: 1280, height: 720 } });
p.setDefaultTimeout(300_000);
let bad = 0;
p.on("pageerror", (e) => { bad++; console.error(`crash: ${e.message}`); });
p.on("console", (m) => m.type() === "error" && (bad++, console.log(`error: ${m.text().slice(0, 300)}`)));
await p.goto("http://127.0.0.1:4175/canyon-sim/");
await p.waitForSelector("body[data-sharp]", { state: "attached" });
await p.evaluate(async () => {
  window.canyon.view.hold(true);
  await window.canyon.page.open("wildfire");
  document.getElementById("spot").click();
});
await p.waitForFunction(() => window.canyon.session.spec.starts.length === 1 && window.canyon.session.frame && !window.canyon.session.catchingUp, null, { polling: 250 });
await p.evaluate(() => window.canyon.view.onFrame(0.02)); // the bar comes with the next picture, and drawing is held
await p.selectOption("#speed", "3600"); // the control a person uses
console.log("speed from its menu:", await p.evaluate(() => window.canyon.session.speed));
const held = () => execSync("ps -eo rss,args").toString().split("\n").filter((l) => /WebKitWebProcess|WPEWebProcess|WebProcess|type=renderer/.test(l)).reduce((a, l) => a + parseInt(l) / 1e3, 0);
let most = 0;
const cdp = phone ? null : await p.context().newCDPSession(p);
await cdp?.send("Profiler.enable");
await cdp?.send("Profiler.setSamplingInterval", { interval: 5000 });
await cdp?.send("Profiler.start");
const watch = setInterval(() => (most = Math.max(most, held())), 500);
console.log(await p.evaluate(async (phone) => {
  if (!phone) window.canyon.view.setTime = () => {}; // painting the sky without a graphics card takes seconds
  const { session: s, view } = window.canyon, lines = [], start = performance.now(), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  s.playing = true;
  let last = start, mark = start, still = 0, longest = 0, all = 0, was = s.now, times = [], day = 0;
  while (performance.now() - start < 70e3) {
    const t = performance.now(), dt = Math.min(0.06, (t - last) / 1000);
    last = t;
    view.onFrame(dt);
    times.push(performance.now() - t);
    if (s.now > was) { longest = Math.max(longest, still); still = 0; } else still += dt;
    was = s.now;
    if (!day && s.now >= 86340) day = (t - start) / 1000;
    if (t - mark > 5000) {
      all = day ? all : Math.max(all, longest);
      lines.push(`${Math.round((t - start) / 1000)} s: at ${(s.now / 3600).toFixed(2)} h, worked out to ${(s.ahead / 3600).toFixed(2)} h, ${(s.stats.burnedHa * 2.471).toFixed(0)} acres; chores ${(times.reduce((a, c) => a + c, 0) / times.length).toFixed(2)} ms, worst ${Math.max(...times).toFixed(0)}; stood still ${longest.toFixed(2)} s; ${s.frame.count ?? s.frame.lit.length} cells kept`);
      mark = t; times = []; longest = 0;
    }
    if (day && (t - start) / 1000 > day + 2) break;
    await wait(8);
  }
  s.playing = false;
  return lines.join("\n") + `\na day played in ${day ? day.toFixed(1) + " s" : "more than 70 s"}, longest stop ${all.toFixed(2)} s`;
}, phone));
clearInterval(watch);
if (cdp) {
  const { profile } = await cdp.send("Profiler.stop"), self = new Map(), up = new Map(), of = new Map(profile.nodes.map((n) => [n.id, n]));
  for (const n of profile.nodes) for (const c of n.children ?? []) up.set(c, n.id);
  profile.samples.forEach((id, k) => {
    const names = [];
    for (let at = id; at && names.length < 9; at = up.get(at)) { const f = of.get(at).callFrame; names.push(`${f.functionName || "?"}:${f.lineNumber}:${f.columnNumber}`); }
    const key = names.join(" < ");
    self.set(key, (self.get(key) ?? 0) + profile.timeDeltas[k] / 1000);
  });
  for (const [k, ms] of [...self].sort((a, c) => c[1] - a[1]).slice(0, 14)) console.log(`WHERE ${ms.toFixed(0)} ms ${k}`);
}
console.log(`page process held at most ${most.toFixed(0)} MB`);
await p.evaluate(() => window.canyon.view.hold(false));
await p.waitForTimeout(phone ? 30_000 : 60_000);
console.log(`PIC after ${(await p.screenshot({ type: "jpeg", quality: 45, timeout: 300_000 })).toString("base64")}`);
console.log(bad ? `${bad} errors` : "no errors");
await b.close();
process.exit(bad ? 1 : 0);
