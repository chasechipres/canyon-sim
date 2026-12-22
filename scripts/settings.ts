// Writes the list of settings as a page: npm run settings
import { SETTINGS, type Setting } from "../src/sim/settings.ts";

export function page(): string {
  const all = Object.entries(SETTINGS) as [string, Setting][];
  const guesses = all.filter(([, s]) => s.basis === "estimate").length;
  const basis = { published: "Published", fitted: "Set on real fires", estimate: "Estimate" };
  const lines = [
    "# Settings", "",
    "Every number in the fire that can be changed. Written by `npm run settings` from `src/sim/settings.ts`; edit that file, not this one.", "",
    `${guesses} of the ${all.length} are this project's own estimates. Those are the first to doubt.`,
  ];
  for (const group of new Set(all.map(([, s]) => s.group))) {
    lines.push("", `## ${group}`, "", "| Setting | What it does | Normal | Range | Basis |", "| --- | --- | --- | --- | --- |");
    for (const [name, s] of all) {
      if (s.group === group) lines.push(`| \`${name}\` | ${s.label}${s.unit && s.unit !== "x" ? `, ${s.unit}` : ""} | ${s.value}${s.unit === "x" ? "x" : ""} | ${s.min} to ${s.max} | ${basis[s.basis]}. ${s.from} |`);
    }
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1]?.endsWith("settings.ts")) process.stdout.write(page());
