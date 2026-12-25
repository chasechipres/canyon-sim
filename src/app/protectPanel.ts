// The Protect tab: make a plan by hand or from ready-made ones, then compare plans over many fires.
import { emptyPlan } from "../map/scenario.ts";
import { homesHelped, range, type PlanResult } from "../sim/compare.ts";
import type { FromSim, ToSim } from "../sim/messages.ts";
import { STRATEGIES, combine, planSize } from "../sim/strategies.ts";
import { fill, h, plural } from "./dom.ts";
import type { App, Tool } from "./state.ts";
import type { Base } from "../map/scenario.ts";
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
  for (const t of TOOLS) tools.append(h("button", { id: `tool-${t.tool}`, onclick: () => app.setTool(app.tool === t.tool ? "fire" : t.tool) }, t.label));
  const brush = h("input", { type: "range", min: "10", max: "80", step: "5", value: String(app.brush), ariaLabel: "Brush size", oninput: () => { app.brush = Number(brush.value); } });
  const add = h("select", { id: "add-plan", ariaLabel: "Add to every home", onchange: () => {
    const s = STRATEGIES.find((x) => x.id === add.value);
    add.value = "";
    if (s) app.setPlan(combine(app.plan, s.build(base())));
  } }, h("option", { value: "" }, "Add to the whole canyon"), ...STRATEGIES.slice(1).map((s) => h("option", { value: s.id }, s.label)));

  // ---- comparing
  const table = h("div", { className: "compare" }), helped = h("div", {}), go = h("button", { id: "compare", className: "primary" }, "Compare plans");
  const runs = h("select", { id: "runs", ariaLabel: "How many fires" }, ...[3, 5, 10, 20].map((n) => h("option", { value: String(n), selected: n === 5 }, `${n} fires each`)));
  const hours = h("select", { id: "hours", ariaLabel: "How long each burns" }, ...[1, 2, 4, 8].map((n) => h("option", { value: String(n), selected: n === 2 }, `${n} h long`)));
  let worker: Worker | null = null, place: Window | null = null, running = false, shownPlan = "all", results: PlanResult[] = [], next: ToSim | null = null;
  const nameOf = (id: string) => (id === "mine" ? "My plan" : STRATEGIES.find((s) => s.id === id)?.label ?? id);

  const showResults = (done: number, of: number) => {
    const top = Math.max(1, ...results.map((r) => range(r.lost).high)), most = results.find((r) => r.id === "nothing");
    fill(table, h("p", { className: "small", role: "status" }, done < of ? `${done} of ${of} fires done` : `${plural(results[0].lost.length, "fire")} for each plan, all with the same gusts and embers. The bar shows where 8 in 10 of them end up; the mark is the middle one.`),
      ...results.filter((r) => r.lost.length).map((r) => {
        const x = range(r.lost), pct = (v: number) => `${(100 * v) / top}%`, cut = Math.round(range(r.cutOff).middle);
        return h("button", { className: "plan", "aria-pressed": String(r.id === shownPlan), onclick: () => { shownPlan = r.id; showResults(done, of); } },
          h("span", { className: "name" }, nameOf(r.id)), h("span", { className: "num" }, `${Math.round(x.middle)} lost`),
          h("span", { className: "bar" }, h("i", { style: `left:${pct(x.low)};width:calc(${pct(x.high)} - ${pct(x.low)} + 3px)` }), h("b", { style: `left:${pct(x.middle)}` })),
          h("small", {}, `${Math.round(x.low)} to ${Math.round(x.high)} homes lost, ${cut} cut off at some point`));
      }));
    const pick = results.find((r) => r.id === shownPlan);
    const edge = results.reduce((a, r) => a + r.edge, 0);
    if (edge) table.append(h("p", { className: "small" }, `${edge} of these fires reached the edge of the ground being compared and stopped there, so a real one could take more homes.`));
    if (!most?.lost.length || !pick?.lost.length || pick === most || most.lost.length !== pick.lost.length) return fill(helped);
    const list = homesHelped(base().structures, most, pick);
    fill(helped, h("h3", {}, `Homes ${shownPlan === "mine" ? "my plan" : `“${nameOf(shownPlan)}”`} helps most`),
      list.length ? h("ol", { className: "helped" }, ...list.slice(0, 8).map((g) => h("li", {},
        h("button", { className: "link", onclick: () => { const [x, z] = app.view.buildings.center(g.building); app.view.lookAt(x, z, 260); } }, `Home ${g.building + 1}`),
        ` lost in ${Math.round(g.before * 100)}% of fires, down to ${Math.round(g.after * 100)}%`))) : h("p", { className: "small" }, "In these fires it saves no homes."),
      pick.id === "all" || pick.id === "space" ? h("p", { className: "small" }, "Real fires suggest this helps less than shown: hardening and defensible space together cut losses by up to about half (Zamanialaei and others 2025).") : null);
  };

  const stop = () => {
    worker?.postMessage({ type: "stop" } satisfies ToSim);
    running = false;
    go.textContent = "Compare plans";
  };
  go.onclick = () => {
    if (running) return stop();
    if (!app.session.spec.starts.length) return app.notice("Start a fire first: every plan is tested against it");
    running = true;
    go.textContent = "Stop";
    fill(helped);
    fill(table, h("p", { className: "small", role: "status" }, "Getting ready…"));
    table.scrollIntoView({ block: "start", behavior: "smooth" });
    const plans = STRATEGIES.map((s) => ({ id: s.id, plan: s.build(base()) }));
    if (!app.planEmpty) plans.push({ id: "mine", plan: app.plan });
    shownPlan = app.planEmpty ? "all" : "mine";
    const job: ToSim = { type: "compare", spec: { ...app.session.spec, plan: emptyPlan(app.plan.land.length) }, hours: Number(hours.value), runs: Number(runs.value), plans };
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
      fill(table, h("p", { className: "warn" }, `The comparison stopped: ${why}`));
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

  const wipe = h("button", { id: "wipe", onclick: () => app.setPlan(emptyPlan(app.plan.land.length)) }, "Clear plan");
  const brushRow = h("label", { className: "slide" }, h("span", {}, "Brush size"), brush);
  const el = h("section", {}, tools, brushRow, h("div", { className: "row" }, add, wipe), size,
    h("h3", {}, "What works best?"), h("p", {}, "Runs the fire on screen many times under each plan."), h("div", { className: "row" }, runs, hours, go), table, helped);

  let shown = "";
  return {
    el,
    tick() {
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
