// The Protect tab's place in the page. What's in it (protectPanel.ts) is only fetched when it's first asked for, so it
// never delays the first look.
import { fill, h } from "./dom.ts";
import type { App, Tool } from "./state.ts";

export const TOOLS: { tool: Tool; label: string; hint: string }[] = [
  { tool: "harden", label: "Harden", hint: "Tap a home to harden it" },
  { tool: "edge", label: "First 5 feet", hint: "Tap a home to clear everything that burns within 5 feet" },
  { tool: "space", label: "Defensible space", hint: "Tap a home to mow to 30 feet and thin to 100" },
  { tool: "thin", label: "Thin", hint: "Drag over the ground to thin brush and trees" },
  { tool: "break", label: "Fuel break", hint: "Drag to cut a strip down to bare ground" },
  { tool: "undo", label: "Undo", hint: "Drag to put the ground back as it was" },
];

export function protect(app: App): { el: HTMLElement; tick: () => void; compare: () => void } {
  const el = h("section", {});
  let full: { tick: () => void; compare: () => void } | null = null, asked = false, fetching = false, failed = false;
  const get = async () => {
    fetching = true;
    failed = false;
    fill(el, h("p", { className: "small", role: "status" }, "Getting ready…"));
    try {
      const { protectPanel } = await import("./protectPanel.ts"), p = protectPanel(app);
      el.replaceChildren(...p.el.childNodes);
      full = p;
      if (asked) p.compare();
    } catch {
      fetching = false;
      failed = true;
      fill(el, h("p", { className: "warn" }, "Couldn't load this part. Check your connection."), h("button", { onclick: () => void get() }, "Try again"));
    }
  };
  return {
    el,
    tick: () => void (full ? full.tick() : fetching || failed || get()),
    compare() {
      asked = true;
      if (full) full.compare();
      else if (!fetching) void get();
    },
  };
}
