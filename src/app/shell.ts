// The page around the canyon. It opens with next to nothing: the canyon, its name, and one button to simulate something.
// A simulation (simulations.ts) then asks one question, shows what's happening, and brings in its controls one step at a
// time, each when it's asked for. Nothing here knows what's being simulated.
import type { FirstLook } from "../map/load.ts";
import type { View } from "../scene/view.ts";
import { fill, h } from "./dom.ts";
import { input } from "./input.ts";
import { sheet } from "./sheet.ts";
import { SIMULATIONS, type Running, type Simulation, type Stage, type Step } from "./simulations.ts";

/** The same width as in style.css: the panel is a sheet there. */
const phone = matchMedia("(max-width: 720px)");

export interface Shell {
  say: Stage["say"];
  tick(dt: number): void;
  /** Open a simulation, as its button does. */
  open(id: string): Promise<Running | null>;
  running(): Running | null;
}

/** @param views what the View menu holds
 *  @param beside quiet things to do while exploring, small buttons over the big one
 *  @param idle what happens in every picture while nothing is simulated, once when that ends, and once when it begins again */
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

  const menu = h("div", { className: "menu", id: "menu", hidden: true }, ...views);
  const eye = h("button", { id: "view-menu", "aria-expanded": "false", "aria-controls": "menu", ariaLabel: "View", title: "View", onclick: () => showMenu(!!menu.hidden) });
  const showMenu = (on: boolean) => {
    menu.hidden = !on;
    eye.setAttribute("aria-expanded", String(on));
  };
  const corner = h("div", { className: "corner" }, eye, menu);
  const hint = h("div", { className: "hint", role: "status", hidden: true });

  // ---------------------------------------------------------------- the simulation's panel
  const name = h("h2", { id: "sim-name", tabIndex: -1 }), headline = h("p", { className: "headline" });
  const leave = h("button", { id: "leave", ariaLabel: "Stop and go back to exploring", title: "Back to exploring", onclick: () => close() });
  const tabs = h("div", { className: "tabs", role: "tablist", "aria-labelledby": "sim-name" }), body = h("div", { className: "body" });
  const next = h("button", { id: "next", onclick: () => bring() });
  const all = h("button", { id: "every", className: "link", onclick: () => { known = running!.steps.length; draw(); } }, "Show every step");
  const foot = h("div", { className: "foot" }, next, all);
  const side = h("aside", { className: "side", hidden: true, "aria-labelledby": "sim-name" }, h("header", {}, h("div", {}, name, headline), leave), tabs, body, foot);
  let folded = false;
  const pull = sheet(side, body, () => !folded, (on) => { folded = !on; draw(); });

  document.getElementById("ui")!.append(title, corner, start, side, hint);

  let running: Running | null = null, busy = false, was = false, headlined = "";
  /** How many of its steps have been brought in, and which one is open; none is what's happening. */
  let known = 0, shown: Step | null = null;
  const loaded = new Map<string, Running>();
  let pages: { step: Step | null; tab: HTMLButtonElement; page: HTMLElement }[] = [];
  const find = (step: Step | null) => pages.find((p) => p.step === step)!;

  const show = (step: Step | null) => {
    if (step !== shown) {
      const old = shown;
      shown = step;
      old?.shown?.(false);
      step?.shown?.(true);
      body.scrollTop = 0;
    }
    folded = false;
    draw();
    find(step).tab.scrollIntoView({ block: "nearest", inline: "center" });
  };
  /** Bring in the next step, open. */
  const bring = () => {
    const step = running!.steps[known++];
    show(step);
    find(step).tab.focus({ preventScroll: true });
  };
  const pageOf = (step: Step | null, id: string, label: string, el: HTMLElement) => {
    const page = h("div", { id: `page-${id}`, role: "tabpanel", "aria-labelledby": `open-${id}` }, el);
    const tab = h("button", { id: `open-${id}`, role: "tab", "aria-controls": `page-${id}`, onclick: () => show(step) }, label);
    return { step, tab, page };
  };
  tabs.addEventListener("keydown", (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0, on = pages.filter((p) => !p.tab.hidden), at = on.findIndex((p) => p.tab === e.target);
    if (!by || at < 0) return;
    const to = on[(at + by + on.length) % on.length];
    show(to.step);
    to.tab.focus({ preventScroll: true });
  });

  let note = "", until = 0;
  const say = (text: string, seconds = 5) => {
    note = text;
    until = performance.now() + seconds * 1000;
    drawHint();
  };
  const drawHint = () => {
    hint.textContent = note || running?.hint() || "";
    hint.hidden = !hint.textContent;
  };

  const draw = () => {
    const on = !!running, started = !!running?.started();
    if (on && started !== was) {
      was = started;
      folded = started && phone.matches; // now there's something to see
      if (started && running!.subject) view.drift.begin(() => running?.subject?.() ?? null);
      body.scrollTop = 0;
      shown?.shown?.(false);
      shown = null;
    }
    title.hidden = start.hidden = on;
    side.hidden = !on;
    document.body.toggleAttribute("data-running", on);
    document.body.toggleAttribute("data-started", started);
    side.classList.toggle("folded", folded);
    pull.sync();
    drawHint();
    if (!running) return;
    running.place.hidden = started;
    pages.forEach(({ step, tab, page }, k) => {
      const on = step === shown;
      tab.hidden = k > known;
      tab.tabIndex = on ? 0 : -1;
      tab.setAttribute("aria-selected", String(on));
      page.hidden = !started || !on;
    });
    tabs.hidden = !started || !known;
    side.classList.toggle("deep", !!shown);
    foot.hidden = !started || known >= running.steps.length;
    if (!foot.hidden) next.textContent = `Next: ${running.steps[known].next}`;
    all.hidden = known > 0;
  };

  const stage: Stage = { first, view, say, changed: draw, clear: () => { if (phone.matches) { folded = true; draw(); } } };

  async function open(id: string): Promise<Running | null> {
    const sim = SIMULATIONS.find((s) => s.id === id);
    if (!sim || running || busy) return running;
    busy = true;
    ask.disabled = true;
    ask.textContent = "Getting it ready…";
    try {
      const it = loaded.get(id) ?? (await sim.load(stage));
      loaded.set(id, it);
      begin(sim, it);
    } catch (e) {
      console.warn(`${id} didn't load: ${(e as Error).message}`);
      say("That didn't load. Check your connection and try again.", 10);
    } finally {
      busy = ask.disabled = false;
      ask.textContent = only?.ask ?? "Simulate something";
    }
    return running;
  }
  const begin = (sim: Simulation, it: Running) => {
    running = it;
    idle.still();
    known = 0;
    shown = null;
    was = folded = false;
    name.textContent = sim.name;
    pages = [pageOf(null, "now", it.now, it.watch), ...it.steps.map((step) => pageOf(step, step.id, step.title, step.el))];
    fill(tabs, ...pages.map((p) => p.tab));
    fill(body, it.place, ...pages.map((p) => p.page));
    document.getElementById("ui")!.append(it.bar, ...it.over);
    showMenu(false);
    choices.hidden = true;
    note = "";
    it.begin();
    draw();
    name.focus({ preventScroll: true });
  };
  const close = () => {
    const it = running!;
    shown?.shown?.(false);
    running = null;
    it.bar.remove();
    it.over.forEach((x) => x.remove());
    it.close();
    note = "";
    idle.back();
    draw();
    ask.focus({ preventScroll: true });
  };

  input(view, () => running?.hands ?? null);
  view.canvas.addEventListener("pointerdown", () => {
    showMenu(false);
    if (!running) note = ""; // they've found out how to move
    drawHint();
  });
  addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape" && !menu.hidden) {
      showMenu(false);
      return eye.focus();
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
      if (!running) return idle.tick(dt);
      running.tick(dt);
      shown?.tick?.();
      const text = running.started() ? running.headline() : "";
      if (text !== headlined) headline.textContent = headlined = text;
    },
  };
}
