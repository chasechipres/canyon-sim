// The speed test by itself, for a phone or a computer nobody can plug tools into: add ?speed to the address, or build the
// demo with SPEED=1. It takes about three minutes, then shows its results on one screen, to take a picture of. Nothing is sent.
// It writes down each part as it goes, so when a phone closes the page, opening it again carries on after that part.
import "./page.css";
import { h } from "../app/dom.ts";
import { r1 } from "./clock.ts";
import { SpeedTest, VIEWS } from "./test.ts";
type Any = any; // eslint-disable-line -- see clock.ts

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const ms = (v: Any) => (v ? `${v.all}` : "?");
/** What the sharper switches and parts are called on the page. */
const PARTS = /^(ground and photo|trees|brush|homes|Detail|Film look|smooth|sharpness at 50)/;

/** What's done so far, kept in the browser, so that a page the phone closes can go on where it stopped. */
const KEY = "canyon.speed", OLD = 12 * 3600e3;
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
  const steps: [string, () => Promise<unknown>][] = [
    ["the opening view", async () => { await t.stand(VIEWS.opening); await t.view("opening", PARTS); }],
    ["close to the ground", async () => { await t.stand(VIEWS.ground); await t.view("ground", /^(trees|brush|Detail|sharpness at 50)/); }],
    ["an hour of fire", async () => { await t.light(); out.sim = { h1: Math.round(await t.burn(1)) }; await t.stand(VIEWS.opening); await t.smoke("1 h"); }],
    ["the fire playing", async () => { if (!t.s.spec.starts.length) { await t.light(); await t.burn(1); } await t.stand(VIEWS.opening); await t.play("playing", 8, 60); }],
    ["six hours of fire", async () => { if (!t.s.spec.starts.length) await t.light(); (out.sim ??= {}).h6 = Math.round(await t.burn(6)); await t.stand(VIEWS.opening); await t.smoke("6 h"); }],
    ["firefighters", () => t.crews()],
    ["flying", async () => { t.s.clear(); await t.route("flight", v.light ? 0.5 : 1); }],
  ];
  const save = (ended = false) => keep({ at: Date.now(), begun: n, ended, out, wrong });
  if (done) wrong.push(`the page closed during part ${done}, ${steps[done - 1][0]}. It went on from the next.`);
  // Fuller smoke arrives after the page is ready.
  for (let k = 0; k < 100 && !v.layer && /loading/.test(v.whySimple); k++) await wait(100);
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
    Object.assign(out, { wrong, simple: v.layer ? "" : v.whySimple });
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
  const line = (name: string, value: string) => [h("dt", {}, name), h("dd", {}, value)], V = o.views ?? {}, a = V.opening, g = V.ground, f = o.runs?.flight, p = o.runs?.playing, one = o.smoke?.["1 h"], six = o.smoke?.["6 h"], c = o.crews;
  const costs = (v: Any) => Object.entries(v?.without ?? {}).sort((x: Any, y: Any) => y[1][0] - x[1][0]).flatMap(([k, d]: Any) => line(k, `${d[0]}`));
  const held = Object.values(o.held ?? {}).map((m: Any) => m.shapes + m.pictures + m.surfaces + m.shadows);
  const smoke = (s: Any) => (s ? `${s.fuller ? s.fuller.all : "none here"} / ${ms(s.simple)} / ${ms(s.none)}` : "?");
  return [
    h("p", { className: "small" }, `${o.about.card}, ${o.about.canvas?.join(" x ")}${o.about.light ? ", phone drawing" : ""}. Milliseconds a picture; 33 is 30 a second.`),
    h("dl", {}, ...line("Opening view, everything on", ms(a)), ...costs(a)),
    h("dl", {}, ...line("Close to the ground, everything on", ms(g)), ...costs(g)),
    h("dl", {},
      ...line("Redrawing shadows adds", `${r1((a?.redrawingShadows?.all ?? 0) - (a?.after?.all ?? 0))} / ${r1((g?.redrawingShadows?.all ?? 0) - (g?.after?.all ?? 0))}`),
      ...line("Smoke 1 h: new / simple / none", smoke(one)), ...line("Smoke 6 h: new / simple / none", smoke(six)),
      ...line("Firefighters: with / without", c ? `${ms(c.with)} / ${ms(c.without)}` : "?"), ...line("Drone: heat / plain", c ? `${ms(c.heat)} / ${ms(c.plainFromThere)}` : "?"),
      ...line("Flying: usual / slowest 5% / worst", f ? `${f.usual} / ${f.slowest5} / ${f.worst}` : "?"), ...line("Flying: over 34, 50, 100 ms", f ? `${f.over34}, ${f.over50}, ${f.over100} of ${f.pictures}` : "?"),
      ...line("Held up by", Object.entries(f?.whenLate ?? {}).slice(0, 4).map(([k, v]) => `${k} ${v}`).join(", ") || "nothing"),
      ...line("Fire playing: usual / slowest 5%", p ? `${p.usual} / ${p.slowest5}` : "?"),
      ...line("Working out 1 h / 6 h of fire", o.sim ? `${o.sim.h1} / ${o.sim.h6}` : "?"), ...line("Seconds until it moves", `${o.loaded ?? "?"}`),
      ...line("On the card after each part, MB", held.join(", ") || "?")),
    ...(o.simple ? [h("p", { className: "small" }, `Simple smoke, because ${o.simple}.`)] : []),
    ...(o.hid ? [h("p", { className: "small" }, "The page was hidden for a while, so some numbers may be off.")] : []),
    ...(o.wrong ?? []).map((w: string) => h("p", { className: "small" }, `Didn't work: ${w}`)),
  ];
}
