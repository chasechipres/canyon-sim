import { defineConfig } from "vite";

// BASE_PATH is set by the pages workflow (the site lives under /canyon-sim/ on GitHub Pages).
// DEMO=1 builds the demo instead, from what scripts/demo_map.py left in .demo/. Its addresses are relative, so the
// finished folder works wherever it's put.
const demo = process.env.DEMO === "1";
export default defineConfig({
  base: demo ? "./" : (process.env.BASE_PATH ?? "/"),
  publicDir: demo ? ".demo" : "public",
  define: { __DEMO__: JSON.stringify(demo), __SMOKE_TEST__: JSON.stringify(process.env.SMOKE_TEST === "1") },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500, outDir: demo ? "dist-demo" : "dist" },
});
