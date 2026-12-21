// Colours and plain names for the fuel map.
import { fuelModel } from "../fire/fuelModels.ts";

export const FUEL_GROUPS: { name: string; test: (c: number) => boolean; color: [number, number, number] }[] = [
  { name: "Grass", test: (c) => c >= 101 && c <= 109, color: [235, 220, 120] },
  { name: "Grass and shrubs", test: (c) => c >= 121 && c <= 124, color: [190, 205, 95] },
  { name: "Shrubs (oak, sage)", test: (c) => c >= 141 && c <= 149, color: [176, 108, 52] },
  { name: "Timber with understory", test: (c) => c >= 161 && c <= 165, color: [60, 140, 80] },
  { name: "Timber litter", test: (c) => c >= 181 && c <= 189, color: [25, 90, 50] },
  { name: "Slash or blowdown", test: (c) => c >= 201 && c <= 204, color: [120, 60, 120] },
  { name: "Doesn't burn (roads, homes, water, rock)", test: () => true, color: [120, 120, 130] },
];

export function fuelColor(code: number): [number, number, number] {
  const base = FUEL_GROUPS.find((g) => g.test(code))!.color;
  if (code < 100) return code === 98 ? [70, 130, 200] : base;
  // Heavier models in a group are drawn a little darker.
  const k = 1 - ((code % 10) - 1) * 0.06;
  return [Math.round(base[0] * k), Math.round(base[1] * k), Math.round(base[2] * k)];
}

export function fuelName(code: number): string {
  const m = fuelModel(code);
  const label = m.label.replace(/\s*\[\d+\]$/, "").replace(/\s*\([DS]\)$/, "");
  return `${label} (${m.name})`;
}
