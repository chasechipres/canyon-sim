// Asks for the graphics card before anything else on the page starts. Without one, it says so in place of the canyon and leads to today's site.
import { h } from "../app/dom.ts";
import { gone } from "../app/lost.ts";
import { NoWebGpu, start } from "./device.ts";

try {
  void (await start()).device.lost.then(() => gone(", or ", h("a", { href: "../" }, "open the usual version")));
} catch (e) {
  const why = e instanceof NoWebGpu ? e.message : "WebGPU didn't start on this device.";
  document.getElementById("loading")!.replaceChildren(h("p", {}, "This version needs WebGPU"), h("p", {}, why), h("p", {}, h("a", { href: "../" }, "Open the usual version")));
  throw e;
}
