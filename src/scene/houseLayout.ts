// Decides where a house's windows, doors, deck and trim go, from the walls and roof the app already has. The walls and
// roof come from lidar and mapped outlines; everything placed here is a guess that fits them. No browser or graphics
// card needed. x and z are the app's metres (z runs south), y is up.

export interface Wall {
  /** Left end as seen from outside, and the direction along the wall. */
  x: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
  /** Height of the wall's top at points along it. */
  tops: [number, number][];
}
export interface Shell {
  /** Height of the building's lowest ground. */
  base: number;
  walls: Wall[];
  /** Level eaves: left end, direction, length and height of the edge. */
  eaves: { x: number; z: number; dx: number; dz: number; length: number; y: number }[];
  /** Roof triangles, nine numbers each. */
  roof: number[];
  area: number;
}
export interface Placed {
  part: string;
  x: number;
  y: number;
  z: number;
  /** Turn about the upright axis, and stretch along the wall, upward and outward. */
  turn: number;
  sx: number;
  sy: number;
  sz: number;
}
export interface House {
  parts: Placed[];
  /** Height of the main floor above the lowest ground, and how high stone or concrete reaches up the walls. */
  main: number;
  stone: number;
}

const SIZE: Record<string, [number, number]> = { "window-small": [0.9, 1.35], "window-pair": [1.8, 1.35], "window-wide": [2.4, 1.75], "window-tall": [0.95, 2.05], "door-glass": [2.4, 2.1], "door-front": [1.9, 2.15], "garage-one": [2.7, 2.3], "garage-two": [4.9, 2.3] };
const FLOOR = 2.75;

/** Height of a wall's top at a point along it. */
export function topAt(w: Wall, u: number): number {
  for (let k = 1; k < w.tops.length; k++) {
    const [a, ha] = w.tops[k - 1], [b, hb] = w.tops[k];
    if (u <= b || k === w.tops.length - 1) return ha + ((hb - ha) * Math.min(1, Math.max(0, (u - a) / Math.max(1e-6, b - a))));
  }
  return w.tops[0][1];
}

/** Join walls that run straight on into each other. */
export function joinWalls(pieces: Wall[]): Wall[] {
  const left = [...pieces], out: Wall[] = [];
  // Flat enough that a garage door laid on the joined wall doesn't sink into it anywhere.
  const meets = (a: Wall, b: Wall) => {
    if (Math.hypot(a.x + a.dx * a.length - b.x, a.z + a.dz * a.length - b.z) > 0.12 || a.dx * b.dx + a.dz * b.dz < 0.99) return false;
    const off = (q: number) => Math.abs((b.x + b.dx * q - a.x) * a.dz - (b.z + b.dz * q - a.z) * a.dx);
    return off(0) < 0.012 && off(b.length) < 0.012;
  };
  while (left.length) {
    let w = left.pop()!;
    for (let again = true; again; ) {
      again = false;
      for (let k = 0; k < left.length; k++) {
        const o = left[k], pair = meets(w, o) ? [w, o] : meets(o, w) ? [o, w] : null;
        if (!pair) continue;
        const [a, b] = pair;
        w = { ...a, length: a.length + b.length, tops: [...a.tops, ...b.tops.map(([u, h]): [number, number] => [u + a.length, h])] };
        left.splice(k, 1);
        again = true;
        break;
      }
    }
    out.push(w);
  }
  return out;
}

/** `ground` gives the height of the ground, `road` the nearest road point if there's one close by. */
export function layOut(s: Shell, seed: number, ground: (x: number, z: number) => number, road: [number, number] | null): House {
  let n = Math.imul(seed + 7, 2654435761) >>> 0;
  const luck = () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296);
  const parts: Placed[] = [], walls = s.walls.filter((w) => w.length > 0.5);
  const at = (w: Wall, u: number, out = 0): [number, number] => [w.x + w.dx * u - w.dz * out, w.z + w.dz * u + w.dx * out]; // outward is (-dz, dx)
  const put = (part: string, w: Wall, u: number, y: number, out = 0, sx = 1, sy = 1, sz = 1) => {
    const [x, z] = at(w, u, out);
    parts.push({ part, x, y, z, turn: Math.atan2(-w.dz, w.dx), sx, sy, sz });
  };
  if (!s.walls.length) return { parts, main: 0, stone: 0 };

  // Height of the roof over a point, or null where there's none.
  const roofAt = (x: number, z: number) => {
    for (let i = 0; i < s.roof.length; i += 9) {
      const r = s.roof, ax = r[i], az = r[i + 2], bx = r[i + 3], bz = r[i + 5], qx = r[i + 6], qz = r[i + 8], d = (bz - qz) * (ax - qx) + (qx - bx) * (az - qz);
      if (Math.abs(d) < 1e-6) continue;
      const u = ((bz - qz) * (x - qx) + (qx - bx) * (z - qz)) / d, v = ((qz - az) * (x - qx) + (ax - qx) * (z - qz)) / d;
      if (u >= -0.001 && v >= -0.001 && u + v <= 1.001) return u * r[i + 1] + v * r[i + 4] + (1 - u - v) * r[i + 7];
    }
    return null;
  };
  /** Walls and eaves inside the outline, where one roof runs into another: nothing is fixed to those. */
  const open = (w: Wall, y: number) => [0.2, 0.5, 0.8].every((t) => { const over = roofAt(...at(w, w.length * t, 0.8)); return over === null || over < y - 1; });

  const land = walls.map((w) => [0.1, 0.5, 0.9].map((t) => ground(...at(w, w.length * t, 0.6))));
  const all = land.flat().sort((a, b) => a - b), highest = Math.max(...walls.flatMap((w) => w.tops.map((t) => t[1])));
  const typical = walls.flatMap((w) => w.tops.map((t) => t[1])).sort((a, b) => a - b)[(walls.reduce((c, w) => c + w.tops.length, 0) * 0.4) | 0];
  // The main floor is just above the uphill ground, unless the walls there are too low for that.
  let main = all[(all.length * 0.85) | 0] + 0.28;
  if (typical - main < 2.35) main = Math.max(all[0] + 0.15, typical - 2.45);
  const big = s.area > 70;

  if (big || s.area > 35) {
    const cx = walls.reduce((c, w) => c + w.x + (w.dx * w.length) / 2, 0) / walls.length, cz = walls.reduce((c, w) => c + w.z + (w.dz * w.length) / 2, 0) / walls.length;
    const toRoad = road ? [road[0] - cx, road[1] - cz] : [0, 0], far = Math.hypot(toRoad[0], toRoad[1]) || 1;
    const faces = (w: Wall) => (-w.dz * toRoad[0] + w.dx * toRoad[1]) / far;
    const used = walls.map((): [number, number][] => []);
    const free = (k: number, a: number, b: number) => used[k].every(([c, d]) => b < c || a > d);
    const clear = new Map(walls.map((w) => [w, open(w, Math.max(...w.tops.map((t) => t[1])))]));
    const fits = (w: Wall, u: number, wide: number, y: number, tall: number) => clear.get(w)! && u - wide / 2 > 0.22 && u + wide / 2 < w.length - 0.22 && Math.min(topAt(w, u - wide / 2), topAt(w, u), topAt(w, u + wide / 2)) > y + tall + 0.16;

    // Garage: a longish wall toward the road with level ground in front.
    let garage = -1;
    if (s.area > 105) {
      let best = 0.05;
      walls.forEach((w, k) => {
        const flat = Math.abs(land[k][0] - land[k][2]), score = faces(w) + Math.min(w.length, 9) / 18 - flat * 0.6 + (luck() - 0.5) * 0.2;
        if (w.length > 3.6 && flat < 1 && score > best) [best, garage] = [score, k];
      });
    }
    if (garage >= 0) {
      const w = walls[garage], two = w.length > 6.2, name = two ? "garage-two" : "garage-one", wide = SIZE[name][0] + 0.3;
      const u = luck() < 0.5 ? wide / 2 + 0.45 : w.length - wide / 2 - 0.45, y = ground(...at(w, u, 0.8)) + 0.04;
      if (fits(w, u, wide, y, 2.3)) {
        put(name, w, u, y);
        used[garage].push([u - wide / 2 - 0.25, u + wide / 2 + 0.25]);
      }
    }
    // Front door: where the ground outside is nearest the main floor, toward the road.
    let front = -1, best = -9, where = 0;
    walls.forEach((w, k) => {
      for (const t of [0.5, 0.3, 0.7, 0.15, 0.85]) {
        const u = w.length * t, step = Math.abs(main - ground(...at(w, u, 1))), score = 0.7 * faces(w) - step + Math.min(w.length, 6) / 12;
        if (score > best && free(k, u - 1.1, u + 1.4) && fits(w, u + 0.3, 2.3, main, 2.15)) [best, front, where] = [score, k, u];
      }
    });
    if (front >= 0) {
      const w = walls[front], down = main - ground(...at(w, where, 1));
      put("door-front", w, where, main);
      used[front].push([where - 1, where + 1.5]);
      // A landing and steps down to the ground.
      const steps = Math.min(14, Math.max(1, Math.round(down / 0.18)));
      for (let k = 0; k < steps; k++) put("step", w, where, main - 0.02 - k * 0.18, k === 0 ? 0 : 0.95 + (k - 1) * 0.3, 1, k === steps - 1 ? 1.6 : 1, k === 0 ? 3.1 : 1);
    }
    // Deck: on the wall with the longest drop below the main floor, away from the front.
    let deck = -1, drop = 0.35;
    walls.forEach((w, k) => {
      if (w.length < 3.2 || k === garage) return;
      const d = main - Math.min(...land[k]) + Math.min(w.length, 9) * 0.12 - 0.6 * faces(w) + (k === front ? -2 : 0);
      if (d > drop && topAt(w, w.length / 2) - main > 2.2) [drop, deck] = [d, k];
    });
    if (deck >= 0 && s.area > 60) {
      const w = walls[deck], count = Math.min(8, Math.max(2, Math.floor((w.length - 0.1) / 1.2))), long = Math.min(w.length, count * 1.2 * 1.06), each = long / count;
      const u0 = (w.length - long) * (luck() < 0.5 ? 0.5 : 0), y = main - 0.03;
      for (let k = 0; k < count; k++) put("deck", w, u0 + (k + 0.5) * each, y, 0, each / 1.2);
      for (const u of [u0 + 0.04, u0 + long - 0.04]) put("deck-end", w, u, y);
      for (let k = 0; k <= count; k += 2) {
        const u = u0 + Math.min(long - 0.12, Math.max(0.12, k * each)), low = ground(...at(w, u, 2.6)) - 0.3;
        if (y - 0.4 > low) put("post", w, u, low, 2.61, 1, y - 0.42 - low);
      }
      const u = u0 + long * (0.35 + 0.3 * luck());
      if (free(deck, u - 1.3, u + 1.3) && fits(w, u, 2.6, main, 2.1)) {
        put("door-glass", w, u, main);
        used[deck].push([u - 1.45, u + 1.45]);
      }
    }
    // Windows: evenly spaced on every floor that clears the ground and the eave.
    walls.forEach((w, k) => {
      const view = k === deck, bays = Math.max(1, Math.round((w.length - 0.4) / (view ? 3 : 2.9))), gap = w.length / bays;
      if (w.length < 1.5) return;
      const doors = used[k].slice(), low = Math.floor((Math.min(...land[k]) - main) / FLOOR);
      for (let level = Math.max(-2, low); level < 3; level++) for (let b = 0; b < bays; b++) {
        const u = (b + 0.5) * gap, y0 = main + level * FLOOR;
        if (luck() < (view ? 0.04 : 0.16)) continue;
        const dig = Math.max(ground(...at(w, u - 0.6, 0.3)), ground(...at(w, u + 0.6, 0.3)));
        const wish = view && level >= 0 ? ["window-wide", "window-pair", "window-tall", "window-small"] : level < 0 && view ? ["door-glass", "window-pair", "window-small"] : luck() < 0.5 ? ["window-pair", "window-small"] : ["window-small"];
        for (const name of wish) {
          const [wide, tall] = SIZE[name], sill = name === "window-wide" ? 0.45 : name === "window-tall" ? 0.25 : name === "door-glass" ? 0.04 : 0.85, y = name === "door-glass" ? Math.max(y0, dig) + 0.05 : y0 + sill;
          if (wide + 0.5 > gap || y < dig + (name === "door-glass" ? 0 : 0.3) || !fits(w, u, wide + 0.2, y, tall + 0.1)) continue;
          if (level <= 0 && level > -1 && !doors.every(([c, d]) => u + wide / 2 < c || u - wide / 2 > d)) continue;
          if (level < 0 && garage === k && !doors.every(([c, d]) => u + wide / 2 < c || u - wide / 2 > d)) continue;
          put(name, w, u, y);
          used[k].push([u - wide / 2, u + wide / 2]);
          break;
        }
      }
      // Tall glass up in a gable.
      const peak = w.tops.reduce((m, t) => (t[1] > m[1] ? t : m), w.tops[0]);
      const ends = Math.min(topAt(w, 0), topAt(w, w.length));
      if (peak[1] - ends > 1.3 && peak[0] > 1.5 && peak[0] < w.length - 1.5) {
        const y = main + FLOOR * Math.max(1, Math.floor((peak[1] - main - 2.7) / FLOOR)) + 0.25;
        for (const du of [-0.62, 0.62]) if (fits(w, peak[0] + du, 1.1, y, 2.05) && used[k].every(([c, d]) => peak[0] + du + 0.55 < c || peak[0] + du - 0.55 > d || y > main + 2.6 * FLOOR)) put("window-tall", w, peak[0] + du, y);
      }
    });
    // Chimney and vents, standing on the roof.
    const longest = walls.reduce((m, w) => (w.length > m.length ? w : m), walls[0]), turn = Math.atan2(-longest.dz, longest.dx);
    const spot = (tries: number, margin: number): [number, number, number] | null => {
      let pick: [number, number, number] | null = null;
      for (let k = 0; k < tries; k++) {
        const w = walls[(luck() * walls.length) | 0], [x, z] = at(w, w.length * (0.25 + 0.5 * luck()), -margin - luck() * 3), y = roofAt(x, z);
        if (y !== null && (!pick || y > pick[2])) pick = [x, z, y];
      }
      return pick;
    };
    if (s.area > 85 && luck() < 0.75) {
      const p = spot(14, 1.2);
      if (p) {
        const tall = Math.min(2.4, Math.max(1.1, highest + 0.24 + 0.55 - p[2]));
        parts.push({ part: "chimney", x: p[0], y: p[2] - 1.2, z: p[1], turn, sx: 1, sy: tall + 1.2, sz: 1 }, { part: "chimney-top", x: p[0], y: p[2] + tall, z: p[1], turn, sx: 1, sy: 1, sz: 1 });
      }
    }
    for (let k = 0; k < 2; k++) {
      const p = spot(2, 1);
      if (p) parts.push({ part: "vent", x: p[0], y: p[2], z: p[1], turn, sx: 1, sy: 1, sz: 1 });
    }
  }

  // Corner boards where two walls meet at an outside corner.
  for (const w of walls) for (const o of walls) {
    if (o === w || Math.hypot(o.x + o.dx * o.length - w.x, o.z + o.dz * o.length - w.z) > 0.12) continue;
    if (o.dx * w.dz - o.dz * w.dx < -0.85) {
      const low = ground(...at(w, 0, 0.1)) - 0.3, top = Math.min(topAt(w, 0), topAt(o, o.length));
      if (top > low + 0.5) put("corner", w, 0, low, 0, 1, top - low);
    }
  }
  // Gutters along level eaves, a downpipe at one end, and rafter ends showing under them.
  for (const e of s.eaves) {
    const w: Wall = { ...e, tops: [[0, e.y], [e.length, e.y]] };
    if (e.length < 1.6 || s.area < 35 || !open(w, e.y)) continue;
    put("gutter", w, e.length / 2, e.y - 0.02, 0.005, e.length);
  }
  for (const w of walls) {
    if (w.length < 1.6 || s.area < 35 || !open(w, topAt(w, 0)) || Math.abs(topAt(w, 0) - topAt(w, w.length)) > 0.2 || Math.abs(topAt(w, w.length / 2) - topAt(w, 0)) > 0.2) continue;
    const many = Math.round(w.length / 0.8);
    for (let k = 0; k <= many; k++) put("rafter", w, 0.08 + ((w.length - 0.16) * k) / many, topAt(w, (w.length * k) / many) + 0.0);
    if (w.length > 3 && luck() < 0.7) {
      const u = luck() < 0.5 ? 0.25 : w.length - 0.25, low = ground(...at(w, u, 0.2));
      if (topAt(w, u) > low + 1) put("pipe", w, u, low, 0, 1, topAt(w, u) - low);
    }
  }
  const rel = main - s.base;
  return { parts, main: rel, stone: luck() < 0.5 && big ? Math.min(3, Math.max(0.7, rel - 0.1)) : 0.35 };
}
