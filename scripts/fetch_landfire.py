#!/usr/bin/env python3
"""Download LANDFIRE fuel and trees for the replay squares: .cache/landfire/<id>/<layer>.tif, for scripts/prep_replay.py.

Free, no key, standard library only. `landfire` in each source.json names the version, which must be from before the fire.
(LF2020 is listed by the service but has no layers, so fires of 2021 and 2022 use LF2016.)

Usage: python3 scripts/fetch_landfire.py [id ...]
"""
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERVICE = "https://lfps.usgs.gov/arcgis/rest/services"
LAYERS = ["FBFM40", "FBFM13", "CC", "CH", "CBH", "CBD", "EVT"]
PAD, CELL = 300, 10  # m


def get(url: str) -> bytes:
    for k in range(4):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "terrain-data-prep/0.2"}), timeout=90).read()
        except OSError:
            if k == 3:
                raise
            time.sleep(4 * (k + 1))
    raise AssertionError


for folder in sorted(p.parent for p in (ROOT / "replays").glob("*/source.json")):
    if sys.argv[1:] and folder.name not in sys.argv[1:]:
        continue
    s = json.loads((folder / "source.json").read_text())
    west, south, size, version = s["west"] - PAD, s["south"] - PAD, s["size_m"] + 2 * PAD, s["landfire"]
    out = ROOT / ".cache" / "landfire" / folder.name
    out.mkdir(parents=True, exist_ok=True)
    for layer in LAYERS:
        query = urllib.parse.urlencode({
            "bbox": f"{west},{south},{west + size},{south + size}", "bboxSR": s["epsg"], "imageSR": s["epsg"], "size": f"{size // CELL},{size // CELL}",
            "format": "tiff", "pixelType": "S16", "noData": -9999, "interpolation": "RSP_NearestNeighbor", "f": "image",
        })
        tif = get(f"{SERVICE}/Landfire_{version}/{version}_{layer}_CONUS/ImageServer/exportImage?{query}")
        if tif[:2] not in (b"II", b"MM"):
            raise SystemExit(f"{folder.name} {layer}: {tif[:200].decode(errors='replace')}")
        (out / f"{layer}.tif").write_bytes(tif)
        print(folder.name, layer, len(tif))
