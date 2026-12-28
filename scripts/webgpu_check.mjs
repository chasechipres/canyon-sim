// Opens the built WebGPU version (`npm run site`) in a real browser with software WebGPU and checks that it starts, that the canyon is
// drawn, that WebGPU has nothing to complain about, on a computer's screen and a phone's, and how much code it
// downloads before there's something to look at. The map it reads is the usual version's (scripts/budget.mjs).
// Then that a browser without WebGPU gets words and a way to the usual version. Run by .github/workflows/pages.yml.
import { existsSync, readFileSync } from "node:fs";
import { AT, SIZES, aheadFile, drawn, launch, open, serve, told } from "./webgpu_page.mjs";

const server = serve(), wrong = [], browser = await launch();
for (const size of SIZES) {
  const [name] = size, said = new Set(), file = aheadFile(name);
  let first = 0;
  told.sent = 0;
  const page = await open(browser, size, (x) => said.add(x), () => (first = told.sent));
  await page.waitForSelector("#loading.done", { state: "attached", timeout: 150_000 }).catch(() => wrong.push("the loading sign never went away"));
  const uses = ({ codes }) => codes.flatMap((c) => c.asked.map((x) => `${c.sign} ${x}`)), used = uses(await drawn(page));
  if (!existsSync(file)) wrong.push(`${name}: there are no shaders made ahead: run npm run webgpu:ahead first`);
  else {
    const ahead = new Set(uses(JSON.parse(readFileSync(file, "utf8")))), late = used.filter((x) => !ahead.has(x)).length;
    console.log(`${name}: ${used.length - late} of ${used.length} uses of shaders were made ahead`);
    if (late > used.length / 10) wrong.push(`${name}: the page asks for other shaders than the time before, so making them ahead is no help`);
  }
  const hues = await page.evaluate(async () => {
    const { view } = window.canyon;
    view.still();
    const c = Object.assign(document.createElement("canvas"), { width: 32, height: 32 }), g = c.getContext("2d");
    g.drawImage(view.canvas, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data;
    return new Set(Array.from({ length: 1024 }, (_, k) => [d[4 * k] >> 4, d[4 * k + 1] >> 4, d[4 * k + 2] >> 4].join())).size;
  });
  if (hues < 20) wrong.push(`${name}: the picture has only ${hues} colours in it`);
  if (!(await page.evaluate(() => getComputedStyle(document.querySelector(".title h1"), "::after").content.includes("WebGPU")))) wrong.push(`${name}: nothing says that this is the WebGPU version`);
  wrong.push(...[...said].map((x) => `${name}: ${x}`));
  console.log(`${name}: ${Math.round(first / 1024)} KB of its own before there's something to look at, on top of the map, ${hues} colours in the picture`);
  await page.context().close();
}
await browser.close();

const old = await launch(["--no-sandbox", "--disable-features=WebGPU", "--disable-gpu"]), page = await old.newPage();
await page.addInitScript(() => Object.defineProperty(navigator, "gpu", { value: undefined }));
await page.goto(`${AT}webgpu/`);
const link = page.locator("#loading a");
await link.waitFor({ timeout: 20_000 }).catch(() => wrong.push("without WebGPU there's no way to the usual version"));
console.log(`Without WebGPU: ${(await page.locator("#loading").innerText()).replace(/\s*\n\s*/g, " / ")}`);
if ((await link.evaluate((a) => a.href)) !== AT) wrong.push("the link to the usual version goes elsewhere");
await old.close();
server.close();
if (wrong.length) console.error(wrong.join("\n"));
process.exit(wrong.length ? 1 : 0);
