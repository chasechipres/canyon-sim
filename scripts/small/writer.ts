// The other way from src/map/squeeze.ts: ground and trees into their small forms. Only scripts and tests need it.
import { type Coder, type Odds, treeList, toWaves, walkTrees, walkWaves } from "../../src/map/squeeze.ts";
import type { TileGround, TileTrees } from "../../src/map/tiles.ts";

export class Writer implements Coder {
  readonly writing = true;
  private low = 0;
  private carry = 0;
  private range = 0xffffffff;
  private last = 0;
  private held = 1;
  private readonly out: number[] = [];
  private add(v: number) {
    this.low += v;
    if (this.low > 0xffffffff) {
      this.low -= 0x100000000;
      this.carry = 1;
    }
  }
  private shift() {
    if (this.low < 0xff000000 || this.carry) {
      for (let b = this.last; this.held; this.held--, b = 255) this.out.push((b + this.carry) & 255);
      this.last = this.low >>> 24;
      this.carry = 0;
    }
    this.held++;
    this.low = (this.low << 8) >>> 0;
  }
  private more() {
    while (this.range < 0x1000000) {
      this.range = (this.range << 8) >>> 0;
      this.shift();
    }
  }
  bit(o: Odds, i: number, v: number): number {
    const no = (this.range >>> 15) * o.no(i);
    if (v) {
      this.add(no);
      this.range -= no;
    } else this.range = no;
    o.learn(i, v);
    this.more();
    return v;
  }
  even(v: number): number {
    this.range >>>= 1;
    if (v) this.add(this.range);
    this.more();
    return v;
  }
  done(): Uint8Array {
    for (let i = 0; i < 5; i++) this.shift();
    return Uint8Array.from(this.out);
  }
}

/** Heights within about a quarter of `step`, m, on average. */
export function encodeWaves(g: TileGround, step: number): Uint8Array {
  const w = g.px + 3, mean = Math.round(g.height.reduce((a, v) => a + v, 0) / g.height.length), waves = Float32Array.from(g.height, (v) => v - mean), by = new Writer();
  toWaves(waves, w);
  // Waves a little over half a step are dropped too: they cost more than they show.
  walkWaves(Int32Array.from(waves, (v) => Math.sign(v) * Math.floor(Math.abs(v) / step + 0.4)), w, by);
  const body = by.done(), out = new Uint8Array(6 + body.length), v = new DataView(out.buffer);
  v.setUint16(0, w, true);
  v.setUint16(2, Math.round(step * 1e4), true);
  v.setInt16(4, mean, true);
  out.set(body, 6);
  return out;
}

export function encodeTreeList(t: TileTrees, base: number, side: number): Uint8Array {
  const by = new Writer();
  walkTrees(treeList(t, base, side), by);
  const body = by.done(), out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint32(0, t.count, true);
  out.set(body, 4);
  return out;
}
