// Temporary: see snow.mjs. Metres east and north of the region's corner. None of these is within 110 m of a home.
const TRACK = { at: [5470, 3299], to: [0.69, -0.73] }, FOREST = { at: [3585, 3575], to: [0.43, -0.9] }, WANSHIP = { at: [6930, 6365], to: [-0.77, 0.64] }, SUNWARD = { at: [1000, 1040], to: [-0.22, -0.98] }, WEST = { at: [4815, 1612], to: [-0.99, 0.1] };
export const SCENES = [
  { name: "wheels-track", sky: ["clear", 14], drive: { ...TRACK, secs: 4.5, look: true, yaw: 0.55, far: 10, pitch: 0.16 } },
  { name: "beams-snow", sky: ["snow", 21], drive: { ...WANSHIP, secs: 4, top: 11 } },
  { name: "glow-sunward", sky: ["clear", 16.5], drive: { ...SUNWARD, secs: 2.5, top: 5, look: true, yaw: -0.65, far: 8, pitch: 0.06 } },
  { name: "wheels-behind", sky: ["clear", 14], drive: { ...TRACK, secs: 4.5 } },
  { name: "beams-side", sky: ["snow", 21], drive: { ...WANSHIP, secs: 4, top: 11, look: true, yaw: 1.0, far: 13, pitch: 0.2 } },
  { name: "glow-west", sky: ["clear", 16.5], drive: { ...WEST, secs: 2.5, top: 5, look: true, yaw: 0.6, far: 8, pitch: 0.06 } },
  { name: "wheels-lane", sky: ["snow", 15], drive: { ...FOREST, secs: 5 }, fresh: true },
  { name: "beams-rain", sky: ["rain", 21, 150], drive: { ...WANSHIP, secs: 4, top: 11 } },
  { name: "beams-fog", sky: ["fog", 21, 270], drive: { at: [4672, 1621], to: [-1, 0], secs: 4, top: 11 } },
  { name: "wheels-sunset", sky: ["clear", 16.5], drive: { ...WEST, secs: 5, look: true, yaw: 0.5, far: 9, pitch: 0.12 }, fresh: true },
  { name: "beams-front", sky: ["snow", 21], drive: { ...WANSHIP, secs: 4, top: 11, look: true, yaw: 2.5, far: 14, pitch: 0.12 }, fresh: true },
  { name: "wheels-summer", sky: ["clear", 14, 200], drive: { ...TRACK, secs: 4.5 }, only: ["phone"] },
];
export const PACE = { wheels: SCENES[0], beams: SCENES[1], glow: SCENES[2] };
