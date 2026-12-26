// The speed test by itself, for a phone or a computer nobody can plug tools into: add ?speed to the address, or build the
// demo with SPEED=1. It takes about three minutes, then shows its results on one screen, to take a picture of. Nothing is sent.
// It writes down each part as it goes, so when a phone closes the page, opening it again carries on after that part.
import "./page.css";
import { h } from "../app/dom.ts";
import { r1 } from "./clock.ts";
import { ORDER, RAIN, SNOW, SpeedTest, VIEWS } from "./test.ts";
type Any = any; // eslint-disable-line -- see clock.ts

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** What's done so far, kept in the browser, so that a page the phone closes can go on where it stopped. */
const KEY = "canyon.speed.explore", OLD = 12 * 3600e3;
interface Kept {
  at: number;
  /** Parts begun. If the page is new and there's no `ended`, the last of them is the one that closed it. */
  begun: number;
  ended: boolean;
  out: Any;
  wrong: string[];
}
function kept(): Kept | null {
  try {
    const k = JSON.parse(localStorage.getItem(KEY) ?? "null") as Kept | null;
    return k && Date.now() - k.at < OLD ? k : null;
  } catch {
    return null; // some pages refuse storage
  }
}
function keep(k: Kept | null) {
  try {
    if (k) localStorage.setItem(KEY, JSON.stringify(k));
    else localStorage.removeItem(KEY);
  } catch { /* then a closed page starts over */ }
}

export async function begin(): Promise<void> {
  const canyon = (window as Any).canyon, what = h("p", {}, "Getting ready"), far = h("div", { className: "far" }), panel = h("section", { id: "speed" }, h("h2", {}, "Speed test"), what, far);
  document.body.append(panel);
  const before = kept();
  if (before?.ended) return finish(panel, before.out);
  document.body.dataset.speed = "running";
  // Safari draws a page inside another at half speed until someone taps it.
  if (window.top !== window) await new Promise((ok) => {
    const start = h("button", { onclick: ok }, before ? "Go on" : "Start");
    what.textContent = "Tap to begin, then leave the page alone for about four minutes.";
    panel.append(start);
    start.addEventListener("click", () => start.remove());
  });
  const t = new SpeedTest(canyon, new URLSearchParams(location.search).get("speed") === "quick"), { v, out } = t, wrong: string[] = before?.wrong ?? [], done = before?.begun ?? 0;
  if (before) Object.assign(out, before.out, { about: out.about });
  let hid = false, lock: Any = null;
  document.addEventListener("visibilitychange", () => (hid ||= document.hidden));
  try {
    lock = await (navigator as Any).wakeLock?.request("screen"); // a phone that dims stops drawing
  } catch { /* then they keep it awake */ }
  let n = 0;
  // The flight comes last: it moves the most in and out of memory, and what a phone can't take must not lose the rest.
  const steps: [string, () => Promise<unknown>][] = [
    ["how often the screen asks", () => t.screen()],
    ["the opening view", async () => { await t.stand(VIEWS.opening); await t.view(SHOWN[0]); }],
    ["close to the ground", async () => { await t.stand(VIEWS.ground); await t.view(SHOWN[1]); }],
    ["in the car", async () => { const d = await t.getIn(); await t.view(SHOWN[2]); d.end(true); }],
    ["by the animals", async () => { out.herd = await t.visit(); await t.view(SHOWN[3], /animals|sharpness at 50/); }],
    ["driving", () => t.trip("drive", 25)],
    ["flying", () => t.route("flight", v.light ? 0.7 : 1)],
  ];
  const save = (ended = false) => keep({ at: Date.now(), begun: n, ended, out, wrong });
  if (done) wrong.push(`the page closed during part ${done}, ${steps[done - 1][0]}. It went on from the next.`);
  t.hold();
  t.say = (now) => (what.textContent = `Part ${n} of ${steps.length}: ${now}. Keep this page open and don't touch it. If it closes, open it again: it goes on from there.`);
  for (const [name, go] of steps) {
    if (++n <= done) continue;
    t.say(name);
    save();
    try {
      await go();
    } catch (e) {
      wrong.push(`${name}: ${(e as Error).message}`);
    }
    (out.held ??= {})[n] = t.memory();
    out.wrong = wrong;
    save();
    far.replaceChildren(...lists(out));
    await wait(200);
  }
  t.end();
  lock?.release?.();
  const canyonAt = performance.getEntriesByName("canyon")[0]?.startTime;
  Object.assign(out, { wrong, hid, loaded: canyonAt && r1(canyonAt / 1000) });
  save(true);
  finish(panel, out);
}
function finish(panel: HTMLElement, out: Any) {
  (window as Any).speed = out;
  document.body.dataset.speed = "done";
  const again = h("button", { onclick: () => { keep(null); location.reload(); } }, "Run it again");
  panel.replaceChildren(h("h2", {}, "Speed test: done"), h("p", {}, "Take a screenshot of this and send it to Claude."), ...lists(out), again);
}

/** The places it stands, as the results name them. */
const EXTRA = [ORDER, RAIN, SNOW], SHOWN = ["opening", "ground", "car", "animals"];
/** One table of what each part costs in each place, and one of how smoothly it moves. */
function lists(o: Any): Node[] {
  const row = (tag: "th" | "td", name: string, cells: unknown[]) => h("tr", {}, h("th", {}, name), ...cells.map((c) => h(tag, {}, `${c ?? ""}`)));
  const seen = SHOWN.map((n) => o.views?.[n]), parts = [...new Set(seen.flatMap((s) => Object.keys(s?.without ?? {})))].filter((k) => !EXTRA.includes(k));
  const runs = [o.runs?.drive, o.runs?.flight], late = (r: Any) => Object.entries(r?.whenLate ?? {}).slice(0, 4).map(([k, ms]) => `${k} ${ms}`).join(", ") || "nothing";
  return [
    h("p", { className: "small" }, `${o.about.card}, ${o.about.canvas?.join(" x ")}. Milliseconds a picture: 33 is 30 a second, 17 is 60. The screen asks every ${o.screen ?? "?"}.`),
    h("table", {}, row("th", "Standing still", SHOWN),
      row("td", "Everything", seen.map((s) => s?.all)), row("td", "of it, the page", seen.map((s) => s?.page)),
      ...parts.map((k) => row("td", k, seen.map((s) => s?.without[k]?.[0]))),
      ...EXTRA.map((k) => row("td", `${k} adds`, seen.map((s) => (s?.without[k] ? r1(-s.without[k][0]) : "")))),
      row("td", "with shadows redrawn", seen.map((s) => s?.redrawingShadows?.all))),
    h("table", {}, row("th", "Moving", ["drive", "flight"]),
      ...([["Usual", "usual"], ["Slowest 5%", "slowest5"], ["Worst", "worst"], ["Pictures", "pictures"], ["Over 34", "over34"], ["Over 100", "over100"]] as const).map(([name, k]) => row("td", name, runs.map((r) => r?.[k]))),
      row("td", "Page, usual", runs.map((r) => r?.page?.[0]))),
    h("p", { className: "small" }, `Driving held up by: ${late(runs[0])}. Flying: ${late(runs[1])}. Moves after ${o.loaded ?? "?"} s.`),
    ...(o.hid ? [h("p", { className: "small" }, "The page was hidden for a while, so some numbers may be off.")] : []),
    ...(o.wrong ?? []).map((w: string) => h("p", { className: "small" }, `Didn't work: ${w}`)),
  ];
}
