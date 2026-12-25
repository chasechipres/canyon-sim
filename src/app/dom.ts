// Small helpers for building the page. Text always goes in as text, never as HTML, so notes can't run anything.
type Child = Node | string | null | false | undefined;
type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], "style" | "children">> & { [key: `data-${string}` | `aria-${string}`]: string | undefined; style?: string };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    if (k === "style" || k.includes("-")) el.setAttribute(k, String(v));
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  el.append(...kids.filter((c): c is Node | string => c !== null && c !== false && c !== undefined));
  return el;
}

/** Fill an element afresh. */
export const fill = (el: Element, ...kids: Child[]) => el.replaceChildren(...kids.filter((c): c is Node | string => c !== null && c !== false && c !== undefined));

export const mph = (ms: number) => `${Math.round(ms * 2.237)} mph`;
export const feet = (m: number) => {
  const f = m * 3.281;
  return `${(f >= 100 ? Math.round(f / 10) * 10 : Math.round(f)).toLocaleString()} ft`;
};
export const degF = (c: number) => `${Math.round(c * 1.8 + 32)}°F`;
export const acres = (ha: number) => {
  const a = ha * 2.47105;
  return a > 0 && a < 1 ? "under 1" : Math.round(a).toLocaleString();
};
export const acreText = (ha: number) => `${acres(ha)} ${acres(ha) === "1" || acres(ha) === "under 1" ? "acre" : "acres"}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export function lasted(s: number): string {
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}
const at = new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", hour: "numeric", minute: "2-digit" });
export const clock = (ms: number) => at.format(ms);
