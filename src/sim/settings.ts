// Every number in the fire that can be changed: what it does, its normal value, how far it can sensibly go, and
// whether it comes from published work, was set on real fires, or is this project's own estimate.

export interface Setting {
  group: "Spread" | "Wind" | "Dryness" | "Embers" | "Homes" | "Tanks" | "Firefighters";
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  /**
   * "published": from the named work. "fitted": set on the real past fires marked "tune" in replays/. "estimate": made up
   * for this project, so the first place to look when a score is bad.
   */
  basis: "published" | "fitted" | "estimate";
  from: string;
}

const s = (group: Setting["group"], label: string, unit: string, value: number, min: number, max: number, basis: Setting["basis"], from: string): Setting =>
  ({ group, label, unit, value, min, max, basis, from });

export const SETTINGS = {
  spreadRate: s("Spread", "Spread speed", "x", 1, 0.1, 3, "published", "1 is Rothermel's own rate; fire analysts change it to match a fire they can see (Rothermel and Rinehart 1983)"),
  shrubRate: s("Spread", "Spread speed in brush", "x", 0.4, 0.1, 3, "fitted", "Set on 25 real fires here, in Idaho and in Nevada: Rothermel's rate is too fast for their oak and sagebrush. Shrub fuel models only"),
  grassRate: s("Spread", "Spread speed in grass", "x", 1, 0.1, 5, "published", "1 is Rothermel's own rate, which did as well as any on 25 real fires once their crews were in. Grass and grass-shrub fuel models only"),
  timberRate: s("Spread", "Spread speed under trees", "x", 1, 0.1, 3, "published", "1 is Rothermel's own rate. Timber and slash fuel models only"),
  goesOutAfter: s("Spread", "A cell that lights nothing goes out after", "h", 6, 0.5, 48, "estimate", "This project"),
  leafMoisture: s("Spread", "Conifer needle moisture", "%", 100, 60, 200, "published", "100% is the usual assumption (Scott and Reinhardt 2001)"),

  windScale: s("Wind", "Wind speed", "x", 1, 0, 3, "estimate", "1 uses the weather as it comes"),
  windTurn: s("Wind", "Turn the wind by", "degrees", 0, -180, 180, "estimate", "0 uses the weather as it comes; positive is clockwise"),
  gustiness: s("Wind", "How rare full gusts are", "", 2, 0.2, 8, "estimate", "This project: each minute's gust is a random share to this power"),
  gustWander: s("Wind", "How much the wind wanders each minute", "degrees", 8, 0, 45, "estimate", "This project"),
  slopeBreeze: s("Wind", "Upslope and downslope breezes", "x", 1, 0, 3, "estimate", "1 follows the usual fire weather guidance"),

  deadOffset: s("Dryness", "Add to dead fuel moisture", "points", 0, -10, 20, "estimate", "0 uses what the weather gives"),
  herbMoisture: s("Dryness", "Green grass moisture (0: from the weather)", "%", 0, 0, 300, "published", "Time of year in northern Utah when 0, or sooner in a dry spell (Growing Season Index, Jolly and others 2005)"),
  shrubMoisture: s("Dryness", "Live shrub moisture (0: from the weather)", "%", 0, 0, 300, "published", "Time of year when 0, from 9,016 samples of oak and sagebrush (Globe-LFMC 2.0)"),

  emberRate: s("Embers", "Embers thrown", "x", 0.3, 0, 10, "fitted", "Set on real Utah fires, which it changes little; 0 turns them off"),
  emberDistance: s("Embers", "How far they fly", "x", 1, 0.1, 5, "estimate", "This project; the pattern follows Sardoy and others 2008"),
  emberCatch: s("Embers", "Share that start a fire where fuel is dry enough", "", 0.25, 0, 1, "estimate", "This project, on top of Schroeder's 1969 chance"),

  homeHeat: s("Homes", "Flame strength that lights a home in a minute", "kW/m", 6000, 1000, 30000, "estimate", "This project"),
  homeEmbers: s("Homes", "How easily embers light a home", "x", 3.3, 0, 15, "estimate", "This project. Goes with the embers thrown: no test fire here lost homes"),
  homeBurns: s("Homes", "How long a home burns", "min", 75, 10, 300, "estimate", "This project"),
  hardenedEmbers: s("Homes", "Ember exposure left after hardening", "", 0.55, 0, 1, "estimate", "Set against five California fires (Zamanialaei and others 2025)"),
  hardenedFlames: s("Homes", "Flame exposure left after hardening", "", 0.65, 0, 1, "estimate", "As above"),
  clearEdgeEmbers: s("Homes", "Ember exposure left after clearing 5 feet", "", 0.8, 0, 1, "estimate", "As above"),
  clearEdgeFlames: s("Homes", "Flame exposure left after clearing 5 feet", "", 0.8, 0, 1, "estimate", "As above"),

  tankBursts: s("Tanks", "Share of heated tanks that burst", "", 0.3, 0, 1, "estimate", "This project"),

  engines: s("Firefighters", "Fire engines", "", 0, 0, 40, "published", "0 is no response. Three people each; how fast they build line is from NWCG's initial attack table"),
  handCrews: s("Firefighters", "Hand crews of 20", "", 0, 0, 20, "published", "0 is no response. How fast they build line is from Broyles 2011"),
  dozers: s("Firefighters", "Bulldozers", "", 0, 0, 10, "published", "0 is no response. How fast they build line, by fuel and slope, is from NWCG's Type 3 dozer table"),
  aircraft: s("Firefighters", "Airtankers and helicopters", "", 0, 0, 20, "estimate", "0 is no response. This project: each holds about 200 m of edge an hour"),
  firstCrews: s("Firefighters", "First ones arrive after", "min", 15, 0, 720, "published", "The middle of 162 fires over 100 acres around here with both times on record (WFIGS); half fall between 8 and 42 min"),
  allCrews: s("Firefighters", "Everyone is there after another", "h", 5, 0, 24, "published", "The middle of 84 fires of 300 to 4,000 acres around here: their first count of crews came about 5 hours in (SIT-209)"),
  lineSpeed: s("Firefighters", "How fast they build line", "x", 0.4, 0, 3, "fitted", "1 is the published rates. Set on the same 25 fires; on big fires 0.14 to 0.93 has been measured (Holmes and Calkin 2013)"),
} satisfies Record<string, Setting>;

export type SettingName = keyof typeof SETTINGS;
export type Settings = Record<SettingName, number>;

/** The slider's step: about a hundred to a slider, in round numbers, and always able to land on the normal value. */
export function stepOf(s: Setting): number {
  for (let k = Math.ceil(Math.log10(s.max - s.min)); ; k--) {
    for (const step of [5 * 10 ** k, 2 * 10 ** k, 10 ** k]) {
      const at = (s.value - s.min) / step;
      if (step <= (s.max - s.min) / 80 && Math.abs(at - Math.round(at)) < 1e-6) return +step.toPrecision(1);
    }
  }
}

/** Saved changes, keeping only names and values that still make sense. */
export function readSettings(v: unknown): Partial<Settings> {
  return Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {}).filter(([k, x]) => {
    const s: Setting | undefined = Object.hasOwn(SETTINGS, k) ? SETTINGS[k as SettingName] : undefined;
    return s && typeof x === "number" && x >= s.min && x <= s.max && x !== s.value;
  }));
}

/** The normal value of everything, with any changes on top. Refuses names it doesn't know and values out of range. */
export function settle(changes: Partial<Settings> = {}): Settings {
  const out = Object.fromEntries(Object.entries(SETTINGS).map(([k, d]) => [k, d.value])) as Settings;
  for (const [k, v] of Object.entries(changes) as [SettingName, number][]) {
    const d: Setting | undefined = Object.hasOwn(SETTINGS, k) ? SETTINGS[k] : undefined;
    if (!d) throw new Error(`there is no setting called ${k}`);
    if (v === undefined) continue;
    if (!(v >= d.min && v <= d.max)) throw new Error(`${k} must be between ${d.min} and ${d.max}, not ${v}`);
    out[k] = v;
  }
  return out;
}
