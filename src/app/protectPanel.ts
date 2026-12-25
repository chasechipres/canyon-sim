// The protection step: which work saves the most homes, tried over many fires, and a plan of your own, by hand or from
// ready-made ones.
import { emptyPlan } from "../map/scenario.ts";
import { answer, homesHelped, range, type PlanResult } from "../sim/compare.ts";
import type { FromSim, ToSim } from "../sim/messages.ts";
import { STRATEGIES, combine, planSize } from "../sim/strategies.ts";
import { fill, h, plural } from "./dom.ts";
import type { App, Tool } from "./state.ts";
import type { Base, Plan } from "../map/scenario.ts";
import { dataUrl } from "../map/load.ts";
import type { Window } from "../map/window.ts";

export const TOOLS: { tool: Tool; label: string; hint: string }[] = [
  { tool: "harden", label: "Harden", hint: "Tap a home to harden it" },
  { tool: "edge", label: "First 5 feet", hint: "Tap a home to clear everything that burns within 5 feet" },
  { tool: "space", label: "Defensible space", hint: "Tap a home to mow to 30 feet and thin to 100" },
  { tool: "thin", label: "Thin", hint: "Drag over the ground to thin brush and trees" },
  { tool: "break", label: "Fuel break", hint: "Drag to cut a strip down to bare ground" },
  { tool: "undo", label: "Undo", hint: "Drag to put the ground back as it was" },
];

export function protectPanel(app: App): { el: HTMLElement; tick: () => void } {
  const base = () => app.land as Base; // plans only use the homes, roads and grid
  const size = h("p", {}), tools = h("div", { className: "tools", role: "group", ariaLabel: "Protection tools" });
  for (const t of TOOLS) tools.append(h("button", { id: `tool-${t.tool}`, onclick: () => app.tool === t.tool ? app.rest() : app.setTool(t.tool) }, t.label));
  const brush = h("input", { type: "range", min: "10", max: "80", step: "5", value: String(app.brush), ariaLabel: "Brush size", oninput: () => { app.brush = Number(brush.value); } });
  const add = h("select", { id: "add-plan", ariaLabel: "Add to every home", onchange: () => {
    const s = STRATEGIES.find((x) => x.id === add.value);
    add.value = "";
    if (s) app.setPlan(combine(app.plan, s.build(base())));
  } }, h("option", { value: "" }, "Add to the whole canyon"), ...STRATEGIES.slice(1).map((s) => h("option", { value: s.id }, s.label)));

  // ---- comparing
  const said = h("div", { className: "answer", role: "status" }), far = h("p", { className: "small" }), table = h("div", { className: "compare" }), go = h("button", { id: "compare", className: "primary" }, "What protects homes best?");
  const runs = h("select", { id: "runs", ariaLabel: "How many fires" }, ...[3, 5, 10, 20].map((n) => h("option", { value: String(n), selected: n === 5 }, `${n} fires each`)));
  const hours = h("select", { id: "hours", ariaLabel: "How long each burns" }, ...[1, 2, 4, 8].map((n) => h("option", { value: String(n), selected: n === 2 }, `${n} h long`)));
  let worker: Worker | null = null, place: Window | null = null, running = false, shownPlan = "", results: PlanResult[] = [], next: ToSim | null = null;
  let ranHours = 0, drawn = "";
  const nameOf = (id: string) => (id === "mine" ? "My plan" : STRATEGIES.find((s) => s.id === id)?.label ?? id);
  /** The fire on screen, as far as the comparison goes, and the one the results are for. */
  const fireNow = () => {
    const { starts, start, weather, settings, tags, seed, winds } = app.session.spec;
    return JSON.stringify([starts, start, weather, settings, tags.length, seed, !!winds]);
  };
  let ranFor = "", checked = -1;

  /** The last plan put in place from the results. The next one takes its place, but never that of work they chose themselves. */
  let given: Plan | null = null;
  const doIt = (id: string) => h("button", { className: "do-it", onclick: () => {
    const p = STRATEGIES.find((s) => s.id === id)!.build(base());
    given = app.planEmpty || app.plan === given ? p : combine(app.plan, p);
    app.setPlan(given);
    app.notice(`The same fire again, with ${nameOf(id).toLowerCase()} done across the canyon`);
  } }, "Show this fire with that done");
  /** More about the plan they tapped, right under it. */
  const more = (r: PlanResult, most: PlanResult, whole: boolean) => {
    const x = range(r.lost), cut = Math.round(range(r.cutOff).middle), what = r.id === "mine" ? "The work you've added so far" : STRATEGIES.find((s) => s.id === r.id)?.what;
    const facts = h("p", { className: "small" }, `${what}. ${Math.round(x.low)} to ${Math.round(x.high)} homes lost from one fire to the next, and ${cut} with no road out at some point.`);
    if (r === most || !whole) return h("div", { className: "more" }, facts);
    const list = homesHelped(base().structures, most, r);
    return h("div", { className: "more" }, facts, h("h3", {}, "Homes it helps most"),
      list.length ? h("ol", { className: "helped" }, ...list.slice(0, 8).map((g) => h("li", {},
        h("button", { className: "link", onclick: () => { const [x, z] = app.view.buildings.center(g.building); app.view.lookAt(x, z, 260); } }, `Home ${g.building + 1}`),
        ` lost in ${Math.round(g.before * 100)}% of fires, down to ${Math.round(g.after * 100)}%`))) : h("p", { className: "small" }, "In these fires it saves no homes."),
      r.id === "mine" ? null : doIt(r.id));
  };
  const showResults = (done: number, of: number) => {
    // Only whole rounds: a plan that has had one fire more than the others can't be compared with them.
    const rounds = Math.min(...results.map((r) => r.lost.length)), whole = done === of, edge = results.reduce((a, r) => a + r.edge, 0), key = `${rounds}${whole}${shownPlan}`;
    far.textContent = whole ? `The middle of ${plural(rounds, "fire")} for each, ${ranHours} h long, all with the same gusts and embers. Tap one to see what it is and which homes it helps.${edge ? ` ${edge} of these fires reached the edge of the ground being compared and stopped there, so a real one could take more homes.` : ""}` : `${done} of ${of} fires done`;
    if (!rounds || key === drawn) return; // nothing new, and a button that's being pressed stays put
    drawn = key;
    const all = results.map((r) => ({ ...r, lost: r.lost.slice(0, rounds) })), most = all.find((r) => r.id === "nothing")!, a = answer(all);
    const lost = (v: number) => `${plural(Math.round(v), "home")} lost`, both = a.all === null ? "" : ` Everything together: ${Math.round(a.all)}.`;
    if (a.before < 0.5) fill(said, h("strong", {}, "This fire reached no homes"), h("p", {}, `Nothing to save in ${plural(ranHours, "hour")}. Pick longer fires under "How it's tried", or start one closer to homes.`));
    else fill(said, h("strong", {}, a.best ? `Best single step: ${nameOf(a.best).toLowerCase()}` : "No single step saved homes in this fire"),
      h("p", {}, a.best ? `${lost(a.after)} in this fire instead of ${Math.round(a.before)}.${both}` : `${lost(a.before)} with or without it.${both}`),
      a.best && whole ? doIt(a.best) : null,
      h("p", { className: "small" }, "Real fires suggest less benefit: hardening and defensible space together cut losses by up to about half (Zamanialaei and others 2025)."));
    const top = Math.max(1, ...all.map((r) => range(r.lost).middle));
    all.sort((p, q) => range(p.lost).middle - range(q.lost).middle || range(p.lost).mean - range(q.lost).mean);
    fill(table, ...all.flatMap((r) => {
      const middle = range(r.lost).middle, on = r.id === shownPlan;
      const row = h("button", { className: "plan", "data-plan": r.id, "aria-expanded": String(on), onclick: () => {
        shownPlan = on ? "" : r.id;
        showResults(done, of);
        table.querySelector<HTMLElement>(`[data-plan="${r.id}"]`)?.focus({ preventScroll: true });
      } }, h("span", {}, nameOf(r.id)), h("span", { className: "bar" }, h("i", { style: `width:${(100 * middle) / top}%` })), h("span", { className: "num" }, `${Math.round(middle)} lost`));
      return on ? [row, more(r, most, whole)] : [row];
    }));
  };

  const stop = () => {
    worker?.postMessage({ type: "stop" } satisfies ToSim);
    running = false;
    go.textContent = "Try them again";
  };
  const run = () => {
    results = [];
    shownPlan = drawn = far.textContent = "";
    fill(table);
    intro.hidden = true;
    running = true;
    ranFor = fireNow();
    ranHours = Number(hours.value);
    go.textContent = "Stop";
    fill(said);
    far.textContent = "Trying each kind of work on this fire…";
    const plans = STRATEGIES.map((s) => ({ id: s.id, plan: s.build(base()) }));
    if (!app.planEmpty) plans.push({ id: "mine", plan: app.plan });
    const job: ToSim = { type: "compare", spec: { ...app.session.spec, plan: emptyPlan(app.plan.land.length) }, hours: ranHours, runs: Number(runs.value), plans };
    const here = app.first.window, load: ToSim = { type: "load", dir: dataUrl(""), window: here };
    next = job;
    if (worker) {
      if (here === place) return worker.postMessage(job);
      place = here;
      return worker.postMessage(load);
    }
    place = here;
    worker = new Worker(new URL("../sim/worker.ts", import.meta.url), { type: "module" });
    const failed = (why: string) => {
      stop();
      worker?.terminate();
      worker = null;
      far.textContent = "";
      fill(table);
      fill(said, h("p", { className: "warn" }, `The comparison stopped: ${why}`));
    };
    worker.onerror = (e) => failed(e.message || "unknown error");
    worker.onmessage = (e: MessageEvent<FromSim>) => {
      const m = e.data;
      if (m.type === "ready") worker!.postMessage(next!);
      else if (m.type === "failed") failed(m.why);
      else if (m.type === "progress" && running) {
        results = m.results;
        if (m.done === m.of) stop();
        showResults(m.done, m.of);
      }
    };
    worker.postMessage(load);
  };
  go.onclick = () => {
    if (!running) return run();
    stop();
    far.textContent = drawn ? "Stopped early, so this is only a first idea." : "";
  };

  const wipe = h("button", { id: "wipe", onclick: () => app.setPlan(emptyPlan(app.plan.land.length)) }, "Clear plan");
  const brushRow = h("label", { className: "slide" }, h("span", {}, "Brush size"), brush);
  const intro = h("p", {}, "Tries this fire many times with each kind of work done, and counts the homes lost.");
  const usePlan = h("input", { type: "checkbox", id: "use-plan", onchange: () => { app.usePlan = usePlan.checked; app.runPlan(); } });
  const planRow = h("label", { className: "check" }, usePlan, h("span", {}, "With the protection work done", h("small", {}, "Turn off to see the same fire without it")));
  const el = h("section", {}, planRow, intro, said, table, far, go,
    h("details", {}, h("summary", {}, "How it's tried"), h("div", { className: "row" }, runs, hours)),
    h("details", { id: "own-plan" }, h("summary", {}, "Make your own plan"), size, tools, brushRow, h("div", { className: "row" }, add, wipe)));

  let shown = "";
  return {
    el,
    tick() {
      planRow.hidden = app.planEmpty;
      usePlan.checked = app.usePlan;
      intro.hidden = running || said.childNodes.length > 0;
      if (checked !== app.session.run) {
        checked = app.session.run;
        if (!running && drawn && ranFor !== fireNow()) far.textContent = "The fire has changed since these were tried.";
      }
      const key = `${app.tool}${app.plan.hardened.size}/${app.plan.clearEdge.size}/${app.plan.land.reduce((a, v) => a + v, 0)}`;
      if (key === shown) return;
      shown = key;
      for (const t of TOOLS) tools.querySelector(`#tool-${t.tool}`)!.setAttribute("aria-pressed", String(app.tool === t.tool));
      brushRow.hidden = !["thin", "break", "undo"].includes(app.tool);
      const p = planSize(base(), app.plan);
      wipe.disabled = app.planEmpty;
      size.textContent = app.planEmpty ? "No plan yet. Pick a tool and tap a home, or add something to the whole canyon." : `Your plan: ${plural(p.homesHardened, "home")} hardened, ${plural(p.homesCleared, "home")} with the first 5 feet clear, ${Math.round(p.acres).toLocaleString()} acres cut or thinned.`;
    },
  };
}
