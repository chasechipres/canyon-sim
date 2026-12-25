// Buttons that sit over the engines, crews and aircraft on the screen, so they can be found from far away and tapped. Ones of
// a kind that would overlap share a button with their number on it.
import { h } from "../app/dom.ts";
import { CRAFT, type Craft, type Unit } from "./roster.ts";

/** Small side views on a 20 by 14 grid, drawn for this app. */
export const ICONS: Record<Craft, string> = {
  engine: "M1 3h10v7H1zM12 5h4l3 3v2h-7zM3.5 9.5a2 2 0 1 0 .01 0zM14.5 9.5a2 2 0 1 0 .01 0z",
  crew: "M10 1a2 2 0 1 0 .01 0zM7.500 5.500h5l1 4h-1.500l-.5 4.500h-3l-.5-4.500H6.500zM4 3.500a1.500 1.500 0 1 0 .01 0zM2.500 7h3l.5 6h-4zM16 3.500a1.500 1.500 0 1 0 .01 0zM14.500 7h3l.5 6h-4z",
  dozer: "M4 2h5v4h5v3H3V6h1zM2.500 9.500h12a1.800 1.800 0 0 1 0 3.600h-12a1.800 1.800 0 0 1 0-3.600zM17 4h1.500l1 9H17z",
  helicopter: "M2 1h15v1.300H2zM9 2.300h1.300v1.500H9zM7 4h5c3 0 5 2.200 5 4.500H8.500L6.500 6.800 1.500 6 .5 3h1.300l1 1.700zM7 10.500h9v1.200H7z",
  tanker: "M1 2l2 0 2.500 3.500H15c2 0 4 .8 4 1.800S17 9 15 9H11l-4 4H5l2-4H3.500z",
};
export function icon(c: Craft): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 20 14");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[c]);
  svg.append(path);
  return svg;
}

interface Mark {
  el: HTMLButtonElement;
  num: HTMLElement;
  units: Unit[];
  key: string;
}
const ROOM = 30;

export class Marks {
  readonly el = h("div", { className: "marks" });
  private readonly pool = new Map<Craft, Mark[]>();

  constructor(private readonly picked: (units: Unit[]) => void) {}

  /** @param at where each unit is on the screen, in pixels  @param chosen the one being followed, which needs no button */
  draw(at: Map<Unit, [number, number]>, chosen: Unit | null) {
    const groups: { x: number; y: number; units: Unit[] }[] = [];
    for (const [u, [x, y]] of at) {
      if (u === chosen || x < -20 || y < -20 || x > innerWidth + 20 || y > innerHeight + 20) continue;
      const near = groups.find((g) => g.units[0].craft === u.craft && Math.abs(g.x - x) < ROOM && Math.abs(g.y - y) < ROOM);
      if (near) near.units.push(u);
      else groups.push({ x, y, units: [u] });
    }
    const used = new Map<Craft, number>();
    for (const g of groups) {
      const { craft } = g.units[0], k = used.get(craft) ?? 0, list = this.pool.get(craft) ?? [];
      used.set(craft, k + 1);
      this.pool.set(craft, list);
      const mark = (list[k] ??= this.make(craft));
      mark.units = g.units;
      mark.el.hidden = false;
      mark.el.style.transform = `translate(${Math.round(g.x)}px, ${Math.round(g.y)}px)`;
      const key = `${g.units.length} ${g.units[0].name}`;
      if (key === mark.key) continue;
      mark.key = key;
      mark.num.textContent = g.units.length > 1 ? String(g.units.length) : "";
      mark.el.ariaLabel = g.units.length > 1 ? `${g.units.length} ${CRAFT[craft].many.toLowerCase()}. Follow ${g.units[0].name}` : `Follow ${g.units[0].name}`;
    }
    for (const [craft, list] of this.pool) for (let k = used.get(craft) ?? 0; k < list.length; k++) list[k].el.hidden = true;
  }
  private make(craft: Craft): Mark {
    const num = h("b"), el = h("button", { className: `mark ${craft}`, tabIndex: -1 }, icon(craft), num), mark: Mark = { el, num, units: [], key: "" };
    el.onclick = () => this.picked(mark.units);
    this.el.append(el);
    return mark;
  }
}
