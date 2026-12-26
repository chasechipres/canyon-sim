// Which kind of animal Next goes on to: like coming across them, not like reading down a list. No browser or three.js here.
import { flies, type Anyone } from "./kinds.ts";

/** @param out kinds that are about now
 *  @param trail kinds they've been to, the last one last
 *  @param luck 0 to 1 */
export function nextKind(out: readonly Anyone[], trail: readonly Anyone[], luck: number): Anyone | null {
  if (!out.length) return null;
  const last = trail.at(-1), since = (k: Anyone) => { const at = trail.lastIndexOf(k); return at < 0 ? Infinity : trail.length - at; };
  // Those they haven't been to, or not for longest. Never the same twice running, and a bird only now and then: they all fly alike.
  const birds = trail.slice(-2).some(flies), left = out.filter((k) => k !== last), some = left.filter((k) => !(birds && flies(k)));
  const from = (some.length ? some : left.length ? left : [...out]).map((k) => ({ k, since: since(k) })).sort((a, b) => (a.since === b.since ? 0 : b.since - a.since)), fresh = from.filter((o) => o.since === Infinity);
  const pool = fresh.length ? fresh : from.slice(0, Math.max(1, Math.ceil(from.length / 2)));
  return pool[Math.min(pool.length - 1, Math.floor(luck * pool.length))].k;
}
