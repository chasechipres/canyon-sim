// The way in to watching the firefighters and flying the drone: two buttons to put wherever firefighters are sent from.
// They stay out of sight until there's a fire and someone has been sent to it. The rest is fetched only then.
import { h } from "../app/dom.ts";
import type { App } from "../app/state.ts";
import { SETTINGS } from "../sim/settings.ts";
import type { Watch } from "./watch.ts";

const SENT = ["engines", "handCrews", "dozers", "aircraft"] as const;

/** Put `el` on the page, and call `tick` every frame. */
export function watching(app: App): { el: HTMLElement; tick: (dt: number) => void; readonly watch: Watch | null } {
  const { session: s } = app;
  let watch: Watch | null = null, coming: Promise<Watch> | null = null;
  const fetched = () => (coming ??= import("./watch.ts").then((m) => (watch = new m.Watch(app))));
  const button = (what: "crews" | "drone", label: string) => h("button", { id: `watch-${what}`, "aria-pressed": "false", onclick: () => void fetched().then((w) => w.open(what), () => {
    coming = null;
    app.notice("That didn't load. Try again.");
  }) }, label);
  const el = h("div", { className: "row", id: "watching", hidden: true }, button("crews", "Watch them"), button("drone", "Drone view"));
  return {
    el,
    get watch() { return watch; },
    tick(dt) {
      const sent = s.spec.starts.length > 0 && (!!s.spec.crews || SENT.some((k) => (app.numbers[k] ?? SETTINGS[k].value) > 0));
      el.hidden = !sent;
      if (!sent) watch?.close();
      else if (s.shifts.length && !coming) void fetched().catch(() => {});
      watch?.tick(dt);
    },
  };
}
