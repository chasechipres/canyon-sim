"""Cuts the map down for the demo and packs it into a few dozen files, in .demo/data/, with the Blender models beside it.

    npm run map                  # the map, into public/data/
    python3 scripts/demo_map.py  # needs pillow 11.3 or newer, for AVIF

Coarse ground and photos cover the whole map. Finer ones are kept only near where it begins, trees and homes only as far
as the view shows them, and of the mountains around only the three biggest sizes. src/map/files.ts takes the packs apart again, and has the same rule for what goes in which.
Photos become WebP, each on its own: 16 to a picture had to be unpacked 16 at a time, 26 MB, and phones ran out of memory.
The packs are JSON, which every host serves as it is."""
import base64
import gzip
import io
import json
import pathlib
import shutil
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / "public/data", ROOT / ".demo/data"
# West, south, east and north edge of what's kept of each tile level, in metres from the region's corner.
ONLY = {"3": [-2000, -940, 9200, 13060], "4": [-600, -940, 7800, 7460], "5": [800, -240, 6400, 4660], "trees": [-2000, -940, 9200, 10260]}
QUALITY = 62


def kept(meta, what, x, y, side):
    west, _, _, north = meta["whole"]
    w, n = west + x * side, north - y * side
    box = ONLY.get(what)
    return not box or (w >= box[0] and n - side >= box[1] and w + side <= box[2] and n <= box[3])


def pack(name, files):
    """The files by name, each in base64."""
    text = {f: base64.b64encode(files[f]).decode() for f in sorted(files)}
    (OUT / f"{name}.json").write_text(json.dumps(text, separators=(",", ":")))


def webp(file):
    out = io.BytesIO()
    Image.open(file).convert("RGB").save(out, "WEBP", quality=QUALITY, method=6)
    return out.getvalue()


def main():
    meta = json.loads((SRC / "meta.json").read_text())
    shutil.rmtree(ROOT / ".demo", ignore_errors=True)
    OUT.mkdir(parents=True)
    models = ROOT / "public/models"
    shutil.copytree(models, ROOT / ".demo/models", ignore=shutil.ignore_patterns("*.glb"))
    pack("../models/shapes", {str(f.relative_to(models)): f.read_bytes() for f in models.rglob("*.glb")})

    ground, photo, trees = {}, {}, {}
    for f in (SRC / "ground").iterdir():
        level, x, y = map(int, f.stem.split("-"))
        if kept(meta, str(level), x, y, meta["ground"]["root_m"] / 2**level):
            ground.setdefault(f"ground-{level}-{x >> 2}-{y >> 2}", {})[f"ground/{f.name}"] = f.read_bytes()
            photo.setdefault(f"photo-{level}-{x >> 2}-{y >> 2}", []).append(SRC / "photo" / f"{f.stem}.avif")
    for f in (SRC / "trees").iterdir():
        x, y = map(int, f.stem.split("-"))
        if kept(meta, "trees", x, y, meta["trees"]["file_m"]):
            trees.setdefault(f"trees-{x >> 1}-{y >> 1}", {})[f"trees/{f.name}"] = f.read_bytes()
    for name, files in {**ground, **trees}.items():
        pack(name, files)
    pack("plants", {f"plants/{f.name}": f.read_bytes() for f in (SRC / "plants").iterdir()})
    for level in "012":
        far = [f for f in (SRC / "far/ground").iterdir() if f.name[0] == level]
        pack(f"far-{level}", {f"far/ground/{f.name}": f.read_bytes() for f in far} | {f"far/photo/{f.stem}.webp": webp(SRC / "far/photo" / f"{f.stem}.avif") for f in far})
    for kind in ("squares", "roofs"):
        pack(kind, {f"{kind}/{f.name}": gzip.compress(f.read_bytes(), 9, mtime=0) for f in (SRC / kind).iterdir()})
    with ThreadPoolExecutor() as pool:
        for name, files in photo.items():
            pack(name, dict(zip([f"photo/{f.stem}.webp" for f in files], pool.map(webp, files))))
    (OUT / "meta.json").write_text(json.dumps({**meta, "only": ONLY, "far": {**meta["far"], "only": {k: v for k, v in meta["far"]["only"].items() if k < "3"}}}, separators=(",", ":")))

    files = [f for f in (ROOT / ".demo").rglob("*") if f.is_file()]
    print(f"{len(files)} files, {sum(f.stat().st_size for f in files) / 1e6:.1f} MB in .demo/")


if __name__ == "__main__":
    main()
