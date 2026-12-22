import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
mkdirSync("check-out", { recursive: true });
const lines = [], say = (s) => { lines.push(s); console.log(s); writeFileSync("check-out/log.txt", lines.join("\n")); };
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
await Promise.all([["low", 390, 700], ["high", 640, 400]].map(async ([q, width, height]) => {
  const p = await b.newPage({ viewport: { width, height } });
  p.on("console", (m) => m.type() !== "debug" && say(`[${q} ${m.type()}] ${m.text().slice(0, 600)}`));
  p.on("pageerror", (e) => say(`[${q} crash] ${e.message}`));
  await p.goto(`http://127.0.0.1:4173/models.html?quality=${q}`);
  const wait = (t) => p.waitForFunction((t) => document.getElementById("say").textContent.startsWith(t), t, { timeout: 300000 });
  const shot = async (n) => { await p.screenshot({ path: `check-out/${q}-${n}.png`, timeout: 200000 }); say(`${q} ${n}: ${await p.textContent("#say")}`); };
  try {
    await wait("Blender:"); await shot("woods");
    await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent === "House").click()); await p.waitForTimeout(25000); await shot("house");
    await p.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent === "Today").click()); await wait("Today:"); await shot("house-today");
  } catch (e) { say(`${q} FAILED ${e.message.slice(0, 300)} | ${await p.textContent("#say")}`); }
}));
await b.close();
