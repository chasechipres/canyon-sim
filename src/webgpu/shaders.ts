// The smoke and flames, in WGSL. Smoke is air that's really pushed around: a grid of wind, heat and smoke over the fire,
// moved a step at a time. Each `Kernel` lists its textures in order; smoke3d.ts turns the list into bindings 2, 3, 4...

export interface Kernel {
  /** name: kind. t/u = read (t can be blended between texels), s = write; then 2 or 3 for flat or solid; then format. */
  io: Record<string, "t2" | "t3" | "u2" | "u3" | "s2" | "s3" | "s3r">;
  group: [number, number, number];
  code: string;
}

export const COMMON = /* wgsl */ `
struct U {
  org: vec3f, cell: f32,          // north-west bottom corner of the box, m, and the side of a cell
  dim: vec3f, dt: f32,            // cells, and seconds of air time this step
  toSun: vec3f, air: f32,         // seconds of air time so far
  sun: vec3f, now: f32,           // seconds into the fire
  sky: vec3f, calm: f32,          // how strongly still air above holds smoke down, K per m
  bounce: vec3f, mixed: f32,      // height where that begins, m above the box floor
  aloft: vec2f, gust: f32, look: f32, // wind high up, m/s; gustiness; seconds for flicker
  eye: vec3f, steps: f32,
  toWorld: mat4x4f,               // from the screen
  fwd: vec3f, far: f32,           // packed depth is view distance over this
  haze: vec3f, hazeK: f32,
  swirl: f32, since: f32, spare0: f32, spare1: f32, // since: seconds of air time after the last step
  moved: vec4f,                   // an old box in this one's cells: where it starts, and the size of ours in its cells
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var smp: sampler;
const PI = 3.14159265;

/** A random number for each whole-numbered place (PCG, Jarzynski and Olano 2020). */
fn hash3(p: vec3f) -> f32 {
  var v = vec3u(vec3i(floor(p))) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> vec3u(16u); v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return f32((v.x ^ v.z) >> 8u) / 16777216.0;
}
fn vnoise(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3f(1, 0, 0)), w.x), mix(hash3(i + vec3f(0, 1, 0)), hash3(i + vec3f(1, 1, 0)), w.x), w.y),
             mix(mix(hash3(i + vec3f(0, 0, 1)), hash3(i + vec3f(1, 0, 1)), w.x), mix(hash3(i + vec3f(0, 1, 1)), hash3(i + vec3f(1, 1, 1)), w.x), w.y), w.z);
}
fn inside(p: vec3i) -> bool { return all(p >= vec3i(0)) && all(p < vec3i(u.dim)); }
/** Extinction of light per metre for smoke in mg/m3: fresh wood smoke blocks about 4.5 m2 per gram. */
const BLOCKS = 0.0045;
`;

/** Speeds sit on cell faces: x on the west face, y on the bottom, z on the north. p is in cells. */
const FLOW = /* wgsl */ `
fn flow(p: vec3f) -> vec3f {
  let d = u.dim;
  return vec3f(textureSampleLevel(vel, smp, (p + vec3f(0.5, 0, 0)) / d, 0).x, textureSampleLevel(vel, smp, (p + vec3f(0, 0.5, 0)) / d, 0).y, textureSampleLevel(vel, smp, (p + vec3f(0, 0, 0.5)) / d, 0).z);
}
fn back(p: vec3f, dt: f32) -> vec3f {
  let k = dt / u.cell;
  return p - k * flow(p - 0.5 * k * flow(p));
}
`;
/** ground: height above the box floor in cells, slope east, slope south, and the highest ground in or beside the column. */
const SOLID = /* wgsl */ `
fn solid(c: vec3i) -> bool {
  if (c.y < 0) { return true; }
  let q = clamp(c, vec3i(0), vec3i(u.dim) - 1);
  return f32(c.y) + 0.5 < textureLoad(ground, q.xz, 0).x;
}
/** No ground here or on any side, which is nearly everywhere: worth knowing before asking six times. */
fn open_(c: vec3i) -> bool { return f32(c.y) - 0.5 > textureLoad(ground, c.xz, 0).w; }
`;
const AMBIENT = /* wgsl */ `
/** The simulation's own solved wind, bent to follow the ground, with gusts drifting through it. */
fn ambient(p: vec3f) -> vec3f {
  let uv = p.xz / u.dim.xz;
  let g = textureSampleLevel(ground, smp, uv, 0).xyz;
  let near = textureSampleLevel(wind, smp, uv, 0).xy;
  let above = max(0.0, (p.y - g.x) * u.cell);
  let free = min(1.0, above / 300.0);
  var h = mix(near, u.aloft, free) * (1.0 + 0.5 * free);
  let w = p * u.cell;
  let q = vec3f(w.x - u.aloft.x * u.air, w.y * 1.5, w.z - u.aloft.y * u.air) / 420.0 + vec3f(0.0, u.air / 140.0, 0.0);
  let s = vec2f(vnoise(q) - 0.5, vnoise(q + 57.3) - 0.5) * 2.0;
  h += (h * s.x + vec2f(-h.y, h.x) * s.y * 0.8) * u.gust;
  return vec3f(h.x, dot(h, g.yz) * exp(-above / 260.0), h.y);
}
`;

export const KERNELS: Record<string, Kernel> = {
  // Start with the wind already blowing everywhere.
  begin: { io: { ground: "t2", wind: "t2", outVel: "s3", outAir: "s3" }, group: [4, 4, 4], code: AMBIENT + /* wgsl */ `
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3f(id);
  textureStore(outVel, id, vec4f(ambient(p + vec3f(0, 0.5, 0.5)).x, ambient(p + vec3f(0.5, 0, 0.5)).y, ambient(p + vec3f(0.5, 0.5, 0)).z, 0));
  textureStore(outAir, id, vec4f(0));
}` },

  spin: { io: { vel: "u3", outSpin: "s3" }, group: [4, 4, 4], code: /* wgsl */ `
fn mid(c: vec3i) -> vec3f {
  let q = clamp(c, vec3i(0), vec3i(u.dim) - 1); let e = min(q + 1, vec3i(u.dim) - 1);
  let a = textureLoad(vel, q, 0).xyz;
  return 0.5 * (a + vec3f(textureLoad(vel, vec3i(e.x, q.y, q.z), 0).x, textureLoad(vel, vec3i(q.x, e.y, q.z), 0).y, textureLoad(vel, vec3i(q.x, q.y, e.z), 0).z));
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id);
  let dx = mid(c + vec3i(1, 0, 0)) - mid(c - vec3i(1, 0, 0)); let dy = mid(c + vec3i(0, 1, 0)) - mid(c - vec3i(0, 1, 0)); let dz = mid(c + vec3i(0, 0, 1)) - mid(c - vec3i(0, 0, 1));
  let w = 0.5 * vec3f(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x);
  textureStore(outSpin, id, vec4f(w, length(w)));
}` },

  // Carry the wind along with itself, then add what pushes it: hot air rising, eddies, and the wind around the box.
  push: { io: { vel: "t3", air: "t3", spin: "t3", ground: "t2", wind: "t2", outVel: "s3" }, group: [4, 4, 4], code: FLOW + SOLID + AMBIENT + /* wgsl */ `
fn eddy(p: vec3f) -> vec3f {
  let d = u.dim; let e = 1.0;
  let m = vec3f(textureSampleLevel(spin, smp, (p + vec3f(e, 0, 0)) / d, 0).w - textureSampleLevel(spin, smp, (p - vec3f(e, 0, 0)) / d, 0).w,
    textureSampleLevel(spin, smp, (p + vec3f(0, e, 0)) / d, 0).w - textureSampleLevel(spin, smp, (p - vec3f(0, e, 0)) / d, 0).w,
    textureSampleLevel(spin, smp, (p + vec3f(0, 0, e)) / d, 0).w - textureSampleLevel(spin, smp, (p - vec3f(0, 0, e)) / d, 0).w);
  return cross(m / (length(m) + 1e-4), textureSampleLevel(spin, smp, p / d, 0).xyz) * u.swirl / u.cell;
}
fn one(p: vec3f, k: u32) -> f32 {
  let src = back(p, u.dt);
  var v = flow(src)[k];
  let warm = textureSampleLevel(air, smp, p / u.dim, 0).y;
  if (k == 1u) { v += 9.8 * warm / 300.0 * u.dt; }
  v += eddy(p)[k] * u.dt;
  // Near the sides and the top the air is held to the wind outside; away from the plume it drifts back to it.
  let edge = min(min(min(p.x, u.dim.x - p.x), min(p.z, u.dim.z - p.z)), u.dim.y - p.y);
  let hold = mix(1.0 / 2.0, 1.0 / 300.0, smoothstep(1.0, 9.0, edge)) * mix(1.0, 0.25, clamp(warm * 0.5, 0.0, 1.0));
  let want = ambient(p)[k];
  return want + (v - want) * exp(-hold * u.dt);
}
/** The same for a phone: where the air came from, its eddies and the wind outside are looked up once a cell, not once a face. */
fn all_(p: vec3f) -> vec3f {
  let d = u.dim; let src = back(p, u.dt);
  // Each face moves as its cell's middle does, so one look between the texels gives all three.
  var v = textureSampleLevel(vel, smp, src / d, 0).xyz;
  let warm = textureSampleLevel(air, smp, p / d, 0).y; let below = textureSampleLevel(air, smp, (p - vec3f(0, 0.5, 0)) / d, 0).y;
  v.y += 9.8 * below / 300.0 * u.dt;
  v += eddy(p) * u.dt;
  let edge = min(min(min(p.x, d.x - p.x), min(p.z, d.z - p.z)), d.y - p.y);
  let hold = mix(1.0 / 2.0, 1.0 / 300.0, smoothstep(1.0, 9.0, edge)) * mix(1.0, 0.25, clamp(warm * 0.5, 0.0, 1.0));
  let want = ambient(p);
  return want + (v - want) * exp(-hold * u.dt);
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id); let p = vec3f(id);
  var v: vec3f;
  if (thin && u.spare0 > 0.5) { v = all_(p + 0.5); } else { v = vec3f(one(p + vec3f(0, 0.5, 0.5), 0u), one(p + vec3f(0.5, 0, 0.5), 1u), one(p + vec3f(0.5, 0.5, 0), 2u)); }
  let here = solid(c);
  if (here || solid(c - vec3i(1, 0, 0))) { v.x = 0.0; }
  if (here || solid(c - vec3i(0, 1, 0))) { v.y = 0.0; }
  if (here || solid(c - vec3i(0, 0, 1))) { v.z = 0.0; }
  textureStore(outVel, id, vec4f(clamp(v, vec3f(-45), vec3f(45)), 0));
}` },

  // Air doesn't pile up: find the pressure that evens it out, then let it push.
  gather: { io: { vel: "u3", outDiv: "s3r" }, group: [4, 4, 4], code: /* wgsl */ `
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id); let e = min(c + 1, vec3i(u.dim) - 1);
  let a = textureLoad(vel, c, 0).xyz;
  let d = textureLoad(vel, vec3i(e.x, c.y, c.z), 0).x - a.x + textureLoad(vel, vec3i(c.x, e.y, c.z), 0).y - a.y + textureLoad(vel, vec3i(c.x, c.y, e.z), 0).z - a.z;
  textureStore(outDiv, id, vec4f(d, 0, 0, 0));
}` },
  press: { io: { prs: "u3", div: "u3", ground: "u2", outPrs: "s3r" }, group: [4, 4, 4], code: SOLID + /* wgsl */ `
fn at(c: vec3i, mine: f32) -> f32 {
  if (solid(c)) { return mine; }
  if (!inside(c)) { return 0.0; }
  return textureLoad(prs, c, 0).x;
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id); let d = textureLoad(div, c, 0).x;
  if (open_(c) && all(c > vec3i(0)) && all(c < vec3i(u.dim) - 1)) {
    let t = textureLoad(prs, c + vec3i(1, 0, 0), 0).x + textureLoad(prs, c - vec3i(1, 0, 0), 0).x + textureLoad(prs, c + vec3i(0, 1, 0), 0).x + textureLoad(prs, c - vec3i(0, 1, 0), 0).x + textureLoad(prs, c + vec3i(0, 0, 1), 0).x + textureLoad(prs, c - vec3i(0, 0, 1), 0).x;
    textureStore(outPrs, id, vec4f((t - d) / 6.0, 0, 0, 0));
    return;
  }
  let m = textureLoad(prs, c, 0).x;
  let s = at(c + vec3i(1, 0, 0), m) + at(c - vec3i(1, 0, 0), m) + at(c + vec3i(0, 1, 0), m) + at(c - vec3i(0, 1, 0), m) + at(c + vec3i(0, 0, 1), m) + at(c - vec3i(0, 0, 1), m);
  textureStore(outPrs, id, vec4f(select((s - d) / 6.0, 0.0, solid(c)), 0, 0, 0));
}` },
  even: { io: { vel: "u3", prs: "u3", ground: "u2", outVel: "s3" }, group: [4, 4, 4], code: SOLID + /* wgsl */ `
fn pull(c: vec3i, d: vec3i, m: f32) -> f32 {
  let b = c - d;
  return m - select(textureLoad(prs, max(b, vec3i(0)), 0).x, 0.0, !inside(b));
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id); let m = textureLoad(prs, c, 0).x; var v = textureLoad(vel, c, 0).xyz;
  if (open_(c)) { textureStore(outVel, id, vec4f(v - vec3f(pull(c, vec3i(1, 0, 0), m), pull(c, vec3i(0, 1, 0), m), pull(c, vec3i(0, 0, 1), m)), 0)); return; }
  let here = solid(c);
  if (here || solid(c - vec3i(1, 0, 0))) { v.x = 0.0; } else { v.x -= pull(c, vec3i(1, 0, 0), m); }
  if (here || solid(c - vec3i(0, 1, 0))) { v.y = 0.0; } else { v.y -= pull(c, vec3i(0, 1, 0), m); }
  if (here || solid(c - vec3i(0, 0, 1))) { v.z = 0.0; } else { v.z -= pull(c, vec3i(0, 0, 1), m); }
  textureStore(outVel, id, vec4f(v, 0));
}` },

  // Carry smoke and heat. air: smoke mg/m3, warmth K, soot mg/m3, freshness 0..1.
  carry: { io: { vel: "t3", air: "t3", outAir: "s3" }, group: [4, 4, 4], code: FLOW + /* wgsl */ `
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  textureStore(outAir, id, textureSampleLevel(air, smp, back(vec3f(id) + 0.5, u.dt) / u.dim, 0));
}` },
  // Do it again backwards to see how much was blurred away, and put that back (MacCormack). Then add what the fire gives off.
  settle: { io: { vel: "t3", air: "t3", moved: "t3", ground: "u2", source: "u2", outAir: "s3" }, group: [4, 4, 4], code: FLOW + SOLID + /* wgsl */ `
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id); let p = vec3f(id) + 0.5; let d = u.dim;
  if (solid(c)) { textureStore(outAir, id, vec4f(0)); return; }
  let src = back(p, u.dt);
  let again = textureSampleLevel(moved, smp, back(p, -u.dt) / d, 0);
  var a = textureLoad(moved, c, 0) + 0.5 * (textureLoad(air, c, 0) - again);
  let b = vec3i(floor(src - 0.5)); var lo = vec4f(1e9); var hi = vec4f(-1e9);
  for (var k = 0; k < 8; k++) {
    let v = textureLoad(air, clamp(b + vec3i(k & 1, (k >> 1) & 1, k >> 2), vec3i(0), vec3i(d) - 1), 0);
    lo = min(lo, v); hi = max(hi, v);
  }
  a = clamp(a, lo, hi);
  // source: warming K/s, smoke and soot mg/m3/s, if all went into one cell; and flame height in cells.
  let s = textureLoad(source, c.xz, 0); let g = textureLoad(ground, c.xz, 0).x; let first = ceil(g - 0.5); let tall = max(1.0, s.w);
  // Hot air has already begun to rise by the end of a step, so spread what one step adds over that height. Heat comes from
  // the whole flame; smoke forms at its tip.
  let rise = 12.0 * u.dt / u.cell; let y = f32(c.y) - first;
  let share = clamp(tall + rise - y, 0.0, 1.0) * step(0.0, y) / (tall + rise);
  let tip = clamp(tall + rise - y, 0.0, 1.0) * clamp(y + 1.0 - (tall - 1.0), 0.0, 1.0) * step(0.0, y) / (1.0 + rise);
  a += vec4f(s.y * tip, s.x * share, s.z * tip, 0) * u.dt;
  if (s.x * share > 0.0) { a.w = 1.0; }
  let high = f32(c.y) + 0.5 - g;
  a.y -= textureSampleLevel(vel, smp, p / d, 0).y * u.calm * smoothstep(0.8, 1.2, (f32(c.y) * u.cell) / u.mixed) * u.dt;
  a.y *= exp(-u.dt / 500.0);
  a.w *= exp(-u.dt / 45.0);
  a.z *= exp(-u.dt / 100.0); // dark smoke turns pale as it ages
  let edge = min(min(min(p.x, d.x - p.x), min(p.z, d.z - p.z)), d.y - p.y);
  a = vec4f(a.xyz * mix(exp(-u.dt / 12.0), exp(-u.dt / 5000.0), smoothstep(0.0, 8.0, edge)), a.w);
  textureStore(outAir, id, vec4f(clamp(a.x, 0.0, 4000.0), clamp(a.y, -20.0, 900.0), clamp(a.z, 0.0, 4000.0), clamp(a.w, 0.0, 1.0)));
}` },

  // Half as fine: how much smoke lies toward the sun and toward the sky, and the thickest smoke nearby.
  shade: { io: { air: "t3", ground: "t2", outShade: "s3" }, group: [4, 4, 4], code: /* wgsl */ `
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + 0.5) * 2.0;
  var thick = textureSampleLevel(air, smp, p / u.dim, 0).x;
  for (var k = 0; k < 8; k++) { thick = max(thick, textureSampleLevel(air, smp, (p + (vec3f(vec3i(k & 1, (k >> 1) & 1, k >> 2)) * 2.0 - 1.0) * 1.5) / u.dim, 0).x); }
  var sun = 0.0; var step = 1.0; var q = p + u.toSun * 0.5;
  for (var k = 0; k < 16; k++) {
    if (any(q < vec3f(0)) || any(q > u.dim)) { break; }
    sun += textureSampleLevel(air, smp, q / u.dim, 0).x * step; q += u.toSun * step; step *= 1.2;
  }
  var up = 0.0; step = 1.4; q = p;
  for (var k = 0; k < 6; k++) {
    q += vec3f(0.25, 1.0, 0.15) * step * vec3f(select(-1.0, 1.0, (k & 1) == 0), 1.0, select(-1.0, 1.0, (k & 2) == 0));
    if (q.y > u.dim.y) { break; }
    up += textureSampleLevel(air, smp, q / u.dim, 0).x * step; step *= 1.6;
  }
  textureStore(outShade, id, vec4f(sun * u.cell * BLOCKS, up * u.cell * BLOCKS, thick, 0));
}` },
  // Coarser still: the thickest smoke in each block of eight cells, so a line of sight can jump over empty ones.
  blocks: { io: { shade: "u3", outBlocks: "s3" }, group: [4, 4, 4], code: /* wgsl */ `
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let top = vec3i(u.dim) / 2 - 1; var most = 0.0;
  for (var k = 0; k < 64; k++) { most = max(most, textureLoad(shade, min(vec3i(id) * 4 + vec3i(k & 3, (k >> 2) & 3, k >> 4), top), 0).z); }
  textureStore(outBlocks, id, vec4f(most, 0, 0, 1));
}` },
  // The box has to move or grow with the fire: carry over the air both have, and start the rest with the wind.
  shift: { io: { vel: "t3", air: "t3", ground: "t2", wind: "t2", outVel: "s3", outAir: "s3" }, group: [4, 4, 4], code: FLOW + AMBIENT + /* wgsl */ `
fn one(p: vec3f, k: u32) -> f32 {
  let q = p * u.moved.w + u.moved.xyz;
  return select(ambient(p)[k], flow(q)[k], all(q > vec3f(0.5)) && all(q < u.dim - 0.5));
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3f(id); let q = (p + 0.5) * u.moved.w + u.moved.xyz;
  textureStore(outVel, id, vec4f(one(p + vec3f(0, 0.5, 0.5), 0u), one(p + vec3f(0.5, 0, 0.5), 1u), one(p + vec3f(0.5, 0.5, 0), 2u), 0));
  textureStore(outAir, id, select(vec4f(0), textureSampleLevel(air, smp, q / u.dim, 0), all(q > vec3f(0)) && all(q < u.dim)));
}` },
  // Firelight, spreading cell by cell and soaked up by smoke.
  glow: { io: { glow: "t3", shade: "u3", ground: "t2", source: "t2", outGlow: "s3" }, group: [4, 4, 4], code: /* wgsl */ `
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id); let top = vec3i(u.dim) / 2 - 1; let p = (vec3f(id) + 0.5) * 2.0; let uv = p.xz / u.dim.xz;
  let g = textureSampleLevel(ground, smp, uv, 0).x; let s = textureSampleLevel(source, smp, uv, 0);
  var sum = vec3f(0);
  for (var k = 0; k < 3; k++) { var d = vec3i(0); d[k] = 1;
    sum += textureLoad(glow, min(c + d, top), 0).xyz + textureLoad(glow, max(c - d, vec3i(0)), 0).xyz; }
  let near = clamp(1.0 - abs(p.y - g - s.w * 0.5) / (1.2 + s.w * 0.5), 0.0, 1.0);
  let out = sum / 6.0 * 0.86 * exp(-textureLoad(shade, c, 0).z * BLOCKS * u.cell * 0.12) + vec3f(1.0, 0.36, 0.09) * near * s.x * u.cell * 0.010;
  textureStore(outGlow, id, vec4f(min(out, vec3f(60)), 1));
}` },

  // A small block of soft lumps that repeats, for detail finer than the grid.
  lumps: { io: { outLumps: "s3" }, group: [4, 4, 4], code: /* wgsl */ `
fn h(p: vec3f, n: f32) -> vec3f { let q = p - n * floor(p / n); return vec3f(hash3(q + 0.5), hash3(q + 71.5), hash3(q + 143.5)); }
fn worley(p: vec3f, n: f32) -> f32 {
  let i = floor(p); let f = p - i; var m = 9.0;
  for (var k = 0; k < 27; k++) { let o = vec3f(vec3i(k % 3, (k / 3) % 3, k / 9)) - 1.0; let d = o + h(i + o, n) - f; m = min(m, dot(d, d)); }
  return 1.0 - clamp(sqrt(m), 0.0, 1.0);
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + 0.5) / 64.0;
  let a = worley(p * 4.0, 4.0); let b = worley(p * 8.0, 8.0); let c = worley(p * 16.0, 16.0);
  textureStore(outLumps, id, vec4f(a * 0.6 + b * 0.27 + c * 0.13, b * 0.65 + c * 0.35, c, 1));
}` },

  // Flames: a thin ragged sheet standing on the line where the ground is catching now, leaning with wind and slope.
  flames: { io: { depth: "u2", high: "t2", lit: "u2", look: "u2", roofs: "t2", wind: "t2", source: "u2", outFlame: "s2", outAt: "s2" }, group: [8, 8, 1], code: /* wgsl */ `
/** Noise on a flat map that slowly changes, for half the work of the solid kind. A phone uses it where only patches are wanted. */
fn patches(p: vec2f, t: f32) -> f32 {
  if (!thin) { return vnoise(vec3f(p, t)); }
  let q = p + vec2f(0.7, 0.4) * t; let i = floor(q); let f = fract(q); let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash3(vec3f(i, 0)), hash3(vec3f(i + vec2f(1, 0), 0)), w.x), mix(hash3(vec3f(i + vec2f(0, 1), 0)), hash3(vec3f(i + 1.0, 0)), w.x), w.y);
}
/** How far the wind's small swirls push a flame aside at this spot, -0.5 to 0.5 each way. */
fn sway(p: vec2f) -> vec2f {
  if (!thin) { return vec2f(vnoise(vec3f(p * 0.05, u.look * 0.5)), vnoise(vec3f(p.yx * 0.05 + 31.0, u.look * 0.5))) - 0.5; }
  let t = u.look * 1.1; let q = p * 0.13;
  return 0.25 * vec2f(sin(q.x + 0.7 * q.y + t) + 0.6 * sin(1.7 * q.y - 0.4 * q.x - 1.3 * t), sin(q.y - 0.6 * q.x + 1.2 * t) + 0.6 * sin(1.6 * q.x + 0.5 * q.y - t));
}
fn groundAt(xz: vec2f) -> f32 { let h = textureSampleLevel(high, smp, (xz - u.org.xz) / (u.dim.xz * u.cell), 0); return h.x + h.y; }
/** At a spot on the ground: flame height now, m; how long it has burned as a share of its flaming time; strength 0..1. */
fn burning(xz: vec2f) -> vec3f {
  let n = vec2f(textureDimensions(lit)); let q = (xz - u.org.xz) / (u.dim.xz * u.cell) * n - 0.5; let i = vec2i(floor(q)); let f = q - floor(q);
  if (any(i < vec2i(0)) || any(i >= vec2i(n) - 1)) { return vec3f(0); }
  var when = 0.0; var slope = vec2f(0); var L = vec4f(0); var w = 0.0;
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1); let g = mix(1.0 - f.x, f.x, f32(o.x)) * mix(1.0 - f.y, f.y, f32(o.y));
    let t = textureLoad(lit, i + o, 0).x; let l = textureLoad(look, i + o, 0);
    let tt = min(t, u.now + 45.0); when += g * tt;
    slope += tt * vec2f(select(-1.0, 1.0, o.x == 1) * mix(1.0 - f.y, f.y, f32(o.y)), select(-1.0, 1.0, o.y == 1) * mix(1.0 - f.x, f.x, f32(o.x)));
    if (t < 1e8) { L += g * l; w += g; }
  }
  if (w < 0.05) { return vec3f(0); }
  L /= w;
  // However slowly the fire creeps, its flames are a few metres deep.
  let age = (u.now - when) / max(L.z, length(slope) * n.x / (u.dim.x * u.cell) * (3.0 + 0.35 * L.x));
  // Behind the front, low flames linger in patches.
  let linger = 0.4 * smoothstep(0.60, 0.80, patches(xz * 0.16, u.look * 0.12)) * (1.0 - smoothstep(60.0, 260.0, u.now - when));
  let on = smoothstep(0.0, 0.15, age) * max(1.0 - smoothstep(0.35, 1.0, age), linger);
  return vec3f(L.x * on, clamp(age, 0.0, 1.0), L.y);
}
/** Rising noise, s metres wide and three times as tall. */
fn tongues(foot: vec2f, h: f32, s: f32, up: f32, ds: f32) -> f32 {
  let q = vec3f(foot.x / s, (h - up * u.look) / (s * 2.9), foot.y / s);
  if (thin) { return vnoise(q) * 0.62 + vnoise(q * 2.3 + 11.0) * 0.32 + 0.03; }
  return vnoise(q) * 0.6 + vnoise(q * 2.3 + 11.0) * 0.28 + mix(0.5, vnoise(q * 4.7 + 29.0), smoothstep(3.0, 1.0, ds * 4.7 / s)) * 0.12;
}
fn ramp(t: f32) -> vec3f { // from soot red to yellow-white, by heat
  return mix(mix(vec3f(0.85, 0.085, 0.008), vec3f(1.0, 0.27, 0.025), smoothstep(0.0, 0.5, t)), vec3f(1.0, 0.52, 0.12), smoothstep(0.45, 1.0, t));
}
@compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(outFlame)); if (any(vec2f(id.xy) >= size)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / size;
  let e = u.toWorld * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.5, 1.0); let rd = normalize(e.xyz / e.w - u.eye);
  let zq = vec2i(uv * vec2f(textureDimensions(depth))); let raw = textureLoad(depth, zq, 0).xyz * 255.0;
  let stop = (raw.x * 65536.0 + raw.y * 256.0 + raw.z) / 16777215.0 * u.far / max(0.05, dot(rd, u.fwd));
  var col = vec3f(0); var T = 1.0; var at = 1e9;
  // Only the part of the ray inside the box.
  let a = (u.org - u.eye) / rd; let b = (u.org + u.dim * u.cell - u.eye) / rd; let t0 = min(a, b); let t1 = max(a, b);
  var t = max(max(t0.x, max(t0.y, t0.z)), 0.0); let end = min(min(t1.x, min(t1.y, t1.z)), stop);
  let jit = fract(52.9829189 * fract(dot(vec2f(id.xy), vec2f(0.06711056, 0.00583715))));
  let steps = i32(u.steps * 2.5); var first = true;
  for (var k = 0; k < steps && t < end && T > 0.02; k++) {
    let p = u.eye + rd * t; let h = p.y - groundAt(p.xz);
    // From far off, flames a few metres tall would be flat smears on the ground: draw them taller, in bigger tongues (by eye).
    let afar = smoothstep(500.0, 2200.0, t); let taller = 1.0 + 1.3 * afar;
    let ds = max(0.6, t * 0.0016) * (1.0 + 0.9 * afar); // bigger tongues need fewer steps
    // source.w is the tallest flame within a cell of here, in cells.
    let spot = clamp(vec2i((p.xz - u.org.xz) / u.cell), vec2i(0), vec2i(u.dim.xz) - 1);
    let most = textureLoad(source, spot, 0).w * u.cell * 1.5 * taller; let over = h - most;
    if (most <= 0.0 || over > 0.0) {
      var hop = select(over * 0.5, u.cell * 0.6, most <= 0.0);
      if (thin && most <= 0.0) { hop = max(hop, (h - 150.0) * 0.5); } // no flame stands that high
      t += max(hop, ds); first = true; continue;
    }
    if (first) { t += ds * jit; first = false; }
    let w = textureSampleLevel(wind, smp, (p.xz - u.org.xz) / (u.dim.xz * u.cell), 0);
    var H = max(h, 0.0);
    // Wind at flame height is about half of what it is higher up; a slope draws flames toward itself.
    let lean = w.xy * 0.5 / 8.5 + w.zw * 0.35;
    let wob = sway(p.xz) * (3.0 + 9.0 * smoothstep(0.0, 30.0, H));
    let foot = p.xz - lean * H + wob;
    var f = burning(foot);
    // On a burning home the flames stand on the roof: its walls already glow in the app's own picture.
    let home = textureSampleLevel(roofs, smp, (p.xz - lean * max(0.0, H - 5.0) * 0.6 + wob * 0.3 - u.org.xz) / (u.dim.xz * u.cell), 0).xy;
    let above = H - home.x * 0.72;
    let tall = home.y * 1.35 - 6.0; // the height fades out over a cell: leave off its edge, which overhangs the walls
    if (tall > 0.8 && above > -0.5) { f = vec3f(tall / taller * (1.0 + 0.25 * afar), 0.12, 0.45); H = max(0.0, above); }
    if (f.x > 0.25) {
      let L = f.x * taller;
      // Two sizes of tongue, blended by flame height. (The size itself mustn't vary from spot to spot: far from the
      // origin that would tear the pattern apart.)
      let big = smoothstep(2.0, 14.0, L); var n = 0.0;
      if (afar < 1.0) {
        if (big < 1.0) { n += (1.0 - big) * tongues(foot, H, 1.7, 6.5, ds); }
        if (big > 0.0) { n += big * tongues(foot, H, 4.2, 13.0, ds); }
      }
      if (afar > 0.0) { n = mix(n, tongues(foot, H, 9.0, 18.0, ds), afar); }
      let patchy = patches(foot * 0.09, u.look * 0.25);
      let reach = L * (0.45 + 1.5 * patchy * patchy);
      let x = H / reach;
      let body = n * 1.25 - 0.18 - x * 0.72 - 0.25 * f.y;
      let dense = smoothstep(0.12, 0.42, body) * smoothstep(1.35, 0.7, x);
      if (dense > 0.003) {
        let step = min(ds, max(0.5, end - t));
        let hot = clamp(body * 1.5 + 0.18 * f.z - 0.2 * x, 0.0, 1.0);
        let soak = dense * (0.10 + 0.55 / (1.0 + 0.3 * L)); let pass_ = exp(-soak * step);
        col += T * (1.0 - pass_) * ramp(hot) * (1.0 + 3.2 * hot * hot);
        if (at > 1e8) { at = t; }
        T *= pass_;
      }
    }
    t += ds;
  }
  textureStore(outFlame, id.xy, vec4f(col, T));
  textureStore(outAt, id.xy, vec4f(min(at, 60000.0), stop, 0, 0));
}` },

  // Look through the smoke, front to back.
  smoke: { io: { vel: "t3", air: "t3", ground: "t2", shade: "t3", glow: "t3", blocks: "u3", lumps: "t3", flame: "u2", flameAt: "u2", outSmoke: "s2", outFire: "s2" }, group: [8, 8, 1], code: FLOW + /* wgsl */ `
@group(0) @binding(20) var rep: sampler;
fn hg(c: f32, g: f32) -> f32 { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
/** Lumps that ride along with the air. Two sets take turns, so neither is stretched for long. */
fn detail(p: vec3f, v: vec3f, big: f32) -> vec2f {
  let turn = 16.0; let a = fract((u.air + u.since) / turn); let b = fract((u.air + u.since) / turn + 0.5); let w = abs(1.0 - 2.0 * a);
  let at = p * u.cell; let pa = (at - v * (a - 0.5) * turn) / big + floor((u.air + u.since) / turn) * vec3f(0.37, 0.61, 0.23); let pb = (at - v * (b - 0.5) * turn) / big + floor((u.air + u.since) / turn + 0.5) * vec3f(0.37, 0.61, 0.23) + 0.5;
  let one = textureSampleLevel(lumps, rep, pa, 0).xy; let two = textureSampleLevel(lumps, rep, pb, 0).xy;
  return mix(one, two, w);
}
fn carve(full: f32, lump: f32) -> f32 { let bite = (1.0 - lump) * mix(1.3, 0.5, full); return clamp((full - bite) / max(0.08, 1.0 - bite), 0.0, 1.0); }
@compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(outSmoke)); if (any(vec2f(id.xy) >= size)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / size;
  let e = u.toWorld * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.5, 1.0); let rd = normalize(e.xyz / e.w - u.eye);
  let fl = textureLoad(flame, id.xy, 0); let fa = textureLoad(flameAt, id.xy, 0).xy;
  let ro = (u.eye - u.org) / u.cell; let a = -ro / rd; let b = (u.dim - ro) / rd; let t0 = min(a, b); let t1 = max(a, b);
  var t = max(max(t0.x, max(t0.y, t0.z)), 0.0); let end = min(min(t1.x, min(t1.y, t1.z)), fa.y / u.cell); let fireT = fa.x / u.cell;
  var L = vec3f(0); var T = 1.0; var fire = vec3f(0); var lit = false; var far = 0.0; var weight = 0.0;
  // How each bounce of sunlight scatters depends only on the way this line looks, so it's worked out once.
  let c = dot(rd, u.toSun); var phase = vec4f(0); { var ka = 1.0; var kc = 1.0; for (var o = 0; o < 4; o++) { phase[o] = ka * (0.72 * hg(c, 0.62 * kc) + 0.28 * hg(c, -0.28 * kc)); ka *= 0.62; kc *= 0.5; } }
  let jit = fract(52.9829189 * fract(dot(vec2f(id.xy), vec2f(0.06711056, 0.00583715))));
  let least = max((end - t) / (u.steps * 2.2), 0.22); t += least * jit;
  for (var k = 0; k < i32(u.steps * 2.0) && t < end; k++) {
    if (!lit && t > fireT) { fire = T * fl.rgb; T *= fl.a; lit = true; }
    let p = ro + rd * t; let q = p / u.dim;
    let block = floor(p / 8.0);
    if (textureLoad(blocks, clamp(vec3i(block), vec3i(0), vec3i(u.dim) / 8 - 1), 0).x < 0.6) {
      let out = ((block + step(vec3f(0), rd)) * 8.0 - p) / rd; t += max(min(out.x, min(out.y, out.z)), 0.0) + 0.05 + least * jit; continue;
    }
    let s = textureSampleLevel(shade, smp, q, 0);
    if (s.z < 0.6) { t += max(1.6, least * 1.5); continue; }
    let ds = max(least, 0.5) * mix(1.9, 1.0, T);
    if (s.z > 0.6) {
      var v: vec3f; if (thin) { v = textureSampleLevel(vel, smp, q, 0).xyz; } else { v = flow(p); }
      let close = 1.0 - smoothstep(500.0, 2200.0, t * u.cell);
      var tiny = 0.5; if (close > 0.01 && !thin) { tiny = detail(p, v, 95.0).y; } let fine = detail(p + (tiny - 0.5) * 0.35, v, 230.0); let n = detail(p + (fine.xyx - 0.5) * 60.0 / u.cell, v, 560.0);
      // Look the smoke up a little to one side, differently from place to place, so the grid's own cubes never show.
      let m = textureSampleLevel(air, smp, (p - v * u.since / u.cell + (vec3f(fine.xy, fine.x + tiny) * vec3f(2.0, 2.0, 1.0) - 1.0) * 0.75) / u.dim, 0);
      let thick = m.x * BLOCKS * u.cell; let full = clamp(m.x / (0.5 * s.z + 0.4), 0.0, 1.0);
      // Eat into the thin edges and leave the middle alone: that's what makes smoke look like billows, not fog.
      let shape = carve(full, n.x * 0.5 + fine.x * mix(0.5, 0.32, close) + tiny * 0.18 * close);
      // The grid is too coarse for the clear air under a plume, where flames show. And from inside a plume there'd be
      // nothing to see: thin it out around the eye.
      let up = (p.y - textureSampleLevel(ground, smp, q.xz, 0).x) * u.cell;
      let ext = m.x * BLOCKS * shape * 1.4 * mix(1.0, smoothstep(6.0, 80.0, up), 0.93) * (0.04 + 0.96 * smoothstep(60.0, 420.0, t * u.cell));
      if (ext > 1e-6) {
        let tau = ext * ds * u.cell; let soot = clamp(m.z / max(m.x, 0.01), 0.0, 1.0);
        let white = mix(vec3f(0.99, 0.985, 0.975), vec3f(0.66, 0.60, 0.545), soot);
        // Light that bounces many times gets deeper than light that bounces once (Wrenninge 2013).
        let deep = vec4f(1.0, 0.36, 0.1296, 0.046656);
        // The billows shade each other: look a little way toward the sun through the same lumps.
        var over = vec2f(0.45); if (T > select(0.25, 0.5, thin)) { over = detail(p + u.toSun * 55.0 / u.cell + (fine.xyx - 0.5) * 60.0 / u.cell, v, 560.0); }
        let ts = s.x + thick * 55.0 / u.cell * 2.6 * carve(full, over.x * 0.6 + over.y * 0.4) * smoothstep(0.0, 0.4, full);
        let sun = dot(phase, exp(-ts * deep));
        let warm = textureSampleLevel(glow, smp, q, 0).xyz;
        let light = u.sun * sun * 2.3 + u.sky * (0.05 + 0.17 * exp(-s.y * 0.6)) + u.bounce * 0.05 * exp(-s.y * 0.3) + warm;
        let pass_ = exp(-tau);
        let add = T * (1.0 - pass_) * white * white * light;
        L += add; far += T * (1.0 - pass_) * t; weight += T * (1.0 - pass_);
        T *= pass_;
      }
    }
    if (T < select(0.025, 0.05, thin)) { T = 0.0; break; }
    t += ds;
  }
  if (!lit && fa.x < fa.y && T > 0.0) { fire = T * fl.rgb; T *= fl.a; }
  let dist = select(0.0, far / max(weight, 1e-4) * u.cell, weight > 0.0); let hz = 1.0 - exp(-pow(dist * u.hazeK, 2.0));
  L = mix(L, u.haze * weight, hz * step(1e-4, weight));
  textureStore(outSmoke, id.xy, vec4f(L, T));
  textureStore(outFire, id.xy, vec4f(fire, fa.y));
}` },

  // Even out the grain of the looks through the smoke, but not across the edge of a hill or a tree.
  soften: { io: { src: "u2", far: "u2", outTo: "s2" }, group: [8, 8, 1], code: /* wgsl */ `
@compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3u) {
  let top = vec2i(textureDimensions(src)) - 1; let c = vec2i(id.xy); if (any(c > top)) { return; }
  let own = textureLoad(src, c, 0); let here = textureLoad(far, c, 0).w;
  if (own.w > 0.999 && !thin) { textureStore(outTo, id.xy, own); return; } // at a phone's few looks, thin smoke would be dots on the sky
  var sum = vec4f(0); var w = 0.0;
  for (var k = 0; k < 9; k++) {
    let at = clamp(c + vec2i(k % 3, k / 3) - 1, vec2i(0), top);
    let g = 1.0 / (0.03 + abs(textureLoad(far, at, 0).w - here) / max(here, 1.0));
    sum += textureLoad(src, at, 0) * g; w += g;
  }
  textureStore(outTo, id.xy, sum / w);
}` },

  // Glare: shrink the bright parts, then spread them.
  shrink: { io: { src: "t2", outTo: "s2" }, group: [8, 8, 1], code: /* wgsl */ `
@compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3u) {
  let s = vec2f(textureDimensions(outTo)); let uv = (vec2f(id.xy) + 0.5) / s; let d = 0.5 / s; var c = vec3f(0);
  for (var k = 0; k < 9; k++) { c += min(textureSampleLevel(src, smp, uv + d * vec2f(vec2i(k % 3, k / 3) - 1) * 1.3, 0).rgb, vec3f(12)); }
  textureStore(outTo, id.xy, vec4f(c / 9.0, 1));
}` },
  spread: { io: { src: "t2", own: "t2", outTo: "s2" }, group: [8, 8, 1], code: /* wgsl */ `
@compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3u) {
  let s = vec2f(textureDimensions(outTo)); let uv = (vec2f(id.xy) + 0.5) / s; let d = 1.0 / vec2f(textureDimensions(src)); var c = vec3f(0);
  for (var k = 0; k < 9; k++) { let o = vec2f(vec2i(k % 3, k / 3) - 1); c += textureSampleLevel(src, smp, uv + d * o, 0).rgb * (2.0 - abs(o.x)) * (2.0 - abs(o.y)) / 16.0; }
  textureStore(outTo, id.xy, vec4f(c * 0.72 + textureSampleLevel(own, smp, uv, 0).rgb * 0.5, 1));
}` },
};

/** Put it over the land. The land's picture already went through three.js's film curve, so that is undone first. */
export const OVER = /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0, 1); }
const IN = mat3x3f(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
const OUT = mat3x3f(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
fn inv(m: mat3x3f) -> mat3x3f { let a = cross(m[1], m[2]); let b = cross(m[2], m[0]); let c = cross(m[0], m[1]); return transpose(mat3x3f(a, b, c)) * (1.0 / dot(m[0], a)); }
fn film(c: vec3f) -> vec3f { let v = IN * (c / 0.6); return clamp(OUT * ((v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081)), vec3f(0), vec3f(1)); }
fn unfilm(d: vec3f) -> vec3f {
  let y = clamp(inv(OUT) * d, vec3f(0), vec3f(0.985)); let a = 1.0 - 0.983729 * y; let b = 0.0245786 - 0.4329510 * y; let c = -(0.000090537 + 0.238081 * y);
  return max(inv(IN) * ((-b + sqrt(b * b - 4.0 * a * c)) / (2.0 * a)) * 0.6, vec3f(0));
}
fn line(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn screen(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
/** The sun's part of the light on the ground, and the sky's. */
fn daylight() -> vec2f { return vec2f(max(0.0, dot(u.sun, vec3f(0.33))) * max(0.15, u.toSun.y), dot(u.sky, vec3f(0.33)) * 0.8 + 0.02); }
/** Firelight on the land here, and how much of its daylight the smoke lets through. */
fn shadow(rd: vec3f, dist: f32, share: f32) -> vec4f {
  let sunPart = daylight().x; let skyPart = daylight().y; var keep = 1.0; var warm = vec3f(0);
  if (share < 0.999) {
    let p = (u.eye + rd * dist - u.org) / u.cell; let b = p / u.dim;
    if (all(b.xz > vec2f(0)) && all(b.xz < vec2f(1)) && b.y < 1.0) {
      let c = vec3f(b.x, max(b.y, 0.0) + 0.6 / u.dim.y, b.z); let sh = textureSampleLevel(shade, smp, c, 0); let edge = smoothstep(0.0, 0.05, min(min(b.x, 1.0 - b.x), min(b.z, 1.0 - b.z)));
      // The smoke's shadow: the sun's part of the light fades, the sky's part less.
      keep = mix(1.0, (sunPart * exp(-sh.x * 0.8) + skyPart * (0.4 + 0.6 * exp(-sh.y * 0.5))) / (sunPart + skyPart) * 0.8 + 0.2, edge);
      warm = textureSampleLevel(glow, smp, c, 0).rgb * edge;
    }
  }
  return vec4f(warm, keep);
}
/** The land, as bright as this on the screen, with all of it on top. */
fn sum(raw: vec3f, s: vec4f, glare: vec3f, on: vec4f) -> vec3f {
  var land = unfilm(line(raw));
  land = land * on.w + land / max(0.25, daylight().x + daylight().y) * 2.7 * on.rgb;
  return screen(film(land * s.w + s.rgb + glare * 0.07));
}
@fragment fn fs(@builtin(position) f: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(colour)); let px = vec2i(f.xy); let uv = f.xy / size;
  let raw = textureLoad(colour, px, 0).rgb;
  let z = textureLoad(depth, px, 0).xyz * 255.0;
  let e = u.toWorld * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.5, 1.0); let rd = normalize(e.xyz / e.w - u.eye);
  let share = (z.x * 65536.0 + z.y * 256.0 + z.z) / 16777215.0; let dist = share * u.far / max(0.05, dot(rd, u.fwd));
  // The smoke may be drawn at half size: take the neighbours that lie about as far away as this pixel.
  let half_ = vec2f(textureDimensions(smoke)); let q = uv * half_ - 0.5; let i = vec2i(floor(q)); let fr = q - floor(q); var s = vec4f(0); var w = 0.0;
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1); let at = clamp(i + o, vec2i(0), vec2i(half_) - 1); let there = textureLoad(fire, at, 0).w;
    let g = (mix(1.0 - fr.x, fr.x, f32(o.x)) * mix(1.0 - fr.y, fr.y, f32(o.y)) + 0.001) / (0.02 + abs(there - dist) / max(dist, 1.0));
    let one = textureLoad(fire, at, 0); s += (textureLoad(smoke, at, 0) + vec4f(one.rgb, 0)) * g; w += g;
  }
  s /= w;
  let glare = textureSampleLevel(glare, smp, uv, 0).rgb;
  let still = s.w > 0.9995 && dot(glare, vec3f(1)) < 0.002; let on = shadow(rd, dist, share);
  // Where there's nothing to add, leave the app's own picture exactly as it was.
  if (still && on.w > 0.997 && dot(on.rgb, vec3f(1)) < 0.003) { return vec4f(raw, 1); }
  return vec4f(sum(raw, s, glare, on), 1);
}`;
/** For a phone: only what the smoke, flames and shadows change, as a small see-through picture over the land the app has already
 * drawn. How much of the land shows through comes from how the full sum answers to a slightly brighter land, so the two
 * agree wherever the land is about as bright as its small picture says. */
export const THIN = /* wgsl */ `
@fragment fn see(@builtin(position) f: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(colour)); let px = vec2i(f.xy); let uv = f.xy / size;
  let raw = textureLoad(colour, px, 0).rgb; let z = textureLoad(depth, px, 0).xyz * 255.0;
  let e = u.toWorld * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.5, 1.0); let rd = normalize(e.xyz / e.w - u.eye);
  let share = (z.x * 65536.0 + z.y * 256.0 + z.z) / 16777215.0; let dist = share * u.far / max(0.05, dot(rd, u.fwd));
  let there = textureLoad(fire, px, 0); let s = textureLoad(smoke, px, 0) + vec4f(there.rgb, 0);
  let glare = textureSampleLevel(glare, smp, uv, 0).rgb; let on = shadow(rd, dist, share);
  if (s.w > 0.9995 && dot(glare, vec3f(1)) < 0.002 && on.w > 0.997 && dot(on.rgb, vec3f(1)) < 0.003) { return vec4f(0); }
  let was = clamp(raw, vec3f(0.02), vec3f(0.98)); let d = 0.02;
  let r = sum(was, s, glare, on); let more = sum(was + d, s, glare, on); let less = sum(was - d, s, glare, on);
  var a = 1.0 - clamp(dot(more - less, vec3f(1.0 / 3.0)) / (2.0 * d), 0.0, 1.0);
  // What's added may be neither below nothing nor more than the part it stands for.
  let least = max((r - was) / (1.0 - was), 1.0 - r / was); a = clamp(max(a, max(least.x, max(least.y, least.z))), 0.0, 1.0);
  return vec4f(clamp(r - was * (1.0 - a), vec3f(0), vec3f(a)), a);
}`;
/** What OVER reads, in binding order from 2. */
export const OVER_IO: Kernel["io"] = { colour: "t2", depth: "t2", smoke: "t2", fire: "u2", glare: "t2", shade: "t3", glow: "t3" };
