// Birds on the wing: they circle, climb and glide on to the next place, over the canyon's real slopes. For show: the speeds are by feel.
// No browser or three.js here.
import { dice, type Aloft } from "./habitat.ts";
import type { Flyer } from "./kinds.ts";

/** How fast it flies, m/s, how wide it circles, m, how far up its wings are held, radians, and how much of the time it beats them. */
const WAYS: Record<Flyer, { pace: number; wide: number; held: number; beats: number }> = {
  hawk: { pace: 10, wide: 32, held: 0.1, beats: 0.12 }, golden: { pace: 13, wide: 55, held: 0.12, beats: 0.06 }, bald: { pace: 12, wide: 50, held: 0.02, beats: 0.12 },
  vulture: { pace: 10, wide: 42, held: 0.3, beats: 0.03 }, raven: { pace: 10, wide: 26, held: 0.05, beats: 0.55 },
};
/** Never lower than this over the ground, m. */
const CLEAR = 16;
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

export class Soarer {
  readonly bird: Aloft;
  x: number;
  y = 0;
  z: number;
  yaw: number;
  /** Leaning into the turn, and nose up, radians. */
  bank = 0;
  climb = 0;
  /** Where its wings are in their beat, radians, and how hard they beat, 0 to 1. */
  beat = 0;
  effort = 0;
  readonly held: number;
  private readonly home: [number, number];
  private middle: [number, number];
  private readonly way: 1 | -1;
  private going = false;
  private until = 0;
  private time = 0;
  private drawn = 0;
  private readonly height: (x: number, z: number) => number;

  constructor(bird: Aloft, x: number, z: number, height: (x: number, z: number) => number) {
    this.bird = bird;
    this.height = height;
    this.home = this.middle = [x, z];
    this.held = WAYS[bird.kind].held;
    const a = this.dice() * 6.28, { wide } = WAYS[bird.kind];
    this.way = this.dice() < 0.5 ? 1 : -1;
    [this.x, this.z] = [x + wide * Math.cos(a), z - wide * Math.sin(a)];
    this.yaw = a + (this.way * Math.PI) / 2;
    this.y = height(this.x, this.z) + bird.up;
    this.until = 25 + 40 * this.dice();
  }
  private dice(): number {
    return dice(this.bird.seed, this.drawn++, 78);
  }

  step(dt: number) {
    const { pace, wide, beats } = WAYS[this.bird.kind], dx = this.middle[0] - this.x, dz = this.middle[1] - this.z, off = Math.hypot(dx, dz), toward = Math.atan2(-dz, dx);
    this.time += dt;
    let turn: number;
    if (this.going) {
      turn = Math.max(-0.45, Math.min(0.45, 0.8 * wrap(toward - this.yaw)));
      if (off < wide) this.going = false;
    } else {
      // Round the middle, drawn in or let out until it's as far off as it circles.
      const round = toward - (this.way * Math.PI) / 2 + this.way * Math.max(-0.9, Math.min(0.9, (off - wide) / wide));
      turn = Math.max(-0.7, Math.min(0.7, this.way * (pace / wide) + 0.9 * wrap(round - this.yaw)));
      if (this.time > this.until) {
        // On to the next rise of warm air, never far from home.
        const a = this.dice() * 6.28, r = 150 + 450 * this.dice();
        this.middle = [this.home[0] + r * Math.cos(a), this.home[1] + r * Math.sin(a)];
        this.going = true;
        this.until = this.time + 45 + 60 * this.dice();
      }
    }
    this.yaw = wrap(this.yaw + turn * dt);
    this.bank += (Math.atan((turn * pace) / 9.81) - this.bank) * Math.min(1, 1.5 * dt);
    this.x += Math.cos(this.yaw) * pace * dt;
    this.z -= Math.sin(this.yaw) * pace * dt;
    // Up or down toward the height it keeps, and clear of the hill in front.
    const floor = Math.max(this.height(this.x, this.z), this.height(this.x + Math.cos(this.yaw) * pace * 4, this.z - Math.sin(this.yaw) * pace * 4)), want = floor + this.bird.up * (0.85 + 0.15 * Math.sin(this.time * 0.07 + this.bird.seed));
    const rate = Math.max(-2, Math.min(this.y < floor + CLEAR ? 8 : 2.5, 0.25 * (want - this.y)));
    this.climb += (rate / pace - this.climb) * Math.min(1, 1.2 * dt);
    this.y = Math.max(this.y + this.climb * pace * dt, this.height(this.x, this.z) + CLEAR * 0.5);
    const beatsNow = Math.floor(this.time / 4.5 + this.bird.seed) % 9 < beats * 9 || rate > 2.2;
    this.effort += ((beatsNow ? 1 : 0) - this.effort) * Math.min(1, 2.5 * dt);
    this.beat = (this.beat + dt * (this.bird.kind === "raven" ? 17 : 13)) % (2 * Math.PI);
  }
}
