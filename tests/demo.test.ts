import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { PACKED, fromBase64, packOf, type Pack } from "../src/map/files.ts";

test("only the demo build reads packs, and the rule for what's in which stays put", () => {
  assert.equal(PACKED, false);
  assert.deepEqual(["ground/5-13-27.bin", "photo/3-4-7.webp", "trees/3-5.bin", "plants/0-1.bin", "squares/2-2.json", "meta.json", "far/ground/0-3-1.bin"].map(packOf), ["ground-5-3-6", "photo-3-1-1", "trees-1-2", "plants", "squares-1-1", null, "far-ground-0"]);
});

// After `npm run demo` only: what scripts/demo_map.py wrote is what files.ts will look for.
const made = ".demo/data";
test("every packed file is in the pack it will be looked for in, whole", { skip: !existsSync(made) && "no demo map here" }, () => {
  let files = 0;
  for (const f of readdirSync(made).filter((f) => f.endsWith(".json") && f !== "meta.json")) {
    for (const [name, text] of Object.entries(JSON.parse(readFileSync(`${made}/${f}`, "utf8")) as Pack)) {
      assert.equal(`${packOf(name)}.json`, f);
      const b = fromBase64(text);
      const is = name.endsWith(".webp") ? "RIFF" : "\x1f\x8b";
      assert.equal(String.fromCharCode(...b.slice(0, is.length)), is, `${name} isn't what its name says`);
      files++;
    }
  }
  assert.ok(files > 300);
});
