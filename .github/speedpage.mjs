// Temporary: the phone's page run right through, quickly, to see that it works.
import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "chrome", args: ["--disable-gpu-watchdog", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 0.6, isMobile: true, hasTouch: true })).newPage();
p.on("pageerror", (e) => console.error(`crash: ${e.message}`));
p.on("console", (m) => /rror|alid/.test(m.text()) && console.log(`said: ${m.text().slice(0, 500)}`));
// Inside another page it waits for a tap.
await p.setContent('<iframe style="width:380px;height:800px" src="http://127.0.0.1:4173/?speed=quick&quality=low&look=plain"></iframe>');
const inside = p.frameLocator("iframe");
await inside.getByText("Tap to begin").waitFor({ timeout: 240_000 });
await inside.getByRole("button", { name: "Start" }).tap();
await inside.getByText(/Part \d of 7/).waitFor({ timeout: 120_000 });
console.log("tapped, and it began");
await p.goto("about:blank");
await p.goto("http://127.0.0.1:4173/?speed=quick&quality=low&look=plain");
const say = setInterval(() => p.textContent("#speed p").then((t) => console.log(`page: ${t}`), () => {}), 20_000);
await p.waitForSelector("body[data-speed=done]", { state: "attached", timeout: 1_500_000 });
clearInterval(say);
console.log(await p.evaluate(() => document.querySelector("#speed").innerText));
console.log(JSON.stringify(await p.evaluate(() => window.speed)));
console.log(`PIC done ${(await p.screenshot({ type: "jpeg", quality: 70, timeout: 120_000 })).toString("base64")}`);
await b.close();
