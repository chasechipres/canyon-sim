// Checks the built site: how much has to download before there's something to look at, before a fire can start, and
// altogether. Fails if it grows past budget, or if a map tag file ever got in. Runs after every build in CI.
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { squaresIn, windowAt } from "../src/map/window.ts";

const files = readdirSync("dist", { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`.replace("dist/", ""));
const tags = files.filter((f) => f.endsWith(".tags.json"));
if (tags.length) {
  console.error("Map tags are private and must never be in the site:", tags.join(", "));
  process.exit(1);
}
/** Text is served compressed; pictures already are. */
const size = (f) => {
  const b = readFileSync(`dist/${f}`);
  return /\.(js|css|html|json)$/.test(f) ? gzipSync(b).length : b.length;
};
const pick = (...want) => files.filter((f) => want.some((w) => (w instanceof RegExp ? w.test(f) : f === `data/${w}`)));
const meta = JSON.parse(readFileSync("dist/data/meta.json", "utf8")), window = squaresIn(meta, windowAt(meta, ...meta.focus));
/** Tiles of one level inside the biggest tile around the starting view: what the app waits for (Terrain.begin). */
const near = (level) => {
  const side = meta.ground.root_m, x = Math.floor((meta.focus[0] - meta.whole[0]) / side), y = Math.floor((meta.whole[3] - meta.focus[1]) / side), n = 2 ** level;
  return Array.from({ length: n * n }, (_, k) => [x * n + (k % n), y * n + Math.floor(k / n)]).flatMap(([a, b]) => [`ground/${level}-${a}-${b}.bin`, `photo/${level}-${a}-${b}.avif`]);
};
const first = pick(/^index\.html$/, /^assets\/index-.*\.(js|css)$/, /^assets\/load\.worker/, "meta.json", ...window.map((q) => `squares/${q}.json`), ...near(0), ...near(1));
const fire = pick(/^assets\/(worker|wildfire)-/, ...window.map((q) => `fire/${q}.bin`));
const storm = pick(/^assets\/(storm|creeks|soil|wet-places|rain\.worker)-/, ...window.map((q) => `fire/${q}.bin`));
const kb = (list) => Math.round(list.reduce((a, f) => a + size(f), 0) / 1024);
const rows = [["Something to look at", kb(first), 1300], ["Ready to burn", kb([...first, ...fire]), 5700], ["Ready for a storm", kb([...first, ...storm]), 6100], ["Everything (GitHub Pages takes 1 GB)", kb(files), 900000]];
let over = false;
for (const [what, is, most] of rows) {
  console.log(`${what.padEnd(38)}${String(is).padStart(6)} KB of ${most} KB`);
  over ||= is > most;
}
if (first.length < 10 + window.length) {
  console.error(`Some files of the first view are missing. Found: ${first.join(", ")}`);
  over = true;
}
process.exit(over ? 1 : 0);
