import { defineConfig } from "vite";

// BASE_PATH is set by the pages workflow (the site lives under /canyon-sim/ on GitHub Pages).
// SITE=1 builds the live site instead: the whole map, opening with the demo's fire. DEMO=1 builds the small demo, from what
// scripts/demo_map.py left in .demo/. Their addresses are relative, so the finished folders work wherever they're put.
const small = process.env.DEMO === "1", demo = small || process.env.SITE === "1";
export default defineConfig({
  base: demo ? "./" : (process.env.BASE_PATH ?? "/"),
  publicDir: small ? ".demo" : "public",
  define: { __DEMO__: JSON.stringify(demo), __PACKED__: JSON.stringify(small), __SPEED__: JSON.stringify(process.env.SPEED === "1") },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500, outDir: small ? "dist-demo" : demo ? "dist-site" : "dist" },
});
