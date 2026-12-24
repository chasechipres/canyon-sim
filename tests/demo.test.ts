import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { DEMO, packOf, unpackList } from "../src/map/files.ts";

test("only the demo build reads packs, and the rule for what's in which stays put", () => {
  assert.equal(DEMO, false);
  assert.deepEqual(["ground/5-13-27.bin", "photo/3-4-7.webp", "trees/3-5.bin", "fire/0-1.bin", "squares/2-2.json", "meta.json", "around-dem.png"].map(packOf), ["ground-5-3-6", "photo-3-1-1", "trees-1-2", "fire", "squares", null, null]);
});

test("a pack says what's in it and where", () => {
  const head = new TextEncoder().encode('{"a/1":[0,2],"a/2":[2,3]}'), b = new Uint8Array(4 + head.length + 5);
  new DataView(b.buffer).setUint32(0, head.length, true);
  b.set(head, 4);
  assert.deepEqual(unpackList(b.buffer), { list: { "a/1": [0, 2], "a/2": [2, 3] }, from: 4 + head.length });
});

// After `npm run demo` only: what scripts/demo_map.py wrote is what files.ts will look for.
const made = ".demo/data";
test("every packed file is in the pack it will be looked for in", { skip: !existsSync(made) && "no demo map here" }, () => {
  for (const f of readdirSync(made).filter((f) => f.endsWith(".bin"))) {
    const b = readFileSync(`${made}/${f}`), { list } = unpackList(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    assert.ok(Object.keys(list).length > 0);
    for (const name of Object.keys(list)) assert.equal(`${packOf(name)}.bin`, f);
  }
});
