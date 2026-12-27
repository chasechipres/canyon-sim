import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { TILT, about, type Ground } from "../src/scene/grip.ts";
import { AGAIN, Mover } from "../src/scene/mover.ts";
import { Touch } from "../src/scene/touch.ts";

// Steep made-up hills, 0 to 500 m, with slopes up to about 38 degrees.
const heightAt = (x: number, z: number) => 250 + 180 * Math.sin(x / 260) * Math.cos(z / 310) + 70 * Math.sin(z / 150);
/** Anyone may go 6000 m each way. */
const past = (x: number, z: number) => (Math.abs(x) > Math.abs(z) ? { by: Math.abs(x) - 6000, x: Math.sign(x), z: 0 } : { by: Math.abs(z) - 6000, x: 0, z: Math.sign(z) });
const land: Ground = {
  past, heightAt,
  hit(ray) {
    const p = new THREE.Vector3();
    for (let t = 0, last = 0; t < 30000; last = t, t += Math.max(1, Math.min(40, (p.y - heightAt(p.x, p.z)) * 0.4))) {
      ray.at(t, p);
      if (Math.abs(p.x) > 6000 || Math.abs(p.z) > 6000) {
        if (p.y > 500 || t > 20000) { if (ray.direction.y > 0 || t > 20000) return null; }
        continue;
      }
      if (p.y >= heightAt(p.x, p.z)) continue;
      let a = last, b = t;
      for (let k = 0; k < 40; k++) {
        const mid = (a + b) / 2;
        ray.at(mid, p);
        if (p.y < heightAt(p.x, p.z)) b = mid;
        else a = mid;
      }
      return ray.at(b, p);
    }
    return null;
  },
};

const W = 390, H = 660; // an iPhone, inside another app's browser
let clock = 0;
beforeEach(() => {
  clock = 1000;
  mock.method(performance, "now", () => clock);
  Object.assign(globalThis, { document: { activeElement: null } });
});
afterEach(() => mock.restoreAll());

function phone(at: [number, number, number], aim: [number, number, number]) {
  const canvas = Object.assign(new EventTarget(), { clientHeight: H, getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }) }) as unknown as HTMLElement;
  const camera = new THREE.PerspectiveCamera(55, W / H, 3, 40000), taps: [number, number][] = [];
  camera.position.set(...at);
  const mover = new Mover(canvas, camera, land, () => 4), touch = new Touch(mover), { target } = mover;
  target.set(...aim);
  mover.onTap = (x, y) => taps.push([x, y]);
  const frame = (n = 1) => {
    for (; n > 0; n--) {
      clock += 16;
      touch.step();
      mover.update(0.016);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      assert.ok(camera.position.y >= heightAt(camera.position.x, camera.position.z) + 3.99, "under the ground");
      assert.ok([...camera.position, ...target].every(Number.isFinite));
    }
  };
  frame();
  let first = -1;
  const send = (type: string, id: number, x: number, y: number) => {
    if (type === "pointerdown" && first < 0) first = id;
    const e = Object.assign(new Event(type), { pointerType: "touch", pointerId: id, isPrimary: id === first, clientX: x, clientY: y });
    canvas.dispatchEvent(Object.defineProperty(e, "timeStamp", { value: clock }));
    if (type === "pointerup" || type === "pointercancel") first = -1;
  };
  /** Fingers go down, along their paths and up. */
  const swipe = (paths: [number, number, number, number][], steps = 20, after = 0) => {
    paths.forEach(([x, y], k) => send("pointerdown", k, x, y));
    frame();
    for (let s = 1; s <= steps; s++) {
      paths.forEach(([x, y, x1, y1], k) => send("pointermove", k, x + ((x1 - x) * s) / steps, y + ((y1 - y) * s) / steps));
      frame();
    }
    frame(after); // held still
    paths.forEach(([, , x, y], k) => send("pointerup", k, x, y));
  };
  const under = (x: number, y: number) => {
    const r = new THREE.Raycaster();
    r.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, 1 - (y / H) * 2), camera);
    return land.hit(r.ray);
  };
  /** Where a spot on the ground is on the screen. */
  const seen = (p: THREE.Vector3) => {
    const v = p.clone().project(camera);
    return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H] as const;
  };
  const pose = () => {
    const d = target.clone().sub(camera.position);
    return { yaw: Math.atan2(d.x, -d.z), pitch: Math.atan2(-d.y, Math.hypot(d.x, d.z)) };
  };
  const stop = () => {
    touch.stop();
    mover.stop();
  };
  return { camera, target, mover, stop, taps, frame, send, swipe, under, seen, pose };
}
const HIGH: Parameters<typeof phone> = [[0, 1500, 1500], [0, 250, 0]], LOW: Parameters<typeof phone> = [[0, 700, 900], [0, 350, -300]];
const near = (a: number, b: number, by: number, what = "") => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);

test("one finger: the ground stays under it, and the view doesn't turn or change height", () => {
  for (const [x, y, x1, y1] of [[200, 400, 90, 560], [100, 600, 300, 330], [300, 300, 60, 400]] as const) {
    const p = phone(...HIGH), before = p.pose(), height = p.camera.position.y;
    p.send("pointerdown", 1, x, y);
    p.frame();
    p.send("pointermove", 1, x + 9, y); // past the slop: it takes hold here
    p.frame();
    const held = p.under(x + 9, y)!;
    for (let k = 1; k <= 10; k++) {
      p.send("pointermove", 1, x + 9 + ((x1 - x - 9) * k) / 10, y + ((y1 - y) * k) / 10);
      p.frame();
      const [sx, sy] = p.seen(held);
      near(sx, x + 9 + ((x1 - x - 9) * k) / 10, 0.5, "across");
      near(sy, y + ((y1 - y) * k) / 10, 0.5, "down");
    }
    near(p.pose().yaw, before.yaw, 1e-6);
    near(p.pose().pitch, before.pitch, 1e-6);
    near(p.camera.position.y, height, 1e-6);
  }
});

test("pinch: zooms toward the ground between the fingers, and back out to the same place", () => {
  const p = phone(...HIGH), before = p.pose();
  p.send("pointerdown", 1, 220, 420);
  p.send("pointerdown", 2, 300, 420);
  p.frame();
  for (let k = 1; k <= 10; k++) {
    const at = p.camera.position.clone();
    p.send("pointermove", 1, 220 - k, 420);
    p.send("pointermove", 2, 300 + k, 420);
    p.frame();
    assert.ok(p.camera.position.distanceTo(at) < 60, "it leapt as the pinch began");
  }
  const start = p.camera.position.clone(), first = p.pose().pitch, held = p.under(260, 420)!, far = held.distanceTo(start);
  const to = (half: number) => {
    p.send("pointermove", 1, 260 - half, 420);
    p.send("pointermove", 2, 260 + half, 420);
    p.frame();
  };
  to(100);
  near(p.camera.position.distanceTo(held) / far, 0.5, 0.01, "twice as wide is half as far");
  p.seen(held).forEach((v, k) => near(v, [260, 420][k], 0.5));
  near(p.pose().yaw, before.yaw, 1e-6);
  assert.ok(p.pose().pitch < before.pitch && p.pose().pitch > before.pitch - 0.15, "a little flatter, closer in");
  to(50);
  near(p.camera.position.distanceTo(start), 0, 0.5, "back where it was");
  near(p.pose().pitch, first, 1e-6);
});

test("twist: turns the way the fingers do, about the ground between them", () => {
  const p = phone(...HIGH), before = p.pose(), held = p.under(195, 400)!;
  const at = (turn: number) => {
    p.send("pointermove", 1, 195 - 80 * Math.cos(turn), 400 - 80 * Math.sin(turn));
    p.send("pointermove", 2, 195 + 80 * Math.cos(turn), 400 + 80 * Math.sin(turn));
    p.frame();
  };
  p.send("pointerdown", 1, 115, 400);
  p.send("pointerdown", 2, 275, 400);
  for (let k = 1; k <= 40; k++) at((k / 40) * 1.7); // clockwise, past a quarter turn
  near(before.yaw - p.pose().yaw, 1.7, 0.2, "turned");
  near(p.pose().pitch, before.pitch, 1e-6);
  p.seen(held).forEach((v, k) => near(v, [195, 400][k], 2));
});

test("a pinch that wobbles doesn't turn the view", () => {
  const p = phone(...HIGH), before = p.pose();
  p.swipe([[180, 400, 110, 394], [220, 400, 290, 408]], 20, 10);
  near(p.pose().yaw, before.yaw, 1e-6);
});

test("two fingers up tilt toward the horizon, down look from above, about the middle of the picture", () => {
  const p = phone(...HIGH), before = p.pose(), middle = p.under(W / 2, H / 2)!;
  p.swipe([[150, 400, 153, 280], [250, 410, 249, 296]]);
  assert.ok(p.pose().pitch < before.pitch - 0.3, "flatter");
  near(p.pose().yaw, before.yaw, 1e-6);
  p.seen(middle).forEach((v, k) => near(v, [W / 2, H / 2][k], 1));
  p.swipe([[150, 100, 150, 640], [250, 100, 250, 640]]);
  near(p.pose().pitch, TILT[1], 1e-3, "straight down, no further");
  near(p.pose().yaw, before.yaw, 1e-6);
  p.swipe([[150, 640, 150, 60], [250, 640, 250, 60]]);
  assert.ok(p.pose().pitch >= TILT[0] - 1e-6, "never up at the sky");
});

test("a tap waits for a second one; a double tap zooms in and lights nothing", () => {
  const p = phone(...HIGH), start = p.camera.position.clone();
  p.swipe([[200, 400, 203, 401]], 2);
  assert.equal(p.taps.length, 0);
  p.frame(Math.ceil(AGAIN / 16) + 1);
  assert.deepEqual(p.taps, [[203, 401]]);
  near(p.camera.position.distanceTo(start), 0, 1e-6);

  const held = p.under(120, 450)!, far = held.distanceTo(start);
  p.swipe([[120, 450, 120, 450]], 2);
  p.frame(5);
  p.swipe([[122, 452, 122, 452]], 2);
  p.frame(60);
  assert.equal(p.taps.length, 1);
  near(p.camera.position.distanceTo(held) / far, 0.5, 0.02, "half as far");
});

test("two taps in different places are two taps", () => {
  const p = phone(...HIGH);
  p.swipe([[100, 400, 100, 400]], 2);
  p.swipe([[250, 500, 250, 500]], 2);
  p.frame(30);
  assert.deepEqual(p.taps, [[100, 400], [250, 500]]);
});

test("double tap, hold and slide: down zooms in, up zooms out", () => {
  for (const [y, closer] of [[520, true], [280, false]] as const) {
    const p = phone(...HIGH), held = p.under(200, 400)!, far = held.distanceTo(p.camera.position);
    p.swipe([[200, 400, 200, 400]], 2);
    p.swipe([[200, 400, 200, y]], 15, 10);
    p.frame(40);
    assert.equal(p.camera.position.distanceTo(held) < far * (closer ? 0.6 : 1), closer);
    assert.equal(p.taps.length, 0);
  }
});

test("a flick carries on and dies down; a finger held still first doesn't, and a touch stops it", () => {
  const p = phone(...HIGH);
  p.swipe([[200, 350, 200, 500]], 8);
  const let_go = p.camera.position.clone();
  p.frame(10);
  const later = p.camera.position.clone();
  assert.ok(later.distanceTo(let_go) > 30);
  p.send("pointerdown", 9, 100, 100);
  p.frame(20);
  near(p.camera.position.distanceTo(later), 0, 1e-6, "stopped");
  p.send("pointerup", 9, 100, 100);

  const q = phone(...HIGH);
  q.swipe([[200, 350, 200, 500]], 8, 10);
  const still = q.camera.position.clone();
  q.frame(20);
  near(q.camera.position.distanceTo(still), 0, 1e-6);
});

test("lifting one finger of a pinch leaves the other moving the ground, with no jump and no tap", () => {
  const p = phone(...HIGH);
  p.send("pointerdown", 1, 150, 400);
  p.send("pointerdown", 2, 250, 400);
  for (let k = 1; k <= 10; k++) {
    p.send("pointermove", 1, 150 - 3 * k, 400);
    p.send("pointermove", 2, 250 + 3 * k, 400);
    p.frame();
  }
  p.frame(10);
  const at = p.camera.position.clone();
  p.send("pointerup", 2, 280, 400);
  p.frame(3);
  near(p.camera.position.distanceTo(at), 0, 1e-6, "no jump");
  p.send("pointermove", 1, 120, 412);
  p.frame();
  const held = p.under(120, 412)!;
  p.send("pointermove", 1, 160, 500);
  p.frame();
  p.seen(held).forEach((v, k) => near(v, [160, 500][k], 0.5));
  p.send("pointerup", 1, 160, 500);
  p.frame(40);
  assert.equal(p.taps.length, 0);
});

test("a touch the phone takes away does nothing, and the next one works", () => {
  const p = phone(...HIGH), at = p.camera.position.clone();
  p.send("pointerdown", 1, 5, 400);
  p.send("pointercancel", 1, 5, 400);
  p.frame(40);
  assert.equal(p.taps.length, 0);
  near(p.camera.position.distanceTo(at), 0, 1e-6);
  // One that never said goodbye.
  p.send("pointerdown", 2, 100, 400);
  p.frame();
  p.send("pointercancel", 3, 0, 0);
  p.swipe([[200, 400, 200, 500]], 10, 10);
  assert.ok(p.camera.position.distanceTo(at) > 50);
});

test("at the limit it gives a little, less and less, and comes back when let go, whichever way it looks", () => {
  for (const yaw of [0, 1.2, 2.6]) {
    const p = phone([5000 - 900 * Math.sin(yaw), 900, 900 * Math.cos(yaw)], [5000, 250, 0]), out = () => past(...about(land, p.mover.pose)).by;
    let last = p.camera.position.x, most = 0;
    // Pull the ground west, over and over: that takes the view east, past the limit at 6000.
    for (let k = 0; k < 6; k++) {
      p.send("pointerdown", 0, W / 2, 330);
      for (let s = 0; s <= 30; s++) {
        p.send("pointermove", 0, W / 2 - 6 * s * Math.cos(yaw), 330 + 6 * s * Math.sin(yaw));
        p.frame();
        assert.ok(Math.abs(p.camera.position.x - last) < 160, `a leap of ${p.camera.position.x - last} m`);
        last = p.camera.position.x;
        most = Math.max(most, out());
      }
      p.send("pointerup", 0, W / 2 - 180 * Math.cos(yaw), 330 + 180 * Math.sin(yaw));
      p.frame(4);
      last = p.camera.position.x;
    }
    assert.ok(most > 40 && most < 355, `${most} m past it at most, facing ${yaw}`);
    p.frame(120);
    assert.ok(out() < 5, `still ${out()} m past it`);
  }
});

test("near the ground, over hills, at the sky and past the map's edge: above ground, on the map, and no leaps", () => {
  let n = 7;
  const luck = () => (n = (n * 48271) % 2147483647) / 2147483647;
  for (const from of [HIGH, LOW, [[300, heightAt(300, 400) + 12, 400], [300, heightAt(300, 400) - 40, -900]] as Parameters<typeof phone>, [[5800, 900, 0], [5990, 260, 10]] as Parameters<typeof phone>]) {
    const p = phone(...from);
    for (let k = 0; k < 150; k++) {
      const fingers = luck() < 0.5 ? 1 : 2, x = () => 20 + luck() * (W - 40), y = () => 20 + luck() * (H - 40);
      const last = p.camera.position.clone(), up = Math.max(40, last.y - heightAt(last.x, last.z));
      p.swipe(Array.from({ length: fingers }, () => [x(), y(), x(), y()]), 12);
      p.frame(3);
      p.stop();
      p.frame(20);
      const level = Math.hypot(p.camera.position.x - last.x, p.camera.position.z - last.z);
      if (fingers === 1) assert.ok(level < 60 * up + 3000, `${level} m in one swipe from ${up} m up`);
      const { pitch } = p.pose();
      assert.ok(pitch > TILT[0] - 0.01 && pitch < 1.56, `pitch ${pitch}`);
      const { x: cx, y: cy, z: cz } = p.camera.position, most = 6400 + 3 * (cy - heightAt(cx, cz)); // outside, looking in
      assert.ok(cy < 16600 && Math.abs(cx) < most && Math.abs(cz) < most, `standing at ${[cx, cy, cz]}`);
    }
  }
});
