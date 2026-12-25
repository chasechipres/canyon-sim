// The speed test by itself, for a phone or a computer nobody can plug tools into: add ?speed to the address, or build the
// demo with SPEED=1. It takes about three minutes, then shows its results on one screen, to take a picture of. Nothing is sent.
// It writes down each part as it goes, so when a phone closes the page, opening it again carries on after that part.
import "./page.css";
import { h } from "../app/dom.ts";
import { r1 } from "./clock.ts";
import { SmokeTest } from "./smoke.ts";
import { SpeedTest } from "./test.ts";
type Any = any; // eslint-disable-line -- see clock.ts

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** What's done so far, kept in the browser, so that a page the phone closes can go on where it stopped. */
const KEY = "canyon.speed.smoke", OLD = 12 * 3600e3;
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
  const t = new SpeedTest(canyon, new URLSearchParams(location.search).get("speed") === "quick"), { v, out } = t, wrong: string[] = before?.wrong ?? [], done = before?.begun ?? 0;
  if (before) Object.assign(out, before.out, { about: out.about });
  let hid = false, lock: Any = null;
  document.addEventListener("visibilitychange", () => (hid ||= document.hidden));
  try {
    lock = await (navigator as Any).wakeLock?.request("screen"); // a phone that dims stops drawing
  } catch { /* then they keep it awake */ }
  let n = 0;
  // The flight comes last: it moves the most in and out of memory, and what a phone can't take must not lose the rest.
  const smoke = new SmokeTest(t), burning = async (hours: number) => { if (!t.s?.spec.starts.length) await t.light(); await t.burn(hours); await smoke.stand(); };
  const steps: [string, () => Promise<unknown>][] = [
    ["an hour of fire", async () => { await burning(1); await smoke.compare("1 h", ["light", "now", "finer", "simple", "none"]); }],
    ["watching the lighter smoke", async () => { await burning(1); await smoke.watch("light", 8); }],
    ["watching the smoke as it was", async () => { await burning(1); await smoke.watch("now", 8); }],
    ["watching the simple smoke", async () => { await burning(1); await smoke.watch("simple", 8); }],
    ["six hours of fire", async () => { await burning(6); await smoke.compare("6 h", ["light", "now", "finer", "simple", "none"]); }],
    ["flying", async () => { t.s?.clear(); await smoke.wear("none"); await t.route("flight", v.light ? 0.7 : 1); }],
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
    Object.assign(out, { wrong, simple: v.layer || !t.s ? "" : v.whySimple });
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

function lists(o: Any): Node[] {
  const line = (name: string, value: unknown) => [h("dt", {}, name), h("dd", {}, `${value ?? "?"}`)], f = o.runs?.flight;
  const NAMES: Any = { light: "lighter", now: "as it was", finer: "lighter, sharper", simple: "simple", none: "none" };
  const group = (title: string, value: string, all: Any) => h("dl", {}, ...line(title, value), ...Object.entries(all ?? {}).flatMap(([k, v]) => line(NAMES[k] ?? k, v)));
  return [
    h("p", { className: "small" }, `${o.about.card}, ${o.about.canvas?.join(" x ")}. Milliseconds a picture; 33 is 30 a second.`),
    ...Object.entries(o.kinds ?? {}).map(([when, all]) => group(`Smoke, ${when}`, "", all)),
    group("Watching: usual / slowest 5% / worst", "", o.watched),
    ...Object.entries(o.parts ?? {}).map(([k, all]) => { const [n, u, kind] = k.split(" "); return group(`Parts, ${n} ${u}, ${NAMES[kind]}`, "", all); }),
    h("dl", {}, ...line("Flying: usual / slowest 5% / worst", f ? `${f.usual} / ${f.slowest5} / ${f.worst}` : "?"), ...line("Over 34, 50, 100 ms", f ? `${f.over34}, ${f.over50}, ${f.over100} of ${f.pictures}` : "?"),
      ...line("Held up by", Object.entries(f?.whenLate ?? {}).slice(0, 4).map(([k, v]) => `${k} ${v}`).join(", ") || "nothing"), ...line("Seconds until it moves", o.loaded)),
    ...(o.gone ? [h("p", { className: "small" }, `The new smoke stopped: ${o.gone}.`)] : []),
    ...(o.hid ? [h("p", { className: "small" }, "The page was hidden for a while, so some numbers may be off.")] : []),
    ...(o.wrong ?? []).map((w: string) => h("p", { className: "small" }, `Didn't work: ${w}`)),
  ];
}
