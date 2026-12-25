// The fire so far, as the page keeps it. The simulation only sends what's new, and it's added to what's there: a fire that
// has burned for a day is a hundred times bigger than what it burns in a minute.
import { moveShift, type Shift } from "./response.ts";
import type { FireEvent } from "./fire.ts";
import { NEVER, type Frame, type Step } from "./messages.ts";

/** How cells and buildings are counted after the window grew: how many cells it now is across and down, how many further east
 * and south the old one starts, and each old building's new number, of so many. */
export interface Grown {
  n: number;
  rows: number;
  dc: number;
  dr: number;
  building: ArrayLike<number>;
  of: number;
}

/** No fire yet, in a window n cells wide. */
export function noFire(run: number, n: number, rows: number): Frame {
  return {
    run, grown: 0, t: 0, n, rows, box: { c: 0, r: 0, w: 0, h: 0 }, lit: new Float32Array(n * rows).fill(NEVER), look: new Uint8Array(4 * n * rows), order: new Int32Array(1024), count: 0,
    structLit: new Float32Array(0), cutOffAt: new Float32Array(0), tankAt: new Float32Array(0),
  };
}

/** More than any window has cells. A time and a cell packed into one number sort many times faster than cells by their time. */
const CELLS = 2 ** 25;

/** Add what's new. */
export function add(f: Frame, s: Step) {
  const { cells } = s, more = cells.length;
  f.t = s.t;
  f.grown = s.grown;
  ({ structLit: f.structLit, cutOffAt: f.cutOffAt, tankAt: f.tankAt } = s);
  if (!more) return;
  if (f.count + more > f.order.length) {
    const order = new Int32Array(Math.max(2 * f.order.length, f.count + more));
    order.set(f.order);
    f.order = order;
  }
  const sorted = new Float64Array(more);
  let { c: c0, r: r0 } = f.box, c1 = c0 + f.box.w - 1, r1 = r0 + f.box.h - 1;
  if (!f.count) [c0, r0, c1, r1] = [Infinity, Infinity, -1, -1];
  for (let k = 0; k < more; k++) {
    const i = cells[k], c = i % f.n, r = (i / f.n) | 0;
    f.lit[i] = s.lit[k];
    for (let q = 0; q < 4; q++) f.look[4 * i + q] = s.look[4 * k + q];
    sorted[k] = Math.round(s.lit[k] * 16) * CELLS + i;
    if (c < c0) c0 = c;
    if (c > c1) c1 = c;
    if (r < r0) r0 = r;
    if (r > r1) r1 = r;
  }
  sorted.sort();
  for (let k = 0; k < more; k++) f.order[f.count + k] = sorted[k] % CELLS;
  f.count += more;
  f.box = { c: c0, r: r0, w: c1 - c0 + 1, h: r1 - r0 + 1 };
}

/** The longest a cell can flame, s: what fits in a frame's `look`. */
export const FLAMES = 255 * 8;
/** Where in the order the cells that caught after t begin. */
export function after(f: Frame, t: number): number {
  let a = 0, b = f.count;
  while (a < b) {
    const mid = (a + b) >> 1;
    if (f.lit[f.order[mid]] <= t) a = mid + 1;
    else b = mid;
  }
  return a;
}
/** When a cell caught. */
export function litAt(f: Frame, col: number, row: number): number {
  return col < 0 || row < 0 || col >= f.n || row >= f.rows ? NEVER : f.lit[row * f.n + col];
}

const each = (a: Float32Array, { building, of }: Grown) => {
  const out = new Float32Array(of).fill(NEVER);
  for (let k = 0; k < building.length; k++) out[building[k]] = a[k];
  return out;
};
export const moved = (e: FireEvent, dc: number, dr: number): FireEvent => (e.col === undefined || e.row === undefined ? e : { ...e, col: e.col + dc, row: e.row + dr });
/** Something sent before the window grew, as if it had been this big all along. `n` is how wide it was. */
export function movedStep(s: Step, by: Grown): Step {
  const { dc, dr } = by, was = s.n;
  return {
    ...s, n: by.n, rows: by.rows, cells: s.cells.map((i) => (((i / was) | 0) + dr) * by.n + (i % was) + dc), structLit: each(s.structLit, by), cutOffAt: each(s.cutOffAt, by),
    events: s.events.map((e) => moved(e, dc, dr)), shifts: s.shifts.map((q: Shift) => moveShift(q, dc, dr)),
  };
}
/** The fire so far, in the bigger window. */
export function movedFrame(f: Frame, by: Grown): Frame {
  const out = noFire(f.run, by.n, by.rows), { dc, dr } = by, order = new Int32Array(f.order.length);
  for (let k = 0; k < f.count; k++) {
    const i = f.order[k], j = (order[k] = (((i / f.n) | 0) + dr) * by.n + (i % f.n) + dc);
    out.lit[j] = f.lit[i];
    for (let q = 0; q < 4; q++) out.look[4 * j + q] = f.look[4 * i + q];
  }
  return { ...f, n: by.n, rows: by.rows, lit: out.lit, look: out.look, order, box: { ...f.box, c: f.box.c + dc, r: f.box.r + dr }, structLit: each(f.structLit, by), cutOffAt: each(f.cutOffAt, by) };
}
