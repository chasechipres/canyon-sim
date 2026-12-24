// Gets the map. It's too big for git, so it's kept as files on a GitHub release of this repository, and data/map.json
// says which release and what each file must hash to. Everyone with access to the repository can get it.
//   npm run map                          download it into public/data/ if it isn't there already
//   npm run map -- --replace             the same, even if it means deleting a map you built there
//   npm run map -- --list FILE           another list than data/map.json, like the demo's, data/demo-map.json
//   npm run map -- --pack DIR NAME       make release files from a finished map in DIR, and write data/map.json
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

process.chdir(new URL("..", import.meta.url).pathname);
const listAt = process.argv.indexOf("--list"), LIST = listAt > 0 ? process.argv[listAt + 1] : "data/map.json", TO = "public/data", MARK = `${TO}/.release`;
const mb = (n) => `${Math.round(n / 1e6)} MB`;
const hash = async (file) => {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
};

async function pack(dir, name) {
  // By kind, so a change to one kind needn't be uploaded with the rest.
  const files = readdirSync(dir), kinds = { ground: ["ground"], photo: ["photo"], trees: ["trees"] };
  kinds.base = files.filter((f) => !kinds[f] && f !== ".release");
  mkdirSync("dist-map", { recursive: true });
  const parts = [];
  for (const [kind, what] of Object.entries(kinds)) {
    const file = `${kind}.tar`;
    execFileSync("tar", ["-C", dir, "--sort=name", "--mtime=2020-01-01", "--owner=0", "--group=0", "--numeric-owner", "-cf", `dist-map/${file}`, ...what.sort()]);
    parts.push({ file, bytes: statSync(`dist-map/${file}`).size, sha256: await hash(`dist-map/${file}`) });
    console.log(`${file}: ${mb(parts.at(-1).bytes)}`);
  }
  const repo = JSON.parse(readFileSync(LIST, "utf8")).repo;
  writeFileSync(LIST, JSON.stringify({ repo, release: name, parts }, null, 2) + "\n");
  console.log(`Now upload: gh release create ${name} dist-map/*.tar --prerelease --title "Map data ${name}" --notes "..."`);
}

/** A private repository needs a token: from the environment in GitHub Actions, else the GitHub command line's. */
function token() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

async function get() {
  const { repo, release, parts } = JSON.parse(readFileSync(LIST, "utf8")), want = JSON.stringify(parts.map((p) => p.sha256));
  if (existsSync(MARK) && readFileSync(MARK, "utf8") === want) return console.log(`The map is here already (${release}).`);
  if (existsSync(`${TO}/meta.json`) && !existsSync(MARK) && !process.argv.includes("--replace")) {
    throw new Error(`${TO} holds a map that didn't come from a release, perhaps one you built. Move it away, or add --replace to delete it.`);
  }
  const key = token(), headers = { "User-Agent": "canyon-sim", ...(key && { Authorization: `Bearer ${key}` }) };
  const api = async (url, accept) => {
    const r = await fetch(url, { headers: { ...headers, Accept: accept } });
    if (!r.ok) throw new Error(`${r.status} from GitHub.${r.status === 404 || r.status === 401 ? " This repository is private: sign in with `gh auth login` first." : ""}`);
    return r;
  };
  const { assets } = await (await api(`https://api.github.com/repos/${repo}/releases/tags/${release}`, "application/vnd.github+json")).json();
  const tmp = "public/data.new";
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  for (const p of parts) {
    const a = assets.find((x) => x.name === p.file);
    if (!a) throw new Error(`${p.file} isn't on release ${release}`);
    console.log(`${p.file}, ${mb(p.bytes)}`);
    const file = `${tmp}/${p.file}`;
    await pipeline(Readable.fromWeb((await api(a.url, "application/octet-stream")).body), createWriteStream(file));
    if ((await hash(file)) !== p.sha256) throw new Error(`${p.file} arrived damaged. Try again.`);
    execFileSync("tar", ["-C", tmp, "-xf", file]);
    rmSync(file);
  }
  rmSync(TO, { recursive: true, force: true });
  renameSync(tmp, TO);
  writeFileSync(MARK, want);
  console.log(`The map is ready in ${TO}/ (${release}).`);
}

const at = process.argv.indexOf("--pack");
try {
  if (at > 0) await pack(process.argv[at + 1], process.argv[at + 2]);
  else await get();
} catch (e) {
  console.error(`Couldn't get the map: ${e.message}`);
  process.exit(1);
}
