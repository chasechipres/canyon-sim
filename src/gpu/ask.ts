// Asks for the graphics card before anything else on the page starts. Without one, it says so in place of the canyon and leads to today's site.
import { h } from "../app/dom.ts";
import { NoWebGpu, start } from "./device.ts";

/** The browser took the graphics card away, as phones do with pages left in the background. Opening the page again brings it back,
 * but not over and over if that doesn't help. */
function gone() {
  const LAST = "canyon.webgpu.lost";
  let again = false;
  try {
    again = Date.now() - Number(sessionStorage.getItem(LAST)) < 60_000;
    sessionStorage.setItem(LAST, String(Date.now()));
  } catch {
    again = true; // no way to tell
  }
  if (!again) return location.reload();
  const loading = document.getElementById("loading")!;
  loading.classList.remove("done");
  loading.replaceChildren(h("p", {}, "The graphics stopped"), h("p", {}, "Reload the page, or ", h("a", { href: "../" }, "open the usual version")));
}

try {
  void (await start()).device.lost.then(gone);
  // So it's plain which of the two versions is open.
  document.body.append(h("p", { id: "webgpu" }, "WebGPU"));
} catch (e) {
  const why = e instanceof NoWebGpu ? e.message : "WebGPU didn't start on this device.";
  document.getElementById("loading")!.replaceChildren(h("p", {}, "This version needs WebGPU"), h("p", {}, why), h("p", {}, h("a", { href: "../" }, "Open the usual version")));
  throw e;
}
