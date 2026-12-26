// The list of animals to go and see, what's said on arriving, and the way on to the next one. Fetched when someone asks for it. finder.css has its look.
import "./finder.css";
import { fill, h } from "../app/dom.ts";
import { momentAt } from "./habitat.ts";
import type { Herd } from "./herd.ts";
import { absent, big, CREDIT, EVERYONE, flies, known, NAMES, recorded, type Anyone } from "./kinds.ts";
import { nextKind } from "./next.ts";
import type { Land } from "./open.ts";
import type { Soarer } from "./soar.ts";
import type { Wild } from "./wild.ts";

/** Kinds they've been to see, kept on this device. */
const SEEN = "canyon.seen";

export class Finder {
  private readonly card = h("section", { className: "choices finder", id: "finder", hidden: true, ariaLabel: "Animals to find" });
  private readonly along = h("div", { className: "along", hidden: true });
  private readonly seen: Set<string>;
  private busy = false;
  private wild: Wild | null = null;
  /** Kinds in the order they were visited, and everyone they've been to: Next goes on to others. */
  private readonly trail: Anyone[] = [];
  private readonly been = new Set<Herd | Soarer>();
  private readonly name = h("p");
  private readonly onward = h("button", { id: "next-animal", className: "primary", onclick: () => void this.next() }, "Next");
  /** Where Next will go, looked up while they're still watching this one. */
  private ahead: { kind: Anyone; got: Promise<Herd | Soarer | null> } | null = null;
  private soon = 0;
  /** Goes up on Done, so a search still going on doesn't take them anywhere. */
  private trip = 0;

  /** @param load gets the animals, which takes a moment longer than the list
   *  @param host what the list opens over, and the button that opens it
   *  @param free whether nothing else has begun meanwhile */
  constructor(private readonly land: Land, private readonly load: () => Promise<Wild>, host: HTMLElement, private readonly button: HTMLButtonElement, private readonly free: () => boolean) {
    let kept = "";
    try { kept = localStorage.getItem(SEEN) ?? ""; } catch { /* some browsers refuse */ }
    this.seen = new Set(kept.split(" "));
    host.closest(".beside")!.before(this.card);
    this.along.append(this.name, this.onward, h("button", { id: "leave-animal", onclick: () => this.leave() }, "Done"));
    document.getElementById("ui")!.append(this.along);
    button.setAttribute("aria-controls", "finder");
    land.view.canvas.addEventListener("pointerdown", () => this.show(false));
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!this.along.hidden) this.leave();
      else if (!this.card.hidden) this.show(false), button.focus();
    });
  }

  show(on = this.card.hidden) {
    if (on) {
      this.draw();
      this.land.say("", 0);
    }
    this.card.hidden = !on;
    this.button.setAttribute("aria-expanded", String(on));
  }
  private draw() {
    const now = momentAt(this.land.date, this.land.meta.center), rows = EVERYONE.map((kind) => ({ kind, why: absent(kind, now) })).sort((a, b) => Number(!!a.why) - Number(!!b.why));
    fill(this.card, h("div", { className: "kinds" }, ...rows.map(({ kind, why }) => h("button", { id: `find-${kind}`, disabled: !!why, onclick: () => void this.go(kind) },
      h("strong", { className: this.seen.has(kind) ? "seen" : "" }, big(NAMES[kind][1])), h("small", {}, why ?? recorded(kind))))), h("p", { className: "small" }, `${CREDIT}. The animals you'll see are made up, in likely places.`));
  }

  /** On to another kind in another place. */
  async next(): Promise<void> {
    // Some days a kind has nowhere to be: go on to the one after.
    for (let i = 0, plan = this.ahead ?? this.plan(); plan && i < 4 && (await this.go(plan.kind, plan.got)); i++) plan = this.plan();
  }
  private plan(): { kind: Anyone; got: Promise<Herd | Soarer | null> } | null {
    const now = momentAt(this.land.date, this.land.meta.center), kind = nextKind(EVERYONE.filter((k) => !absent(k, now)), this.trail, Math.random());
    if (!kind || !this.wild) return null;
    const got = this.wild.find(kind, this.been);
    got.catch(() => {}); // said when they press Next
    return { kind, got };
  }

  /** @returns whether there turned out to be none of them */
  async go(kind: Anyone, coming?: Promise<Herd | Soarer | null>): Promise<boolean> {
    const { land, land: { view } } = this, name = NAMES[kind], trip = this.trip;
    if (this.busy) return false;
    this.show(false);
    clearTimeout(this.soon);
    this.busy = this.onward.disabled = true;
    this.ahead = null;
    const slow = setTimeout(() => land.say(`Looking for ${name[1]}…`, 20), coming ? 700 : 0);
    try {
      const wild = (this.wild = await this.load());
      wild.onLeave = () => { if (!this.busy) this.done(); };
      let got = await (coming ?? wild.find(kind, this.been));
      if (!got && this.been.size) {
        // They've been to all of them: start over.
        this.been.clear();
        got = await wild.find(kind);
      }
      if (!this.free() || trip !== this.trip) return false;
      clearTimeout(slow);
      this.trail.push(kind);
      if (!got) return land.say(`No ${name[1]} on this map today.`), true;
      const one = got, flying = "bird" in one, [x, z] = flying ? [one.x, one.z] : one.home;
      await view.terrain.under(x, z);
      if (!this.free() || trip !== this.trip) return false;
      this.been.add(one);
      if (flying) wild.follow(one);
      else {
        wild.leave(false);
        const { from, to } = wild.stand(one), eye = view.camera.position;
        view.flyTo(eye.clone().set(...from), eye.clone().set(...to), matchMedia("(prefers-reduced-motion: reduce)").matches);
      }
      this.name.textContent = big(name[flying || one.animals.length === 1 ? 0 : 1]);
      this.along.hidden = false;
      document.body.dataset.along = "yes";
      land.say(`${this.who(one, kind)}. A likely place, not a sighting. ${known(kind, ...land.place(x, z))}`, 12);
      this.seen.add(kind);
      try { localStorage.setItem(SEEN, [...this.seen].join(" ").trim()); } catch { /* it's only a tick */ }
      // Get the next one ready once this one has been reached.
      this.soon = window.setTimeout(() => { if (!this.along.hidden) this.ahead = this.plan(); }, 4500);
    } catch (e) {
      console.warn(`no ${name[1]}: ${(e as Error).message}`);
      land.say("The animals didn't load. Try again.");
    } finally {
      clearTimeout(slow);
      this.busy = this.onward.disabled = false;
    }
    return false;
  }
  private who(got: Herd | Soarer, kind: Anyone): string {
    const n = "bird" in got ? 1 : got.animals.length, [one, many] = NAMES[kind];
    return n === 1 ? `${/^[aeiou]/.test(one) ? "An" : "A"} ${one}` : `${big(many)}, ${n} together`;
  }
  /** Enough of this one: back to the first screen, from here or from where they were before the bird. */
  leave() {
    this.trip++;
    if (this.wild?.following) this.wild.leave();
    this.done();
  }
  private done() {
    clearTimeout(this.soon);
    this.ahead = null;
    this.along.hidden = true;
    delete document.body.dataset.along;
  }
}
