// The mouse, the wheel and the keys, how steep the view is from how far away, flights, and the sway around a fire.
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { Drift, fits, reached, type Subject } from "../src/scene/drift.ts";
import { Flight } from "../src/scene/flight.ts";
import { TILT, clear, eased, flattest, natural, stand, type Ground } from "../src/scene/grip.ts";
import { Mouse } from "../src/scene/mouse.ts";
import { AGAIN, Mover } from "../src/scene/mover.ts";
import type { View } from "../src/scene/view.ts";

const heightAt = (x: number, z: number) => 250 + 180 * Math.sin(x / 260) * Math.cos(z / 310) + 70 * Math.sin(z / 150);
const land: Ground = {
  edge: { west: -9000, east: 9000, north: -9000, south: 9000 }, heightAt,
  hit(ray) {
    const p = new THREE.Vector3();
    for (let t = 0, last = 0; t < 40000; last = t, t += Math.max(1, Math.min(40, (p.y - heightAt(p.x, p.z)) * 0.4))) {
      ray.at(t, p);
      if (p.y > 505 && ray.direction.y >= 0) return null;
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
const W = 1440, H = 810;
let clock = 0;
beforeEach(() => {
  clock = 1000;
  mock.method(performance, "now", () => clock);
});
afterEach(() => mock.restoreAll());
const near = (a: number, b: number, by: number, what = "") => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);

function desk(at: [number, number, number] = [0, 1500, 1500], aim: [number, number, number] = [0, 250, 0]) {
  const canvas = Object.assign(new EventTarget(), { clientHeight: H, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }) }) as unknown as HTMLElement;
  const camera = new THREE.PerspectiveCamera(40, W / H, 3, 40000), page = new EventTarget(), clicks: [number, number][] = [];
  camera.position.set(...at);
  const mover = new Mover(canvas, camera, land, () => 4), mouse = new Mouse(mover, page), { target } = mover;
  target.set(...aim);
  mover.onTap = (x, y) => clicks.push([x, y]);
  const frame = (n = 1) => {
    for (; n > 0; n--) {
      clock += 16;
      mouse.step(0.016);
      mover.update(0.016);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      assert.ok(camera.position.y >= heightAt(camera.position.x, camera.position.z) + 3.99, "under the ground");
    }
  };
  frame();
  const send = (type: string, x: number, y: number, more: object = {}) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, deltaMode: 0, deltaX: 0, ...more }));
  const drag = (x: number, y: number, x1: number, y1: number, more: object = {}, after = 10) => {
    send("pointerdown", x, y, more);
    frame();
    for (let k = 1; k <= 20; k++) {
      send("pointermove", x + ((x1 - x) * k) / 20, y + ((y1 - y) * k) / 20);
      frame();
    }
    frame(after); // held still, so it's no flick
    send("pointerup", x1, y1, more);
    frame();
  };
  const key = (type: "keydown" | "keyup", k: string, shiftKey = false) => page.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { key: k, shiftKey }));
  const under = (x: number, y: number) => {
    const r = new THREE.Raycaster();
    r.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, 1 - (y / H) * 2), camera);
    return land.hit(r.ray)!;
  };
  const seen = (p: THREE.Vector3) => {
    const v = p.clone().project(camera);
    return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H] as const;
  };
  return { camera, target, mover, clicks, frame, send, drag, key, under, seen, pose: () => mover.pose };
}

test("a drag moves the ground with the mouse, and turns nothing", () => {
  const p = desk(), before = p.pose();
  p.send("pointerdown", 700, 400);
  p.frame();
  p.send("pointermove", 707, 400);
  p.frame();
  const held = p.under(707, 400);
  for (const [x, y] of [[600, 500], [300, 650], [900, 420]]) {
    p.send("pointermove", x, y);
    p.frame();
    p.seen(held).forEach((v, k) => near(v, [x, y][k], 0.5));
  }
  near(p.pose().yaw, before.yaw, 1e-6);
  near(p.pose().pitch, before.pitch, 1e-6);
  p.frame(10);
  p.send("pointerup", 900, 420);
  p.frame(30);
  p.seen(held).forEach((v, k) => near(v, [900, 420][k], 0.5));
  assert.equal(p.clicks.length, 0);
});

test("the wheel zooms toward the ground under the pointer, smoothly, and out again", () => {
  const p = desk(), start = p.camera.position.clone(), held = p.under(1000, 500), far = held.distanceTo(start);
  let last = far;
  for (let k = 0; k < 4; k++) p.send("wheel", 1000, 500, { deltaY: -100 });
  for (let k = 0; k < 40; k++) {
    p.frame();
    const now = held.distanceTo(p.camera.position);
    assert.ok(now <= last + 1e-6 && now > last * 0.8, "no jump");
    last = now;
  }
  near(last / far, Math.exp(-0.64), 0.02);
  p.seen(held).forEach((v, k) => near(v, [1000, 500][k], 1));
  for (let k = 0; k < 4; k++) p.send("wheel", 1000, 500, { deltaY: 100 });
  p.frame(60);
  near(p.camera.position.distanceTo(start), 0, 0.05 * far, "back about where it was");
});

test("a trackpad's pinch zooms by as much as the fingers open, and a long scroll out stops at the furthest", () => {
  const p = desk(), held = p.under(720, 405), far = held.distanceTo(p.camera.position);
  for (let k = 0; k < 35; k++) {
    p.send("wheel", 720, 405, { deltaY: -2, ctrlKey: true });
    p.frame();
  }
  p.frame(30);
  near(held.distanceTo(p.camera.position) / far, 0.5, 0.03);
  p.mover.furthest = 6000;
  for (let k = 0; k < 60; k++) {
    p.send("wheel", 720, 405, { deltaY: 200 });
    p.frame();
  }
  p.frame(30);
  const out = p.camera.position.distanceTo(p.under(720, 405));
  assert.ok(out > 5000 && out < 6600, `${out} m away`);
  assert.ok(p.pose().pitch > 0.7, "looking well down from there");
});

test("Shift and drag, or the middle button, turns and tilts about the middle; down is toward the horizon", () => {
  for (const how of [{ shiftKey: true }, { button: 1 }]) {
    const p = desk(), before = p.pose(), middle = p.under(W / 2, H / 2);
    p.drag(700, 300, 700, 380, how);
    assert.ok(p.pose().pitch < before.pitch - 0.15);
    near(p.pose().yaw, before.yaw, 1e-6);
    p.seen(middle).forEach((v, k) => near(v, [W / 2, H / 2][k], 1));
    p.drag(700, 300, 900, 300, how);
    assert.ok(Math.abs(p.pose().yaw - before.yaw) > 0.5);
    p.drag(700, 700, 700, 10, how);
    near(p.pose().pitch, TILT[1], 1e-3);
    assert.equal(p.clicks.length, 0);
  }
});

test("Ctrl and drag looks around without moving; a right drag down comes closer", () => {
  const p = desk(), at = p.camera.position.clone(), before = p.pose();
  p.drag(700, 300, 900, 300, { ctrlKey: true });
  near(p.camera.position.distanceTo(at), 0, 1e-6);
  assert.ok(p.pose().yaw < before.yaw - 0.1);
  const q = desk(), held = q.under(500, 500), far = held.distanceTo(q.camera.position);
  q.drag(500, 500, 500, 640, { button: 2 });
  assert.ok(held.distanceTo(q.camera.position) < 0.7 * far);
  q.frame(60);
  assert.equal(q.clicks.length, 0);
});

test("a click waits for a second one; a double click comes closer, the right button's goes back", () => {
  const p = desk(), click = (button = 0) => {
    p.send("pointerdown", 600, 450, { button });
    p.frame();
    p.send("pointerup", 600, 450, { button });
  };
  click();
  assert.equal(p.clicks.length, 0);
  p.frame(Math.ceil(AGAIN / 16) + 1);
  assert.deepEqual(p.clicks, [[600, 450]]);
  const held = p.under(600, 450), far = held.distanceTo(p.camera.position);
  click();
  p.frame(4);
  click();
  p.frame(60);
  near(held.distanceTo(p.camera.position) / far, 0.5, 0.02);
  click(2);
  p.frame(4);
  click(2);
  p.frame(60);
  near(held.distanceTo(p.camera.position) / far, 1, 0.05);
  assert.equal(p.clicks.length, 1);
});

test("the arrows move, with Shift they turn and tilt, and they stop when let go", () => {
  const p = desk(), at = p.camera.position.clone(), before = p.pose();
  p.key("keydown", "ArrowUp");
  p.frame(60);
  p.key("keyup", "ArrowUp");
  p.frame(40);
  assert.ok(p.camera.position.z < at.z - 300, "north");
  near(p.pose().yaw, before.yaw, 1e-6);
  const still = p.camera.position.clone();
  p.frame(20);
  near(p.camera.position.distanceTo(still), 0, 1e-6);
  p.key("keydown", "ArrowRight", true);
  p.key("keydown", "ArrowDown", true);
  p.frame(30);
  p.key("keyup", "ArrowRight");
  p.key("keyup", "ArrowDown");
  p.frame(40);
  assert.ok(p.pose().yaw > before.yaw + 0.2 && p.pose().pitch < before.pitch - 0.1);
  const far = p.mover.reach;
  p.key("keydown", "PageUp");
  p.frame(30);
  p.key("keyup", "PageUp");
  p.frame(40);
  assert.ok(p.mover.reach < 0.8 * far, "closer");
});

test("while something else has the camera, the mouse, the wheel and the keys leave it alone", () => {
  const p = desk(), at = p.camera.position.clone();
  p.mover.busy = true;
  p.drag(700, 300, 900, 600);
  p.send("wheel", 700, 300, { deltaY: -300 });
  p.key("keydown", "ArrowUp");
  p.frame(30);
  near(p.camera.position.distanceTo(at), 0, 1e-6);
});

test("steeper from further away and back again; straight down stays so; close to the ground it can look up", () => {
  const out = eased(0.5, 1500, 8000);
  assert.ok(out > 0.85 && out < 1.2);
  near(eased(out, 8000, 1500), 0.5, 1e-9);
  near(eased(Math.PI / 2, 1500, 8000), Math.PI / 2, 1e-9);
  near(eased(0.2, 300, 900), 0.2, 1e-9, "nothing changes close in");
  assert.ok(eased(0.46, 4200, 400) >= 0.45, "never flatter than natural by itself");
  assert.ok(flattest(100) < 0 && flattest(1500) > 0 && flattest(8400) > 0.4 && natural(8400) > natural(1500));
  const p = desk([0, heightAt(0, 300) + 15, 300], [0, heightAt(0, 300) - 60, 0]);
  p.drag(700, 100, 700, 800, { shiftKey: true });
  p.drag(700, 100, 700, 800, { shiftKey: true });
  assert.ok(p.pose().pitch < -0.1, `${p.pose().pitch}`);
});

test("a flight goes the short way round, over the hills, and arrives exactly", () => {
  const at = new THREE.Vector3(0, 900, 1500), aim = new THREE.Vector3(0, 250, 0), toAt = new THREE.Vector3(6000, 1200, -4500), toAim = new THREE.Vector3(5000, 260, -5500);
  const f = new Flight(at, aim, toAt, toAim), was = at.clone();
  let most = 0, frames = 0, high = 0;
  while (!f.step(0.016, land, 4, at, aim)) {
    assert.ok(at.y >= heightAt(at.x, at.z) + 3.99);
    most = Math.max(most, at.distanceTo(was));
    high = Math.max(high, at.y);
    was.copy(at);
    assert.ok(++frames < 400);
  }
  near(at.distanceTo(toAt), 0, 1e-6);
  near(aim.distanceTo(toAim), 0, 1e-6);
  assert.ok(high > 2000 && most < 250, `${high} m up, ${most} m in one picture`);
});

test("a view of a spot is lifted until no hill is in the way", () => {
  const aim = { x: -408, y: heightAt(-408, 0), z: 0 }, pitch = clear(land, aim, 1.2, 0.1, 1700), p = stand(aim, 1.2, pitch, 1700);
  assert.ok(pitch > 0.1 && pitch < 1, `${pitch}`);
  const hit = land.hit(new THREE.Ray(new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(aim.x - p.x, aim.y - p.y, aim.z - p.z).normalize()))!;
  near(hit.distanceTo(new THREE.Vector3(aim.x, aim.y, aim.z)), 0, 90);
});

function idle() {
  const d = desk([0, 1400, 1500], [0, 250, 0]), page = new EventTarget(), view = { controls: d.mover, camera: d.camera, terrain: land, flying: false };
  d.mover.furthest = 8000;
  const drift = new Drift(view as unknown as View, page);
  d.mover.onHand = () => drift.still();
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += 0.05) {
      drift.tick(0.05);
      d.camera.lookAt(d.target);
      d.camera.updateMatrixWorld();
    }
  };
  return { ...d, drift, run, page, view };
}

test("left alone it sways slowly to and fro, stops when someone moves, and starts again after a minute without a jump", () => {
  const p = idle(), start = p.pose().yaw, yaws: number[] = [];
  p.drift.begin();
  for (let k = 0; k < 95; k++) {
    p.run(1);
    yaws.push(p.pose().yaw - start);
  }
  assert.ok(Math.max(...yaws) > 0.3 && Math.max(...yaws) < 0.5 && Math.min(...yaws) < -0.2, `${Math.min(...yaws)} to ${Math.max(...yaws)}`);
  p.drag(700, 400, 600, 450);
  const at = p.camera.position.clone();
  p.run(30);
  p.page.dispatchEvent(new Event("pointerdown"));
  p.run(50);
  near(p.camera.position.distanceTo(at), 0, 1e-6, "still theirs");
  p.run(12);
  const moved = p.camera.position.distanceTo(at);
  assert.ok(moved > 0 && moved < 60, `${moved} m in the first seconds`);
});

test("a fire stays whole in the picture as it grows, and the view never comes closer again", () => {
  const p = idle();
  let s: Subject = { x: 600, z: -400, radius: 50 };
  p.drift.begin(() => s);
  p.run(20);
  let last = p.camera.position.distanceTo(p.target);
  for (const radius of [400, 900, 1500, 2200, 1000]) {
    s = { x: s.x + 150, z: s.z, radius };
    p.run(20);
    const far = p.camera.position.distanceTo(p.target);
    assert.ok(far >= last - 5);
    last = far;
    if (radius < 2000) for (let a = 0; a < 6; a++) {
      const x = s.x + radius * Math.cos(a), z = s.z + radius * Math.sin(a), [sx, sy] = p.seen(new THREE.Vector3(x, heightAt(x, z), z));
      assert.ok(sx > 0 && sx < W && sy > 0 && sy < H, `${radius} m: ${sx}, ${sy}`);
    }
  }
  assert.ok(fits(1000, 55, 0.46) > fits(1000, 40, 1.8));
});

test("what a fire has reached by now, not what it will", () => {
  const w = 200, cells: number[] = [];
  for (let c = 40; c < 160; c++) for (let r = 50; r < 100; r++) cells.push(r * w + c); // from west to east
  const now = reached(cells, 60 * 50, w)!, later = reached(cells, cells.length, w)!;
  near(now.c, 70, 1);
  near(now.r, 75, 1);
  assert.ok(later.radius > now.radius && Math.abs(later.c - 100) < 2);
  assert.equal(reached(cells, 0, w), null);
  const many = Int32Array.from({ length: 900 * 900 }, (_, k) => k); // a week's fire
  near(reached(many, many.length, 900)!.radius, Math.hypot(900, 900) / 2, 25);
});
