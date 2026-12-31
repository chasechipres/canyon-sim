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
export const degF = (c: number) => `${Math.round(c * 1.8 + 32)}°F`;
const at = new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", hour: "numeric", minute: "2-digit" });
export const clock = (ms: number) => at.format(ms);
const canyonHour = new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", hour: "numeric", hourCycle: "h23" }); // making one takes far longer than using it
/** The moment a clock hour on a given day (YYYY-MM-DD) happens in the canyon, whichever side of a clock change. */
export function canyonTime(day: string, hour: number): number {
  const guess = Date.parse(`${day}T${String(hour).padStart(2, "0")}:00Z`);
  const shown = Number(canyonHour.format(guess + 7 * 3600e3));
  return guess + (shown === hour ? 7 : 6) * 3600e3;
}
