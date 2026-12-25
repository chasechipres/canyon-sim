// Ready-made ways to protect the canyon's homes, to compare with each other and with your own plan.
import { AS_IS, MOWED, THINNED, copyPlan, defend, emptyPlan, type Base, type Plan } from "../map/scenario.ts";

export interface Strategy {
  id: string;
  label: string;
  what: string;
  build: (base: Base) => Plan;
}

const homes = (base: Base) => base.structures.flatMap((s, k) => (s.kind === "home" ? [k] : []));

/** Thin a strip on both sides of every road, mowed right beside it. Keeps roads usable and gives crews a line to hold. */
export function roadsideBreaks(base: Base, plan: Plan, width = 30) {
  const { n, rows, cell } = base.info, R = Math.round(width / cell);
  base.roads.forEach((road, i) => {
    if (!road) return;
    const c0 = i % n, r0 = (i / n) | 0;
    for (let r = Math.max(0, r0 - R); r <= Math.min(rows - 1, r0 + R); r++) {
      for (let c = Math.max(0, c0 - R); c <= Math.min(n - 1, c0 + R); c++) {
        const d = Math.hypot(c - c0, r - r0), j = r * n + c;
        if (d > R || base.roads[j]) continue;
        if (d <= 1) plan.land[j] = MOWED;
        else if (plan.land[j] === AS_IS) plan.land[j] = THINNED;
      }
    }
  });
}

const start = (base: Base) => emptyPlan(base.info.n * base.info.rows);

export const STRATEGIES: Strategy[] = [
  { id: "nothing", label: "As things are", what: "No protection work", build: start },
  {
    id: "edge", label: "Clear the first 5 feet", what: "Nothing that burns within 5 ft of the walls: no mulch, shrubs, firewood or door mats",
    build: (b) => { const p = start(b); homes(b).forEach((k) => p.clearEdge.add(k)); return p; },
  },
  {
    id: "harden", label: "Harden homes", what: "Class A roofs, ember-proof vents, boxed-in eaves",
    build: (b) => { const p = start(b); homes(b).forEach((k) => p.hardened.add(k)); return p; },
  },
  {
    id: "space", label: "Defensible space", what: "First 5 ft clear, mowed to 30 ft, thinned to 100 ft",
    build: (b) => { const p = start(b); homes(b).forEach((k) => { p.clearEdge.add(k); defend(b.info, p, b.structures[k]); }); return p; },
  },
  {
    id: "roads", label: "Fuel breaks along roads", what: "Brush thinned 100 ft back from both sides of every road",
    build: (b) => { const p = start(b); roadsideBreaks(b, p); return p; },
  },
  {
    id: "all", label: "Everything together", what: "Hardened homes, defensible space and fuel breaks along roads",
    build: (b) => {
      const p = start(b);
      homes(b).forEach((k) => { p.clearEdge.add(k); p.hardened.add(k); defend(b.info, p, b.structures[k]); });
      roadsideBreaks(b, p);
      return p;
    },
  },
];

export interface PlanSize {
  homesHardened: number;
  homesCleared: number;
  acres: number;
}

/** How much work a plan is. */
export function planSize(base: Base, plan: Plan): PlanSize {
  let cells = 0;
  plan.land.forEach((v, i) => (cells += v !== AS_IS && !base.roads[i] ? 1 : 0));
  return { homesHardened: plan.hardened.size, homesCleared: plan.clearEdge.size, acres: (cells * base.info.cell ** 2) / 4046.86 };
}

/** Two plans at once, the stronger ground work winning. */
export function combine(a: Plan, b: Plan): Plan {
  const rank = [0, 3, 1, 2], p = copyPlan(a); // as is, cleared, thinned, mowed
  b.land.forEach((v, i) => { if (rank[v] > rank[p.land[i]]) p.land[i] = v; });
  b.hardened.forEach((k) => p.hardened.add(k));
  b.clearEdge.forEach((k) => p.clearEdge.add(k));
  return p;
}
