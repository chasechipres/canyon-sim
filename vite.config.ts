import { defineConfig } from "vite";

// BASE_PATH is set by the pages workflow (the site lives under /canyon-sim/ on GitHub Pages).
export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
});
