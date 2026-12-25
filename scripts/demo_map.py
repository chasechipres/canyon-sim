"""Cuts the map down for the demo and packs it into a few dozen files, in .demo/data/, with the Blender models beside it.

    npm run map -- --list data/demo-map.json   # the 12 km map around Tollgate Canyon, into public/data/
    python3 scripts/demo_map.py                # needs pillow 11.3 or newer, for AVIF

    npm run map                                # or the whole map,
    python3 scripts/demo_map.py --whole        # with nothing left out: some 430 files

Coarse ground and photos cover the whole 12 km. The finest are kept only where the demo's fire burns, and trees only as far
as the view shows them. src/map/files.ts takes the packs apart again, and has the same rule for what goes in which.
Photos become WebP and the rest JSON, which every host serves as they are."""
import base64
import gzip
import io
import json
import pathlib
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / "public/data", ROOT / ".demo/data"
# West, south, east and north edge of what's kept of each tile level, in metres from the region's corner.
WHOLE = "--whole" in sys.argv
ONLY = {} if WHOLE else {"4": [0, 0, 9000, 6000], "5": [1500, 0, 6000, 4500], "trees": [0, 0, 9000, 9000]}
QUALITY = 62


def kept(meta, what, x, y, side):
    west, _, _, north = meta["whole"]
    w, n = west + x * side, north - y * side
    box = ONLY.get(what)
    return not box or (w >= box[0] and n - side >= box[1] and w + side <= box[2] and n <= box[3])


def pack(name, files):
    """The files by name, each in base64, photos as data: addresses."""
    text = {f: ("data:image/webp;base64," if f.endswith(".webp") else "") + base64.b64encode(files[f]).decode() for f in sorted(files)}
    (OUT / f"{name}.json").write_text(json.dumps(text, separators=(",", ":")))


def webp(file):
    out = io.BytesIO()
    Image.open(file).convert("RGB").save(out, "WEBP", quality=QUALITY, method=6)
    return out.getvalue()


def blocks(kind, change=lambda b: b):
    """The files of a kind, 2 by 2 to a pack."""
    packs = {}
    for f in (SRC / kind).iterdir():
        x, y = map(int, f.stem.split("-"))
        packs.setdefault(f"{kind}-{x >> 1}-{y >> 1}", {})[f"{kind}/{f.name}"] = change(f.read_bytes())
    for name, files in packs.items():
        pack(name, files)


def main():
    meta = json.loads((SRC / "meta.json").read_text())
    if not WHOLE and meta["whole"] != [0, 0, 12000, 12000]:
        sys.exit("The demo is cut from the 12 km map. Get it with: npm run map -- --list data/demo-map.json --replace")
    shutil.rmtree(ROOT / ".demo", ignore_errors=True)
    OUT.mkdir(parents=True)
    models = ROOT / "public/models"
    shutil.copytree(models, ROOT / ".demo/models", ignore=shutil.ignore_patterns("*.glb"))
    pack("../models/shapes", {f.name: f.read_bytes() for f in models.glob("*.glb")})

    land, trees = {}, {}
    for f in (SRC / "ground").iterdir():
        level, x, y = map(int, f.stem.split("-"))
        if kept(meta, str(level), x, y, meta["ground"]["root_m"] / 2**level):
            land.setdefault(f"land-{level}-{x >> 2}-{y >> 2}", []).append(f)
    for f in (SRC / "trees").iterdir():
        x, y = map(int, f.stem.split("-"))
        if kept(meta, "trees", x, y, meta["trees"]["file_m"]):
            trees.setdefault(f"trees-{x >> 1}-{y >> 1}", {})[f"trees/{f.name}"] = f.read_bytes()
    with ThreadPoolExecutor() as pool:
        for name, files in land.items():
            photos = pool.map(lambda f: webp(SRC / "photo" / f"{f.stem}.avif"), files)
            pack(name, {k: v for f, p in zip(files, photos) for k, v in ((f"ground/{f.name}", f.read_bytes()), (f"photo/{f.stem}.webp", p))})
    for name, files in trees.items():
        pack(name, files)
    blocks("fire")
    for kind in ("squares", "roofs"):
        blocks(kind, lambda b: gzip.compress(b, 9, mtime=0))
    if WHOLE:
        pack("replay", {"replay/ground.bin.gz": (ROOT / "replays/parleys-canyon-2021/ground.bin.gz").read_bytes()})
    Image.open(SRC / "around-photo.avif").convert("RGB").save(OUT / "around-photo.webp", quality=QUALITY, method=6)
    shutil.copy(SRC / "around-dem.png", OUT)
    (OUT / "meta.json").write_text(json.dumps({**meta, **({"only": ONLY} if ONLY else {})}, separators=(",", ":")))

    files = [f for f in (ROOT / ".demo").rglob("*") if f.is_file()]
    print(f"{len(files)} files, {sum(f.stat().st_size for f in files) / 1e6:.1f} MB in .demo/")


if __name__ == "__main__":
    main()
