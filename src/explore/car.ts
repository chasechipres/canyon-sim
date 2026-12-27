// How the car drives. Simple on purpose: it goes where it's steered, grips less on dirt, slows uphill, and eases off
// before a sharp bend. It follows its road only while nobody is at the wheel. Every number is by feel. No browser or three.js here.
import type { Feel, On, Spot, Trip, Ways } from "./ways.ts";

export interface Hands {
  /** 0 to 1. Backing up is braking on once it has stopped. */
  go: number;
  back: number;
  /** -1 is hard right, 1 is hard left. */
  steer: number;
}

/** Fastest on each, m/s: about 65, 45 and 30 mph. And how hard it can turn, m/s². */
const FEEL: Record<Feel, { top: number; grip: number }> = { paved: { top: 29, grip: 7.5 }, lane: { top: 20, grip: 6 }, dirt: { top: 13.5, grip: 4.6 } };
const ROUGH = { top: 6, grip: 4 };
/** Tightest turn, 1/m, and how far past the edge of a road it can get, m: a shoulder and a ditch, not someone's yard. */
const TIGHT = 0.185;
export const SHOULDER = 6;
/** Share of a bend's fastest that it eases off to with someone at the wheel, so there's grip left to steer with. Metres past the edge
 * at which it's as slow as the ground beside a road makes it. */
const EASY = 0.85, VERGE = 3;
export const BASE = 2.63, TRACK = 1.6;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

export class Car {
  x = 0;
  z = 0;
  /** 0 faces east, and growing turns it north. */
  yaw = 0;
  /** Along the way it faces, m/s. */
  speed = 0;
  /** Where the front wheels point, -1 to 1. */
  wheel = 0;
  /** How it's speeding up and turning, m/s², for how it leans. */
  push = 0;
  side = 0;
  /** Metres driven, for turning the wheels. */
  gone = 0;
  braking = false;
  on: On | null = null;

  private readonly ways: Ways;
  private readonly height: (x: number, z: number) => number;

  constructor(ways: Ways, height: (x: number, z: number) => number) {
    this.ways = ways;
    this.height = height;
  }

  get heading(): Spot {
    return [Math.cos(this.yaw), -Math.sin(this.yaw)];
  }
  /** Whether it follows its road by itself: when it drives for someone, never while they steer. */
  follows = false;
  /** Where it goes on by itself when roads meet. Straight on without one. */
  trip: Trip | null = null;
  /** The fastest its road allows, m/s. */
  get top(): number {
    return this.rough || !this.on ? ROUGH.top : FEEL[this.on.way.feel].top;
  }
  /** Whether it's on the ground beside the road. */
  get rough(): boolean {
    return !this.on || this.on.over > 0.6;
  }

  /** Stand on a road, in its lane, facing the way nearest to `heading` that goes somewhere. */
  place(on: On, heading: Spot) {
    let [dx, dz] = this.ways.along(on, heading);
    if (this.ways.ahead(on, [dx, dz], 40).ends && !this.ways.ahead(on, [-dx, -dz], 40).ends) [dx, dz] = [-dx, -dz];
    Object.assign(this, { x: on.x - dz * on.way.lane, z: on.z + dx * on.way.lane, yaw: Math.atan2(-dz, dx), speed: 0, wheel: 0, push: 0, side: 0 });
    this.on = this.ways.near(this.x, this.z, 60, this.heading);
  }

  step(dt: number, hands: Hands) {
    for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 1 / 60) this.tick(Math.min(left, 1 / 60), hands);
  }
  private tick(dt: number, { go, back, steer }: Hands) {
    const h = this.heading, on = (this.on = this.ways.near(this.x, this.z, 60, h) ?? this.on), was = this.speed;
    const feel = this.rough || !on ? ROUGH : FEEL[on.way.feel];
    // A wheel on the verge slows it a little, and all of it out there a lot.
    let bend = 0, top = !on || !this.rough ? feel.top : Math.max(ROUGH.top, FEEL[on.way.feel].top * (1 - (on.over - 0.6) / VERGE));
    if (on && this.speed > 0.5) {
      // Ease off for what's coming, and follow the road from here if that's asked.
      const near = this.ways.ahead(on, h, 5 + 0.75 * this.speed, steer, this.trip), k = this.toward(near.x, near.z), far = this.ways.ahead(on, h, 8 + 1.5 * this.speed, steer, this.trip);
      const facing = Math.abs(this.ways.along(on, h)[0] * h[0] + this.ways.along(on, h)[1] * h[1]);
      const over = this.ways.ahead(on, h, 6, 0, this.trip).ends; // the road stops here: turn round in it
      if (this.follows) bend = over ? TIGHT : k * (on.over > -0.5 ? 1 : clamp((facing - 0.4) / 0.4, 0, 1));
      const sharp = Math.max(this.follows ? Math.abs(k) : 0, far.turn / (6 + 1.5 * this.speed));
      top = Math.min(top, Math.max(5, (this.follows ? 1.15 : EASY) * Math.sqrt(feel.grip / Math.max(sharp, 1e-3))));
      if (near.ends) top = Math.min(top, 5);
    }
    // Speed.
    const climb = (this.height(this.x + 2 * h[0], this.z + 2 * h[1]) - this.height(this.x - 2 * h[0], this.z - 2 * h[1])) / 4;
    let a = 0;
    this.braking = back > 0 && this.speed > 0.3;
    if (this.speed > -0.3 && go > 0) a += this.speed < top ? go * 5.2 * (1 - 0.75 * this.speed / top) : 0;
    else if (go > 0) a += 8 * go;
    if (back > 0) a -= this.speed > 0.3 ? 9 * back : this.speed > -4.5 ? 3 * back : 0;
    if (this.speed > top) a -= Math.min(6, 1.4 * (this.speed - top) + 1);
    const still = !go && !back && Math.abs(this.speed) < 0.5;
    if (!still) a -= 0.4 * 9.81 * clamp(climb, -0.5, 0.5) + Math.sign(this.speed) * (0.5 + 0.02 * Math.abs(this.speed) + (go ? 0 : 0.9));
    this.speed = still ? 0 : this.speed + a * dt;
    if (!go && !back && was * this.speed < 0) this.speed = 0;
    // Steering. Less of it the faster it goes, as far as the tyres hold.
    this.wheel += (clamp(steer, -1, 1) - this.wheel) * Math.min(1, dt * (Math.abs(steer) < Math.abs(this.wheel) ? 9 : 5));
    const v = Math.abs(this.speed), most = Math.min(TIGHT, feel.grip / Math.max(v * v, 1)), own = Math.abs(this.wheel);
    const curve = this.wheel * most + (this.speed > 0 ? (1 - own) * 0.9 * clamp(bend, -most, most) : 0);
    this.yaw = wrap(this.yaw + this.speed * curve * dt);
    this.side += (this.speed * this.speed * curve - this.side) * Math.min(1, 8 * dt);
    this.push += ((this.speed - was) / dt - this.push) * Math.min(1, 8 * dt);
    const [dx, dz] = this.heading;
    this.x += dx * this.speed * dt;
    this.z += dz * this.speed * dt;
    this.gone += this.speed * dt;
    this.hold(dt);
  }
  /** How to turn, 1/m, to reach a spot: left is more than nothing. */
  private toward(x: number, z: number): number {
    const [dx, dz] = this.heading, rx = x - this.x, rz = z - this.z;
    return (2 * (rx * dz - rz * dx)) / Math.max(4, rx * rx + rz * rz);
  }
  /** Not past the shoulder: it runs out of room there, without a bump. */
  private hold(dt: number) {
    const on = this.ways.near(this.x, this.z, 60);
    if (!on || on.over <= SHOULDER) return;
    const back = (on.over - SHOULDER) / on.off;
    this.x += (on.x - this.x) * back;
    this.z += (on.z - this.z) * back;
    // Slower the more it pushes outward, never so slow that it can't turn away.
    const [hx, hz] = this.heading, out = (hx * (this.x - on.x) + hz * (this.z - on.z)) / on.off * Math.sign(this.speed);
    if (Math.abs(this.speed) > 3) this.speed *= Math.exp(-5 * Math.max(0, out) * dt);
  }
}
