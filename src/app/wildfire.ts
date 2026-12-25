// The wildfire: what sets it up, what's over the canyon while it burns, and what a tap does (simulations.ts). All of it is
// fetched when somebody asks for a wildfire, with the ground it burns on.
import { watching } from "../crews/open.ts";
import { dataUrl, loadWindow } from "../map/load.ts";
import { windowAt } from "../map/window.ts";
import { weatherAt } from "../weather/feeds.ts";
import { cloudOf } from "./explore.ts";
import { fireSetup } from "./fireSetup.ts";
import { crewsMenu, tally } from "./fireView.ts";
import { replaysOn } from "./replay.ts";
import { LONGEST, Session } from "./session.ts";
import type { Running, Stage } from "./simulations.ts";
import { App, presetConditions } from "./state.ts";
import { timeline } from "./timeline.ts";

export async function wildfire(stage: Stage): Promise<Wildfire> {
  const { first: { meta }, view } = stage, { id: _, ...weather } = presetConditions("evening"), { x, z } = view.controls.target, half = meta.size_m / 2;
  // The ground to burn is what they're looking at, so a fire there needn't wait for more of it.
  const first = await loadWindow(meta, windowAt(meta, x + half, half - z));
  view.setWindow(first);
  const session = new Session({ seed: 1, ...weather, starts: [] }, dataUrl(""), first.window);
  session.speed = 60; // slow enough to watch
  const app = new App(first, view, session), setup = fireSetup(app, stage), said = tally(app), bar = timeline(app), watch = watching(app);
  let open = false;

  app.onNotice = stage.say;
  app.on(() => open && stage.changed());

  // ---------------------------------------------------------------- simulation to picture
  let skyAt = "", told = "";
  session.onFrame = (f) => {
    view.setFrame(f);
    if (!open) view.setMoment(0, 0);
    const [lit] = session.spec.starts;
    if (!lit || f.box.w || f.t < lit.t) return;
    void app.again().then(() => stage.changed());
    app.notice("Nothing burns there. Pick a spot with grass, brush or trees.", 8);
  };
  session.onWind = (w) => view.setWind(w);
  session.onFailed = (why) => app.notice(`The simulation hit a problem: ${why}. Reload the page to start again.`, 20);
  const tick = (dt: number) => {
    session.tick(dt);
    view.setMoment(session.now, session.playing ? 1 : 0);
    const { id, start, weather } = app.conditions, at = start + session.now * 1000, w = Array.isArray(weather) ? weatherAt(weather, new Date(at)) : weather, sky = `${id}${Math.floor(at / 300e3)}`;
    if (sky !== skyAt) {
      skyAt = sky;
      view.setTime(new Date(at), cloudOf(meta, w, at));
      view.setWeather(w);
    }
    const over = session.spec.starts.length > 0 && session.now >= LONGEST ? "day" : "";
    if (over && !told) app.notice(`That's ${LONGEST / 3600} hours, as long as a fire runs here. Drag the bar to look back.`, 12);
    told = over;
    if (session.spec.starts.length) {
      said.tick();
      setup.mark.hidden = true;
    } else setup.tick();
    bar.tick();
    watch.tick(dt);
  };

  if (new URLSearchParams(location.search).get("smoke") !== "simple") void view.fuller();
  return {
    app, session, watching: watch, tick,
    setup: setup.el, go: "Start the fire", start: () => app.start(setup.ready), started: () => session.spec.starts.length > 0,
    tally: said.el, again: () => void app.again(),
    tools: [{ id: "crews", label: "Firefighters", el: crewsMenu(app, watch.el) }], bar: bar.el, over: [setup.mark],
    hands: { tap(p) { if (!session.spec.starts.length) setup.put(p.x, p.z); } },
    key(e) {
      if (e.key !== " " || !session.spec.starts.length) return;
      e.preventDefault();
      session.playing = !session.playing;
    },
    async replay(id) {
      const pick = replaysOn(meta).find((f) => f.id === id);
      if (pick) await app.openReplay(pick);
    },
    begin() {
      open = true;
      app.left = false;
      skyAt = "";
      setup.begin();
    },
    close() {
      open = false;
      app.left = true;
      // The canyon as it is, with nobody left to watch.
      void app.again().then(() => {
        view.setMoment(0, 0);
        watch.tick(0);
      });
    },
  };
}

export interface Wildfire extends Running {
  app: App;
  session: Session;
  watching: ReturnType<typeof watching>;
  /** Light a real fire again. */
  replay(id: string | null): Promise<void>;
}
