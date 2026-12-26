// The page around the canyon. It opens with next to nothing: the canyon, its name, and one button to simulate something.
// A simulation (simulations.ts) then gets one small card to set it up. Once it begins, the canyon has the screen again, with
// a few words over it and a clock. Nothing here knows what's being simulated.
import type { FirstLook } from "../map/load.ts";
import type { View } from "../scene/view.ts";
import { fill, h } from "./dom.ts";
import { input } from "./input.ts";
import { SIMULATIONS, type Running, type Simulation, type Stage } from "./simulations.ts";

export interface Shell {
  say: Stage["say"];
  tick(dt: number): void;
  /** Open a simulation, as its button does. */
  open(id: string): Promise<Running | null>;
  running(): Running | null;
}

/** @param views what the View menu holds
 *  @param beside quiet things to do while exploring, small buttons over the big one
 *  @param idle what happens every picture while exploring, once when a simulation is opened, and once when it's closed again */
export function shell(first: FirstLook, view: View, views: HTMLElement[], beside: HTMLElement[], idle: { tick(dt: number): void; still(): void; back(): void }): Shell {
  // ---------------------------------------------------------------- the first screen
  const title = h("header", { className: "title" }, h("h1", {}, "Tollgate Canyon"), h("p", {}, "Look around, then see what could happen here."));
  const choices = h("div", { className: "choices", id: "choices", hidden: true }, ...SIMULATIONS.map((s) => h("button", { id: `simulate-${s.id}`, onclick: () => void open(s.id) }, h("strong", {}, s.name), h("small", {}, s.about))));
  const only = SIMULATIONS.length === 1 ? SIMULATIONS[0] : null;
  const ask = h("button", { id: "simulate", className: "primary", ...(only ? {} : { "aria-expanded": "false", "aria-controls": "choices" }), onclick: () => {
    if (only) return void open(only.id);
    choices.hidden = !choices.hidden;
    ask.setAttribute("aria-expanded", String(!choices.hidden));
  } }, only?.ask ?? "Simulate something");
  const start = h("div", { className: "start" }, choices, beside.length > 0 && h("div", { className: "beside" }, ...beside), ask);

  // ---------------------------------------------------------------- the round buttons, one open at a time
  const round = (id: string, label: string, panel: HTMLElement) => {
    const b = h("button", { id: `${id}-menu`, className: "round", "aria-expanded": "false", "aria-controls": panel.id, ariaLabel: label, title: label, onclick: () => show(panel.hidden ? panel : null) });
    panel.hidden = true;
    return b;
  };
  const menu = h("div", { className: "menu", id: "menu" }, ...views), eye = round("view", "View", menu);
  const leave = h("button", { id: "leave", className: "round", ariaLabel: "Stop and go back to exploring", title: "Back to exploring", onclick: () => close() });
  const tools = h("div", { className: "tools" }), panels = h("div", {}, menu), corner = h("div", { className: "corner" }, h("div", { className: "row" }, tools, eye, leave), panels);
  const show = (panel: HTMLElement | null) => {
    for (const p of panels.children as Iterable<HTMLElement>) p.hidden = p !== panel;
    corner.querySelectorAll("[aria-controls]").forEach((b) => b.setAttribute("aria-expanded", String(b.getAttribute("aria-controls") === panel?.id)));
  };

  // A button in there is off to do something on the canyon, so it makes way. A choice stays open to compare.
  panels.addEventListener("click", (e) => {
    if ((e.target as Element).closest('[id^="tool-"] button')) show(null);
  });

  // ---------------------------------------------------------------- a simulation: its card, then its words over the canyon
  const name = h("h2", { id: "sim-name", tabIndex: -1 }), body = h("div", { className: "body" });
  const go = h("button", { id: "go", className: "primary", onclick: () => void begin() });
  const setup = h("section", { className: "setup", hidden: true, "aria-labelledby": "sim-name" }, name, body, go);
  const again = h("button", { id: "again", onclick: () => { running!.again(); draw(); go.focus({ preventScroll: true }); } }, "Start over");
  const tally = h("div", { className: "tally", hidden: true, tabIndex: -1 }), hint = h("div", { className: "hint", role: "status", hidden: true });
  document.getElementById("ui")!.append(title, tally, corner, start, setup, hint);

  let running: Running | null = null, busy = false, was = false, note = "", until = 0;
  const loaded = new Map<string, Running>();
  const say = (text: string, seconds = 5) => {
    note = text;
    until = performance.now() + seconds * 1000;
    drawHint();
  };
  const drawHint = () => {
    hint.textContent = note;
    hint.hidden = !note;
  };
  const draw = () => {
    const on = !!running, started = !!running?.started();
    title.hidden = start.hidden = on;
    setup.hidden = !on || started;
    leave.hidden = !on;
    tally.hidden = tools.hidden = !started;
    document.body.toggleAttribute("data-running", on);
    document.body.toggleAttribute("data-started", started);
    if (started !== was) {
      was = started;
      show(null);
      if (started) tally.focus({ preventScroll: true });
      if (started && running!.subject) view.drift.begin(() => running?.subject?.() ?? null);
      else view.drift.still();
    }
    drawHint();
  };
  const free = (): [number, number, number, number] => {
    const box = setup.getBoundingClientRect(), top = 80;
    if (setup.hidden) return [0, top, innerWidth, innerHeight - 100];
    return box.width > innerWidth * 0.7 ? [0, top, innerWidth, box.top] : [box.right, top, innerWidth, innerHeight];
  };
  const stage: Stage = { first, view, say, changed: draw, free };

  async function open(id: string): Promise<Running | null> {
    const sim = SIMULATIONS.find((s) => s.id === id);
    if (!sim || running || busy) return running;
    busy = ask.disabled = true;
    ask.textContent = "Getting it ready…";
    try {
      const it = loaded.get(id) ?? (await sim.load(stage));
      loaded.set(id, it);
      put(sim, it);
    } catch (e) {
      console.warn(`${id} didn't load: ${(e as Error).message}`);
      say("That didn't load. Check your connection and try again.", 10);
    } finally {
      busy = ask.disabled = false;
      ask.textContent = only?.ask ?? "Simulate something";
    }
    return running;
  }
  const put = (sim: Simulation, it: Running) => {
    running = it;
    idle.still();
    name.textContent = sim.name;
    go.textContent = it.go;
    fill(body, it.setup);
    fill(tally, it.tally, again);
    it.tools.forEach((t) => {
      t.el.id = `tool-${t.id}`;
      t.el.classList.add("menu");
      tools.append(round(t.id, t.label, t.el));
      panels.append(t.el);
    });
    document.getElementById("ui")!.append(it.bar, ...it.over);
    choices.hidden = true;
    note = "";
    draw();
    it.begin();
    draw();
    name.focus({ preventScroll: true });
  };
  /** Begin what has been set up. */
  const begin = async () => {
    const it = running!;
    if (go.disabled) return;
    go.disabled = true;
    go.textContent = "Getting it ready…";
    try {
      await it.start();
    } finally {
      go.disabled = false;
      go.textContent = it.go;
      draw();
    }
  };
  const close = () => {
    const it = running!;
    running = null;
    show(null);
    it.bar.remove();
    [...it.over, ...it.tools.map((t) => t.el)].forEach((x) => x.remove());
    tools.replaceChildren();
    it.close();
    note = "";
    idle.back();
    draw();
    ask.focus({ preventScroll: true });
  };

  input(view, () => running?.hands ?? null);
  view.canvas.addEventListener("pointerdown", () => {
    show(null);
    if (!running) note = ""; // they've found out how to move
    drawHint();
  });
  addEventListener("keydown", (e: KeyboardEvent) => {
    const open = corner.querySelector<HTMLElement>('[aria-expanded="true"]');
    if (e.key === "Escape" && open) {
      show(null);
      return open.focus();
    }
    if (!(e.target as HTMLElement).closest("input, select, button, summary")) running?.key?.(e);
  });

  draw();
  return {
    say, open,
    running: () => running,
    tick(dt) {
      if (until && performance.now() > until) {
        until = 0;
        note = "";
        drawHint();
      }
      if (running) running.tick(dt);
      else idle.tick(dt);
    },
  };
}
