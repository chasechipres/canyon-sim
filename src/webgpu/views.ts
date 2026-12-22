/** Where to stand and what to look at: metres east and north of the map's south-west corner, and above the ground. */
export const VIEWS: Record<"Whole fire" | "From the west" | "Up close", readonly [readonly [number, number, number], readonly [number, number, number]]> = {
  "Whole fire": [[1100, -100, 520], [2900, 1700, 60]],
  "From the west": [[2080, 1300, 45], [2600, 1350, 10]],
  "Up close": [[2330, 1420, 10], [2560, 1480, 8]],
};
