import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { DEMO, fromBase64, packOf, type Pack } from "../src/map/files.ts";

test("only the demo build reads packs, and the rule for what's in which stays put", () => {
  assert.equal(DEMO, false);
  assert.deepEqual(["ground/5-13-27.bin", "photo/3-4-7.webp", "trees/3-5.bin", "fire/0-1.bin", "squares/2-2.json", "meta.json", "around-dem.png"].map(packOf), ["land-5-3-6", "land-3-1-1", "trees-1-2", "fire-0-0", "squares-1-1", null, null]);
});

// After `npm run demo` only: what scripts/demo_map.py wrote is what files.ts will look for.
const made = ".demo/data";
test("every packed file is in the pack it will be looked for in, whole", { skip: !existsSync(made) && "no demo map here" }, () => {
  let files = 0;
  for (const f of readdirSync(made).filter((f) => f.endsWith(".json") && f !== "meta.json")) {
    for (const [name, text] of Object.entries(JSON.parse(readFileSync(`${made}/${f}`, "utf8")) as Pack)) {
      assert.equal(`${packOf(name)}.json`, f);
      const b = fromBase64(text);
      // Photos are WebP, and the rest is squeezed.
      assert.deepEqual([b[0], b[1]], name.endsWith(".webp") ? [0x52, 0x49] : [0x1f, 0x8b], `${name} isn't what it says`);
      files++;
    }
  }
  assert.ok(files > 300);
});
