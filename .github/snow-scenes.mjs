// Temporary: see snow.mjs. Metres east and north of the region's corner. None of these is within 110 m of a home.
const TRACK = { at: [5480, 3288], to: [0.69, -0.73] }, FOREST = { at: [3600, 3541], to: [0.43, -0.9] };
export const SCENES = [
  { name: "wheels-track", sky: ["clear", 14], drive: { ...TRACK, secs: 5, look: true, yaw: 0.75, far: 7, pitch: 0.16 } },
  { name: "wheels-behind", sky: ["clear", 14], drive: { ...TRACK, secs: 5 } },
  { name: "wheels-lane", sky: ["clear", 15.5], drive: { ...FOREST, secs: 6, look: true, yaw: -0.8, far: 7, pitch: 0.14 }, fresh: true },
  { name: "wheels-summer", sky: ["clear", 14, 200], drive: { ...TRACK, secs: 5, look: true, yaw: 0.75, far: 7, pitch: 0.16 }, only: ["phone"] },
  { name: "beams-snow", sky: ["snow", 21], drive: { ...FOREST, secs: 4 } },
  { name: "beams-side", sky: ["snow", 21], drive: { ...FOREST, secs: 4, look: true, yaw: 1.0, far: 12, pitch: 0.2 } },
  { name: "beams-front", sky: ["snow", 21], drive: { ...FOREST, secs: 4, look: true, yaw: 2.5, far: 14, pitch: 0.12 }, fresh: true },
  { name: "beams-rain", sky: ["rain", 21, 150], drive: { ...FOREST, secs: 4 }, fresh: true },
  { name: "beams-fog", sky: ["fog", 21, 270], drive: { at: [4672, 1621], to: [-1, 0], secs: 4 }, fresh: true },
  { name: "beams-clear", sky: ["clear", 21], drive: { ...FOREST, secs: 4 }, fresh: true },
  { name: "glow-forest", sky: ["clear", 16.5], stand: { at: [3612, 3530], up: 1.3, to: [3604, 3523], tup: 0.5 } },
  { name: "glow-moose", sky: ["clear", 16.5], stand: { at: [3983, 5063], up: 1.3, to: [3975, 5056], tup: 0.5 } },
  { name: "glow-hawk", sky: ["clear", 16.5], stand: { at: [1999, 2380], up: 1.3, to: [1991, 2373], tup: 0.5 } },
];
export const PACE = {
  wheels: SCENES[0],
  beams: SCENES[4],
  glow: SCENES[10],
};
