// Which kinds of animal someone has been to see or driven past, kept on this device only.
const KEY = "canyon.seen";
let kinds: Set<string> | null = null;

export function seen(): ReadonlySet<string> {
  if (!kinds) {
    let kept = "";
    try { kept = localStorage.getItem(KEY) ?? ""; } catch { /* some browsers refuse */ }
    kinds = new Set(kept.split(" ").filter(Boolean));
  }
  return kinds;
}
export function mark(kind: string) {
  if (seen().has(kind)) return;
  kinds!.add(kind);
  try { localStorage.setItem(KEY, [...kinds!].join(" ")); } catch { /* it's only a tick */ }
}
