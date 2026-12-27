// Temporary: see snow.mjs. Metres east and north of the region's corner. None of these is within 110 m of a home.
const TRACK = { at: [5470, 3299], to: [0.69, -0.73] }, FOREST = { at: [3585, 3575], to: [0.43, -0.9] }, ROAD = { at: [3860, 2057], to: [-0.67, 0.74] }, SUNWARD = { at: [3040, 3648], to: [-1, -0.09] }, WEST = { at: [3442, 5215], to: [-0.77, -0.63] };
export const SCENES = [
  { name: "wheels-track", sky: ["clear", 14], drive: { ...TRACK, secs: 4.5, look: true, yaw: 0.55, far: 10, pitch: 0.16 } },
  { name: "beams-snow", sky: ["snow", 21], drive: { ...ROAD, secs: 4, top: 11 } },
  { name: "glow-sunward", sky: ["clear", 16.5], drive: { ...SUNWARD, secs: 7, top: 3, look: true, yaw: 0.55, far: 8, pitch: 0.06 } },
  { name: "wheels-behind", sky: ["clear", 14], drive: { ...TRACK, secs: 4.5 } },
  { name: "beams-side", sky: ["snow", 21], drive: { ...ROAD, secs: 6, top: 11, look: true, yaw: -0.8, far: 12, pitch: 0.16 } },
  { name: "glow-west", sky: ["clear", 16.5], drive: { ...SUNWARD, secs: 12, top: 4, look: true, yaw: 1.0, far: 7, pitch: 0.04 } },
  { name: "wheels-lane", sky: ["snow", 15], drive: { ...FOREST, secs: 5 }, fresh: true },
  { name: "beams-rain", sky: ["rain", 21, 150], drive: { ...ROAD, secs: 4, top: 11 } },
  { name: "beams-fog", sky: ["fog", 21, 270], drive: { at: [4672, 1621], to: [-1, 0], secs: 4, top: 11 } },
  { name: "wheels-sunset", sky: ["clear", 16.5], drive: { ...WEST, secs: 5, look: true, yaw: 0, far: 9, pitch: 0.12 }, fresh: true },
  { name: "beams-front", sky: ["snow", 21], drive: { ...ROAD, secs: 4, top: 11, look: true, yaw: 2.5, far: 14, pitch: 0.12 }, fresh: true },
  { name: "wheels-summer", sky: ["clear", 14, 200], drive: { ...TRACK, secs: 4.5 }, only: ["phone"] },
];
export const PACE = { wheels: SCENES[0], beams: SCENES[1], glow: SCENES[2] };
