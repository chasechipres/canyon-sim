"""Cuts the map down for the demo and packs it into a few dozen files, in .demo/data/, with the Blender models beside it.

    npm run map -- --list data/demo-map.json   # the 12 km map around Tollgate Canyon, into public/data/
    python3 scripts/demo_map.py                # needs pillow 11.3 or newer, for AVIF

Coarse ground and photos cover the whole 12 km. The finest are kept only where the demo's fire burns, and trees only as far
as the view shows them. src/map/files.ts takes the packs apart again, and has the same rule for what goes in which.
Photos become WebP, which more places can open than AVIF."""
import gzip
import io
import json
import pathlib
import shutil
import struct
import sys
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / "public/data", ROOT / ".demo/data"
# West, south, east and north edge of what's kept of each tile level, in metres from the region's corner.
ONLY = {"4": [0, 0, 9000, 6000], "5": [1500, 0, 6000, 4500], "trees": [0, 0, 9000, 9000]}
QUALITY = 62


def kept(meta, what, x, y, side):
    west, _, _, north = meta["whole"]
    w, n = west + x * side, north - y * side
    box = ONLY.get(what)
    return not box or (w >= box[0] and n - side >= box[1] and w + side <= box[2] and n <= box[3])


def pack(name, files):
    """What's in it as JSON after its own length, then the files one after another."""
    index, body = {}, b""
    for f in sorted(files):
        b = files[f]
        index[f] = [len(body), len(b)]
        body += b
    head = json.dumps(index, separators=(",", ":")).encode()
    (OUT / f"{name}.bin").write_bytes(struct.pack("<I", len(head)) + head + body)


def sheet(job):
    """Up to 4 by 4 photos in one picture."""
    name, tiles, px = job
    wide = 1 + max(x & 3 for x, _, _ in tiles)
    high = 1 + max(y & 3 for _, y, _ in tiles)
    im = Image.new("RGB", (wide * px, high * px))
    for x, y, file in tiles:
        im.paste(Image.open(file).convert("RGB"), ((x & 3) * px, (y & 3) * px))
    im.save(OUT / f"{name}.webp", quality=QUALITY, method=6)


def main():
    meta = json.loads((SRC / "meta.json").read_text())
    if meta["whole"] != [0, 0, 12000, 12000]:
        sys.exit("The demo is cut from the 12 km map. Get it with: npm run map -- --list data/demo-map.json --replace")
    shutil.rmtree(ROOT / ".demo", ignore_errors=True)
    OUT.mkdir(parents=True)
    shutil.copytree(ROOT / "public/models", ROOT / ".demo/models")

    ground, photo, trees = {}, {}, {}
    for f in (SRC / "ground").iterdir():
        level, x, y = map(int, f.stem.split("-"))
        if kept(meta, str(level), x, y, meta["ground"]["root_m"] / 2**level):
            ground.setdefault(f"ground-{level}-{x >> 2}-{y >> 2}", {})[f"ground/{f.name}"] = f.read_bytes()
            photo.setdefault(f"photo-{level}-{x >> 2}-{y >> 2}", []).append((x, y, SRC / "photo" / f"{f.stem}.avif"))
    for f in (SRC / "trees").iterdir():
        x, y = map(int, f.stem.split("-"))
        if kept(meta, "trees", x, y, meta["trees"]["file_m"]):
            trees.setdefault(f"trees-{x >> 1}-{y >> 1}", {})[f"trees/{f.name}"] = f.read_bytes()
    for name, files in {**ground, **trees}.items():
        pack(name, files)
    pack("fire", {f"fire/{f.name}": f.read_bytes() for f in (SRC / "fire").iterdir()})
    for kind in ("squares", "roofs"):
        pack(kind, {f"{kind}/{f.name}": gzip.compress(f.read_bytes(), 9, mtime=0) for f in (SRC / kind).iterdir()})
    with ThreadPoolExecutor() as pool:
        list(pool.map(sheet, [(n, t, meta["photo"]["px"]) for n, t in photo.items()]))
    Image.open(SRC / "around-photo.avif").convert("RGB").save(OUT / "around-photo.webp", quality=QUALITY, method=6)
    shutil.copy(SRC / "around-dem.png", OUT)
    (OUT / "meta.json").write_text(json.dumps({**meta, "only": ONLY}, separators=(",", ":")))

    files = [f for f in (ROOT / ".demo").rglob("*") if f.is_file()]
    print(f"{len(files)} files, {sum(f.stat().st_size for f in files) / 1e6:.1f} MB in .demo/")


if __name__ == "__main__":
    main()
