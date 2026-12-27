// Finds out which shaders the built WebGPU version needs, by opening it, and puts them beside it ready made (src/gpu/ahead.ts), so that
// nobody's page has to turn them into WebGPU's language and find out about them one after the other. Run it after `npm run site` and
// before `npm run webgpu:check`, as .github/workflows/pages.yml does. Without it the page works too, and takes longer to load.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { gzipSync } from "node:zlib";
import { SIZES, aheadFile, drawn, launch, open, serve } from "./webgpu_page.mjs";

const server = serve(), browser = await launch();
for (const size of SIZES) {
  const file = aheadFile(size[0]);
  rmSync(file, { force: true }); // or it would only find what's in there
  const page = await open(browser, size), kept = await drawn(page), text = JSON.stringify(kept);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log(`${size[0]}: ${kept.codes.length} shaders for ${kept.codes.reduce((n, c) => n + c.asked.length, 0)} uses, ${Math.round(gzipSync(text).length / 1024)} KB to send`);
  await page.context().close();
}
await browser.close();
server.close();
process.exit(0);
