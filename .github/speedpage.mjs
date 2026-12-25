// Temporary: the phone's page run right through, quickly, to see that it works.
import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "chrome", args: ["--disable-gpu-watchdog", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader", "--enable-features=Vulkan,WebGPU"] });
const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 0.5, isMobile: true, hasTouch: true })).newPage();
p.on("pageerror", (e) => console.error(`crash: ${e.message}`));
p.on("console", (m) => /smoke|rror|alid/.test(m.text()) && console.log(`said: ${m.text().slice(0, 500)}`));
await p.addInitScript(() => {
  if (window.GPUAdapterInfo) Object.defineProperty(GPUAdapterInfo.prototype, "isFallbackAdapter", { get: () => false });
  // This Chrome can't show WebGPU without a graphics card: draw into a texture nobody sees.
  const was = GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure = function (c) { this.with = c; };
  GPUCanvasContext.prototype.getCurrentTexture = function () {
    const { width, height } = this.canvas;
    if (this.tex?.width !== width || this.tex?.height !== height) this.tex = this.with.device.createTexture({ size: [width, height], format: this.with.format, usage: 17 });
    return this.tex;
  };
});
await p.goto("http://127.0.0.1:4173/?speed=quick&quality=low&look=plain");
const say = setInterval(() => p.textContent("#speed p").then((t) => console.log(`page: ${t}`), () => {}), 20_000);
await p.waitForSelector("body[data-speed=done]", { state: "attached", timeout: 1_500_000 });
clearInterval(say);
console.log(await p.evaluate(() => document.querySelector("#speed").innerText));
console.log(JSON.stringify(await p.evaluate(() => window.speed)).slice(0, 3000));
await b.close();
