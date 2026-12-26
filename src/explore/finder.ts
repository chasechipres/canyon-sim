// The list of animals to go and see, and what's said on arriving. Fetched when someone asks for it. finder.css has its look.
import "./finder.css";
import { fill, h } from "../app/dom.ts";
import { momentAt } from "./habitat.ts";
import type { Herd } from "./herd.ts";
import { absent, big, CREDIT, EVERYONE, flies, known, NAMES, recorded, type Anyone } from "./kinds.ts";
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

  /** @param load gets the animals, which takes a moment longer than the list
   *  @param host what the list opens over, and the button that opens it
   *  @param free whether nothing else has begun meanwhile */
  constructor(private readonly land: Land, private readonly load: () => Promise<Wild>, host: HTMLElement, private readonly button: HTMLButtonElement, private readonly free: () => boolean) {
    let kept = "";
    try { kept = localStorage.getItem(SEEN) ?? ""; } catch { /* some browsers refuse */ }
    this.seen = new Set(kept.split(" "));
    host.closest(".beside")!.before(this.card);
    document.getElementById("ui")!.append(this.along);
    button.setAttribute("aria-controls", "finder");
    land.view.canvas.addEventListener("pointerdown", () => this.show(false));
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (this.wild?.following) this.wild.leave();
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

  async go(kind: Anyone): Promise<void> {
    const { land, land: { view } } = this, name = NAMES[kind];
    if (this.busy) return;
    this.show(false);
    this.busy = true;
    land.say(`Looking for ${name[1]}…`, 20);
    try {
      const wild = (this.wild = await this.load());
      wild.onLeave = () => this.fly(null);
      const got = await wild.find(kind);
      if (!this.free()) return;
      if (!got) return land.say(`No ${name[1]} on this map today.`);
      const flying = "bird" in got, [x, z] = flying ? [got.x, got.z] : got.home;
      await view.terrain.under(x, z);
      if (!this.free()) return;
      if (flying) {
        wild.follow(got);
        this.fly(got);
      } else {
        const { from, to } = wild.stand(got), eye = view.camera.position;
        view.flyTo(eye.clone().set(...from), eye.clone().set(...to), matchMedia("(prefers-reduced-motion: reduce)").matches);
      }
      land.say(`${this.who(got, kind)}. A likely place, not a sighting. ${known(kind, ...land.place(x, z))}`, 12);
      this.seen.add(kind);
      try { localStorage.setItem(SEEN, [...this.seen].join(" ").trim()); } catch { /* it's only a tick */ }
    } catch (e) {
      console.warn(`no ${name[1]}: ${(e as Error).message}`);
      land.say("The animals didn't load. Try again.");
    } finally {
      this.busy = false;
    }
  }
  private who(got: Herd | Soarer, kind: Anyone): string {
    const n = "bird" in got ? 1 : got.animals.length, [one, many] = NAMES[kind];
    return n === 1 ? `${/^[aeiou]/.test(one) ? "An" : "A"} ${one}` : `${big(many)}, ${n} together`;
  }
  private fly(b: Soarer | null) {
    this.along.hidden = !b;
    if (b) {
      document.body.dataset.along = "yes";
      fill(this.along, h("p", {}, `Flying with ${this.who(b, b.bird.kind).toLowerCase()}`), h("button", { id: "leave-bird", onclick: () => this.wild?.leave() }, "Stop"));
    } else delete document.body.dataset.along;
  }
}
