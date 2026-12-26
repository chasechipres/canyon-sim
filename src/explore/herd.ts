// What a herd does: graze, look up, wander a little, and move off when something comes too close. For show, and calm: nobody is ever hit,
// because they stay well clear of the roads the car keeps to. No browser or three.js here.
import { dice, type Group } from "./habitat.ts";
import type { Kind } from "./kinds.ts";

export interface Threat {
  x: number;
  z: number;
  /** From how far they look up, and from how far they move away, m. */
  heard: number;
  feared: number;
}
export interface Animal {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  size: number;
  male: boolean;
  young: boolean;
  /** Where in its stride it is, radians. */
  stride: number;
  /** Head down to eat, 0 to 1, and turned to the side, radians. */
  graze: number;
  look: number;
  /** Lying down, 0 to 1. */
  down: number;
  /** A little lighter or darker than the next. */
  tone: number;
  /** What it's doing until when. */
  doing: "eat" | "look" | "walk" | "leave" | "rest";
  until: number;
  to: [number, number];
}

/** Walking and leaving, m/s, how long a stride is at each, m, and the room each wants, m. By feel, from the animal's size. */
const PACE: Record<Kind, { walk: number; run: number; step: number; bound: number; room: number }> = {
  deer: { walk: 1.0, run: 7, step: 1.15, bound: 2.9, room: 3 }, elk: { walk: 1.15, run: 6.5, step: 1.65, bound: 3.6, room: 4 }, moose: { walk: 1.2, run: 4.5, step: 2.1, bound: 3.4, room: 5 },
  coyote: { walk: 1.4, run: 9, step: 0.85, bound: 2.3, room: 3 }, fox: { walk: 1.1, run: 8, step: 0.62, bound: 1.8, room: 3 }, bear: { walk: 1.1, run: 7, step: 1.15, bound: 2.1, room: 5 },
  lion: { walk: 1.1, run: 9, step: 1.15, bound: 3, room: 5 }, crane: { walk: 0.7, run: 2.6, step: 0.95, bound: 1.3, room: 2 },
};
/** Hunters cover ground instead of standing in one place to eat. */
const ROAMS: readonly Kind[] = ["coyote", "fox", "bear", "lion"];
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI)), clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export class Herd {
  readonly group: Group;
  private readonly free: (x: number, z: number) => boolean;
  readonly animals: Animal[] = [];
  /** Middle of where they feed. */
  home: [number, number];
  private time = 0;
  private drawn = 0;
  private calmAt = 0;

  /** @param free whether an animal may stand at a spot */
  constructor(group: Group, x: number, z: number, free: (x: number, z: number) => boolean) {
    this.group = group;
    this.free = free;
    this.home = [x, z];
    const { grown, males, young } = group, facing = this.dice() * 6.28;
    for (let k = 0; k < grown + young; k++) {
      const [ax, az] = this.room(k);
      this.animals.push({
        x: ax, z: az, yaw: facing + (this.dice() - 0.5) * 3, speed: 0, size: k < males ? 1.1 : 0.94 + 0.1 * this.dice(), male: k < males, young: k >= grown, stride: this.dice() * 6.28,
        graze: 1, look: 0, down: 0, tone: 0.86 + 0.28 * this.dice(), doing: this.dice() < 0.75 ? "eat" : "look", until: this.dice() * 9, to: [ax, az],
      });
    }
    for (const a of this.animals) if (this.dice() < group.rest) Object.assign(a, { doing: "rest", graze: 0, down: 1, until: 20 + 100 * this.dice() });
  }
  /** A free spot near the middle, clear of the others. */
  private room(k: number): [number, number] {
    const room = PACE[this.group.kind].room, [x, z] = this.home;
    let at: [number, number] = [x, z];
    for (let t = 0; t < 25; t++) {
      const r = room * (k ? 1.5 : 0.5) * Math.sqrt(k + 0.7 * t + this.dice()), a = this.dice() * 6.28;
      at = [x + r * Math.cos(a), z + r * Math.sin(a)];
      if (this.free(...at) && this.animals.every((o) => Math.hypot(o.x - at[0], o.z - at[1]) > room)) break;
    }
    return at;
  }
  /** More is known about the ground: whoever stands where they can't goes to the nearest place they can. */
  settle() {
    for (const a of this.animals) for (let t = 0; t < 60 && !this.free(a.x, a.z); t++) {
      const r = 1 + 0.5 * t, way = this.dice() * 6.28, x = a.x + r * Math.cos(way), z = a.z + r * Math.sin(way);
      if (this.free(x, z)) [a.x, a.z] = a.to = [x, z];
    }
  }
  /** How far the herd reaches from its middle, m, bar a few strays. */
  get spread(): number {
    const off = this.animals.map((a) => Math.hypot(a.x - this.home[0], a.z - this.home[1])).sort((a, b) => a - b);
    return off[Math.floor(0.85 * (off.length - 1))];
  }
  /** Their middle is where they are, wherever they were going. */
  private gather() {
    const mean = (k: "x" | "z") => this.animals.reduce((t, a) => t + a[k], 0) / this.animals.length;
    this.home = [mean("x"), mean("z")];
  }
  /** Someone has come to look: stay about here for a bit, and one or two on their own get up. */
  stay(seconds: number) {
    // On their way out? They stop where they are.
    if (this.animals.some((a) => a.doing === "leave")) this.gather();
    for (const a of this.animals) if (a.doing === "leave") a.doing = "walk";
    if (this.animals.length < 3) for (const a of this.animals) if (a.doing === "rest") Object.assign(a, { doing: "look", down: 0 });
    for (const a of this.animals) if (a.doing === "walk" || a.until < this.time + seconds) {
      if (a.doing === "walk") a.doing = "look";
      a.until = this.time + seconds * (0.6 + 0.8 * this.dice());
    }
  }
  /** Times it has been moved, for looking after a herd now and then. */
  steps = 0;
  private dice(): number {
    return dice(this.group.seed, this.drawn++, 77);
  }

  /** The way to go to get away from it that keeps off roads and out of yards. */
  private wayOut(t: Threat): [number, number] {
    const [hx, hz] = this.home, away = Math.atan2(hz - t.z, hx - t.x);
    let best: [number, number] = this.home, most = -Infinity;
    for (let k = 0; k < 12; k++) {
      const a = away + ((k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI) / 6, far = 70 + 50 * this.dice();
      let score = Math.cos(a - away) * 2 + 0.4 * this.dice();
      for (const d of [0.25, 0.5, 0.75, 1]) if (!this.free(hx + Math.cos(a) * far * d, hz + Math.sin(a) * far * d)) score -= 2;
      if (score > most) [most, best] = [score, [hx + Math.cos(a) * far, hz + Math.sin(a) * far]];
    }
    return best;
  }

  step(dt: number, threat: Threat | null) {
    this.time += dt;
    const { kind } = this.group, pace = PACE[kind];
    let near = Infinity;
    if (threat) for (const a of this.animals) near = Math.min(near, Math.hypot(a.x - threat.x, a.z - threat.z));
    if (threat && near < threat.feared && this.time > this.calmAt) {
      this.gather(); // scared again on the way, they'd else trail further behind each time
      const to = this.wayOut(threat), [hx, hz] = this.home;
      this.calmAt = this.time + 7;
      this.home = to;
      this.animals.forEach((a, k) => {
        a.doing = "leave";
        a.until = this.time + 0.15 + 0.9 * this.dice() + 0.03 * k; // one goes, then all of them
        a.to = [to[0] + (a.x - hx) * 0.8, to[1] + (a.z - hz) * 0.8];
      });
    }
    for (const a of this.animals) this.one(a, dt, near < (threat?.heard ?? 0) ? threat : null, pace);
  }

  private one(a: Animal, dt: number, threat: Threat | null, pace: (typeof PACE)[Kind]) {
    const { time } = this, ease = (v: number, to: number, rate: number) => v + (to - v) * Math.min(1, rate * dt);
    let want = 0, graze = 0, look = 0, turn = a.yaw;
    if (a.doing === "leave" || a.doing === "walk") {
      const dx = a.to[0] - a.x, dz = a.to[1] - a.z, far = Math.hypot(dx, dz), leaving = a.doing === "leave";
      if (leaving && time < a.until) graze = 0; // it has looked up, and goes in a moment
      else if (far < 1.5 || (!leaving && time > a.until)) {
        a.doing = leaving ? "look" : "eat";
        a.until = time + 3 + 6 * this.dice();
      } else {
        turn = Math.atan2(-dz, dx);
        want = leaving ? pace.run * Math.min(1, 0.25 + far / 25) : pace.walk;
      }
    } else if (threat) {
      // Heads up, turned to whatever is coming.
      const toward = wrap(Math.atan2(-(threat.z - a.z), threat.x - a.x) - a.yaw);
      look = clamp(toward, -1.5, 1.5);
      if (Math.abs(toward) > 2) turn = a.yaw + clamp(toward, -1, 1) * 0.5;
      a.doing = "look";
      a.until = Math.max(a.until, time + 1 + 3 * this.dice() * dt);
    } else if (a.doing === "rest") {
      look = 0.5 * Math.sin(time * 0.25 + 7 * a.tone);
      if (time > a.until) [a.doing, a.until] = this.dice() < this.group.rest * 1.5 ? ["rest", time + 60] : ["look", time + 4];
    } else if (a.doing === "eat") {
      graze = 1;
      look = 0.25 * Math.sin(time * 0.35 + a.stride);
    } else look = 0.9 * Math.sin(time * 0.4 + 7 * a.tone);
    if (!threat && (a.doing === "eat" || a.doing === "look") && time > a.until) {
      const next = this.dice();
      a.until = time + 5 + 12 * this.dice();
      const roams = ROAMS.includes(this.group.kind);
      if (next < 0.3) a.doing = "look";
      else if (next < (roams ? 0.85 : 0.62)) {
        // A few steps to the next mouthful, not far from the rest.
        const r = (4 + 9 * this.dice()) * (roams ? 2.5 : 1), way = this.dice() * 6.28, x = a.x + 0.25 * (this.home[0] - a.x) + r * Math.cos(way), z = a.z + 0.25 * (this.home[1] - a.z) + r * Math.sin(way);
        if (this.free(x, z)) {
          a.doing = "walk";
          a.to = [x, z];
        }
      } else a.doing = "eat";
    }
    // Room for each other.
    if (want) for (const o of this.animals) {
      const dx = a.x - o.x, dz = a.z - o.z, d = Math.hypot(dx, dz);
      if (o !== a && d < pace.room && d > 0.01) turn += 0.6 * Math.sign(wrap(Math.atan2(-dz, dx) - turn)) * (1 - d / pace.room);
    }
    // Up on its feet first.
    a.down = Math.min(1, Math.max(0, a.down + (a.doing === "rest" ? dt / 2.5 : -dt / (a.doing === "leave" ? 0.5 : 1.6))));
    if (a.down > 0.05) want = 0;
    a.speed = ease(a.speed, want, want > a.speed ? 2.2 : 3.5);
    a.yaw = wrap(a.yaw + clamp(wrap(turn - a.yaw) * 3, -2.6, 2.6) * dt * (want || look ? 1 : 0));
    const x = a.x + Math.cos(a.yaw) * a.speed * dt, z = a.z - Math.sin(a.yaw) * a.speed * dt;
    if (this.free(x, z) || !this.free(a.x, a.z)) [a.x, a.z] = [x, z];
    else {
      a.speed = 0;
      if (a.doing !== "leave" || time > a.until + 1) [a.doing, a.until] = ["look", time + 3];
    }
    const run = clamp((a.speed - pace.walk) / (pace.run - pace.walk), 0, 1);
    a.stride = (a.stride + (2 * Math.PI * a.speed * dt) / ((pace.step + (pace.bound - pace.step) * run) * a.size)) % (2 * Math.PI);
    a.graze = ease(a.graze, a.speed > 0.4 ? 0.15 * (1 - run) : graze, graze ? 1.3 : 3.2);
    a.look = ease(a.look, a.speed > 0.4 ? 0 : look, 2.4);
  }

  /** How hard it's moving: 0 standing, 1 a walk, 2 a run. */
  effort(a: Animal): number {
    const { walk, run } = PACE[this.group.kind];
    return a.speed < walk ? a.speed / walk : 1 + (a.speed - walk) / (run - walk);
  }
}
