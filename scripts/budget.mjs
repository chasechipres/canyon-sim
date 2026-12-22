// Checks the built site: how much has to download before there's something to look at, before a fire can start, and
// altogether. Fails if it grows past budget, or if a map tag file ever got in. Runs after every build in CI.
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";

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
const first = pick(/^index\.html$/, /^assets\/index-.*\.(js|css)$/, /^assets\/load\.worker/, "meta.json", "features.json", /^data\/(ground|photo)\/[01]-/);
const fire = pick(/^assets\/worker-/, "fuel.png", "veg.png", "canopy.png", "elev.png");
const kb = (list) => Math.round(list.reduce((a, f) => a + size(f), 0) / 1024);
const rows = [["Something to look at", kb(first), 1200], ["Ready to burn", kb([...first, ...fire]), 5700], ["Everything (nobody loads it all)", kb(files), 190000]];
let over = false;
for (const [what, is, most] of rows) {
  console.log(`${what.padEnd(34)}${String(is).padStart(6)} KB of ${most} KB`);
  over ||= is > most;
}
if (first.length !== 16) {
  console.error(`Expected 16 files for the first view, found ${first.length}: ${first.join(", ")}`);
  over = true;
}
process.exit(over ? 1 : 0);
