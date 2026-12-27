// What the WebGPU version gets when a file asks for three.js: three.js itself, with this folder's renderer in place of its WebGL one.
// vite.config.ts puts it there. Today's site never sees it.
export * from "three-itself";
export { GpuRenderer as WebGLRenderer } from "./renderer.ts";
