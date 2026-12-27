import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";
import { fit } from "./src/app/drawing.ts";
import { DOTS, lens } from "./src/scene/opening.ts";

// BASE_PATH is set by the pages workflow (the site lives under /canyon-sim/ on GitHub Pages).
// SITE=1 builds the live site instead: the whole map. DEMO=1 builds the small demo, from what
// scripts/demo_map.py left in .demo/. Their addresses are relative, so the finished folders work wherever they're put.
// WEBGPU=1 builds the WebGPU version into the live site's folder, under webgpu/. It reads the map and models beside it.
const small = process.env.DEMO === "1", demo = small || process.env.SITE === "1", gpu = process.env.WEBGPU === "1";

/** The WebGPU version is the same app from the same page. Only what it gets for three.js differs (src/gpu/three.ts). */
const webgpu = (): Plugin => ({
  name: "webgpu",
  enforce: "pre",
  resolveId(id, from) {
    if (id === "three" || id === "three-itself" || (id.startsWith("../../") && from?.endsWith("/DFGLUTData.js"))) return this.resolve(id === "three" ? "/src/gpu/three.ts" : "three", undefined, { skipSelf: true });
  },
  transformIndexHtml: { order: "pre", handler: (page) => page.replace("/src/main.ts", "/src/gpu/main.ts").replace("%BASE_URL%data", "../data") },
});

/** Zips the Blender models in the finished site, under the same names: GitHub Pages sends them as they are. src/scene/models.ts unzips them. */
const zipped = (): Plugin => {
  let dir = "";
  return {
    name: "zipped",
    apply: "build",
    configResolved(c) { dir = resolve(c.root, c.build.outDir, "models"); },
    closeBundle() {
      for (const f of readdirSync(dir, { recursive: true, encoding: "utf8" })) if (f.endsWith(".glb")) writeFileSync(`${dir}/${f}`, gzipSync(readFileSync(`${dir}/${f}`), { level: 9 }));
    },
  };
};

/** The drawing that's up while the site loads goes into the page itself, so nothing has to be fetched for it. */
const opening = (): Plugin => ({
  name: "opening",
  transformIndexHtml: { order: "post", handler: (page) => page.replace("<!--drawing-->", () => readFileSync(new URL("src/app/opening.svg", import.meta.url), "utf8").trim())
    .replace("<!--fit-->", () => `<script>(${fit})(${lens}, ${DOTS})</script>`) },
});

export default defineConfig(({ command }) => ({
  base: demo || (gpu && command === "build") ? "./" : (process.env.BASE_PATH ?? "/"),
  publicDir: small ? ".demo" : gpu && command === "build" ? false : "public",
  define: { __PACKED__: JSON.stringify(small), ...(gpu && { "import.meta.env.BASE_URL": '"../"' }) },
  plugins: [opening(), ...(gpu ? [webgpu()] : small ? [] : [zipped()])],
  optimizeDeps: { exclude: gpu ? ["three"] : [] },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500, outDir: gpu ? "dist-site/webgpu" : small ? "dist-demo" : demo ? "dist-site" : "dist" },
}));
