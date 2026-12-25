// A plane's or helicopter's way through the air, in pieces that join smoothly: circles, curves from one place and speed to
// another, hovering, and time spent off the map. Heights are above a smoothed-out ground, so it doesn't jolt over every bump.

/** A place and speed: world x and z, metres up, and metres a second. */
export interface Air {
  x: number;
  z: number;
  up: number;
  vx: number;
  vz: number;
  vu: number;
}
type Piece =
  | { t: number; what: "circle"; x: number; z: number; r: number; up: number; turn: number; angle: number }
  | { t: number; what: "curve"; from: Air; to: Air; took: number }
  | { t: number; what: "away" };

export class Flight {
  private readonly pieces: Piece[] = [];

  private add(p: Piece) {
    while (this.pieces.length && this.pieces[this.pieces.length - 1].t >= p.t) this.pieces.pop();
    this.pieces.push(p);
  }
  private piece(t: number): Piece | null {
    let a = 0, b = this.pieces.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (this.pieces[m].t <= t) a = m + 1;
      else b = m;
    }
    return this.pieces[a - 1] ?? null;
  }
  /** Where it is at t, or null while it's off the map. */
  at(t: number): Air | null {
    const p = this.piece(t);
    if (!p || p.what === "away") return null;
    const s = t - p.t;
    if (p.what === "circle") {
      const a = p.angle + p.turn * s, c = Math.cos(a), n = Math.sin(a), v = p.r * p.turn;
      return { x: p.x + p.r * c, z: p.z + p.r * n, up: p.up, vx: -v * n, vz: v * c, vu: 0 };
    }
    const { from: a, to: b, took: T } = p, u = Math.min(1, s / T), rest = u === 1;
    const h = [(1 + 2 * u) * (1 - u) ** 2, u * (1 - u) ** 2, u * u * (3 - 2 * u), u * u * (u - 1)], d = [6 * u * u - 6 * u, 3 * u * u - 4 * u + 1, 6 * u - 6 * u * u, 3 * u * u - 2 * u];
    const mix = (p0: number, v0: number, p1: number, v1: number): [number, number] => [h[0] * p0 + h[1] * T * v0 + h[2] * p1 + h[3] * T * v1, rest ? v1 : (d[0] * p0 + d[2] * p1) / T + d[1] * v0 + d[3] * v1];
    const [x, vx] = mix(a.x, a.vx, b.x, b.vx), [z, vz] = mix(a.z, a.vz, b.z, b.vz), [up, vu] = mix(a.up, a.vu, b.up, b.vu);
    return { x, z, up, vx, vz, vu };
  }

  /** From where it is at t to another place and speed, arriving `took` later. Returns when that is. */
  curve(t: number, to: Air, took: number, from = this.at(t)): number {
    this.add({ t, what: "curve", from: from ?? to, to, took });
    return t + took;
  }
  away(t: number) {
    this.add({ t, what: "away" });
  }
  /** Fly to a circle and stay on it, going round clockwise as seen from above. Returns when it gets there. */
  circle(t: number, c: { x: number; z: number; r: number; up: number; speed: number }, took: number, from = this.at(t)): number {
    // Join it where the way there just touches it.
    const x = (from?.x ?? c.x + 3 * c.r) - c.x, z = (from?.z ?? c.z) - c.z, d = Math.max(Math.hypot(x, z), c.r * 1.001), angle = Math.atan2(z, x) + Math.acos(c.r / d);
    const turn = c.speed / c.r, on: Air = { x: c.x + c.r * Math.cos(angle), z: c.z + c.r * Math.sin(angle), up: c.up, vx: -c.speed * Math.sin(angle), vz: c.speed * Math.cos(angle), vu: 0 };
    const then = this.curve(t, on, took, from);
    this.add({ t: then, what: "circle", x: c.x, z: c.z, r: c.r, up: c.up, turn, angle });
    return then;
  }
}
