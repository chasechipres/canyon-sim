#!/usr/bin/env python3
"""How close is the map to its sources? Compares the finished files in public/data/ with the lidar, the photo, USGS
elevation and government survey marks, and writes docs/ACCURACY.json. Needs the working files prep_data.py leaves in
.cache/work. The random spots are the same every time. Takes about a minute.

Usage: python3 scripts/check_map.py
"""
from __future__ import annotations

import gzip
import json
import math
import struct
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from pyproj import Transformer
from scipy.ndimage import map_coordinates

from photo import Photo
from surface import PX, Surface

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
UA = {"User-Agent": "terrain-data-prep/0.2"}


def get(url: str):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return json.loads(r.read())


def tile(level: int, x: int, y: int) -> np.ndarray:
    """A ground tile's heights, unpacked the way src/map/tiles.ts does."""
    b = gzip.decompress((DATA / "ground" / f"{level}-{x}-{y}.bin").read_bytes())
    w, step, low = struct.unpack("<HHi", b[:8])
    z = np.frombuffer(b, np.uint8, w * w, 8).astype(np.int64) | (np.frombuffer(b, np.uint8, w * w, 8 + w * w).astype(np.int64) << 8)
    e = np.where(z & 1, -((z + 1) >> 1), z >> 1).reshape(w, w)
    return (e.cumsum(0).cumsum(1) + low) * step / 1e4


def drawn(x: float, y: float, size: float, levels: int) -> float:
    """Height of the finest drawn ground at local metres x, y."""
    side = size / 2 ** (levels - 1)
    tx, ty = int(x // side), int((size - y) // side)
    h = tile(levels - 1, tx, ty)
    px = h.shape[0] - 3
    return float(map_coordinates(h, [[((size - y) - ty * side) / side * px + 1], [(x - tx * side) / side * px + 1]], order=1)[0])


def spread(v) -> dict:
    v = np.abs(np.asarray(v, float))
    return {"checked": len(v), "typical_m": round(float(np.median(v)), 2), "nine_in_ten_within_m": round(float(np.percentile(v, 90)), 2)}


def main() -> None:
    meta = json.loads((DATA / "meta.json").read_text())
    size, levels, (west, south, *_) = meta["size_m"], meta["ground"]["levels"], meta["extent_utm"]
    S, P = Surface(ROOT / ".cache" / "work"), Photo(ROOT / ".cache" / "work")
    to_ll, to_m = Transformer.from_crs(26912, 4326, always_xy=True), Transformer.from_crs(4326, 26912, always_xy=True)
    rng = np.random.default_rng(1)
    report: dict = {}
    lidar = lambda x, y: float(S.ground(int((size - y) / PX), int((size - y) / PX) + 1, int(x / PX), int(x / PX) + 1)[0, 0])

    # 1. Ground: the tiles as drawn against the lidar they came from, then against others' measurements.
    spots = rng.uniform(20, size - 20, (400, 2))
    report["ground_drawn_vs_lidar"] = spread([drawn(x, y, size, levels) - lidar(x, y) for x, y in spots])
    lon, lat = to_ll.transform(*(spots[:150] + (west, south)).T)
    q = {"geometry": json.dumps({"points": [list(map(float, p)) for p in zip(lon, lat)], "spatialReference": {"wkid": 4326}}), "geometryType": "esriGeometryMultipoint", "returnFirstValueOnly": "true", "interpolation": "RSP_BilinearInterpolation", "f": "json"}
    got = get("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples?" + urllib.parse.urlencode(q))["samples"]
    d = np.array([float(s["value"]) - drawn(*spots[s["locationId"]], size, levels) for s in got])
    report["ground_vs_usgs"] = {**spread(d), "average_m": round(float(d.mean()), 2)}
    box = [*to_ll.transform(west, south), *to_ll.transform(west + size, south + size)]
    marks = []
    for m in get(f"https://geodesy.noaa.gov/api/nde/bounds?minlat={box[1]:.4f}&maxlat={box[3]:.4f}&minlon={box[0]:.4f}&maxlon={box[2]:.4f}"):
        if m["posSource"] == "SCALED" or not m["orthoHt"].strip():
            continue  # its place is only known to a hundred metres or so, or it has no height
        x, y = to_m.transform(float(m["lon"]), float(m["lat"]))
        if 5 < x - west < size - 5 and 5 < y - south < size - 5:
            marks.append({"id": m["pid"], "name": m["name"], "mark_m": round(float(m["orthoHt"]), 2), "map_m": round(drawn(x - west, y - south, size, levels), 2)})
    report["ground_vs_survey_marks"] = marks

    # 2. Roofs: how far the drawn faces are from the lidar, and how far mapped outlines and the photo are from the roofs.
    listed = json.loads((DATA / "roofs.json").read_text())
    homes = json.loads((DATA / "features.json").read_text())["buildings"]
    off, photo_off = [], []
    began = time.time()
    shift = np.arange(-20, 21) * 0.25
    for k in rng.permutation(len(listed)):
        if time.time() - began > 30:
            break
        r = listed[k]
        v, floor = np.array(r["xy"]).reshape(-1, 2) / 100, homes[r["b"]]["floor"]
        for f in r["faces"]:
            c, h = v[f["c"]], np.array(f["h"]) / 100
            a = np.column_stack([c, np.ones(len(c))])
            plane = np.linalg.lstsq(a, h, rcond=None)[0]
            # The middle of the face and halfway to each corner: clear of edges, where half a metre sideways matters.
            for p in [c.mean(0), *(0.5 * (c + c.mean(0)))]:
                row, col = int((size - p[1]) / PX), int(p[0] / PX)
                top = float((S.ground(row, row + 1, col, col + 1) + S.above(row, row + 1, col, col + 1))[0, 0])
                off.append(plane @ [*p, 1] + floor - top)
        lo, hi = v.min(0) - 8, v.max(0) + 8
        g = P.patch(lo[0], hi[1], hi[0] - lo[0], hi[1] - lo[1], 0.3)[:3].mean(0)
        edge = np.hypot(*np.gradient(g))
        edge = np.minimum(edge, np.percentile(edge, 95))
        ring = np.array(homes[r["b"]]["ring"])
        nxt = np.roll(ring, -1, 0)
        rim = np.concatenate([a + (b - a) * np.linspace(0, 1, max(2, int(math.dist(a, b) / 0.4)))[:, None] for a, b in zip(ring, nxt)])
        score = np.array([[map_coordinates(edge, [(hi[1] - rim[:, 1] - dy) / 0.3 - 0.5, (rim[:, 0] + dx - lo[0]) / 0.3 - 0.5], order=1).mean() for dx in shift] for dy in shift])
        if score.max() > 1.5 * np.median(score):
            i = np.unravel_index(score.argmax(), score.shape)
            photo_off.append((shift[i[1]], shift[i[0]]))
    photo_off = np.array(photo_off)
    report["roof_height_vs_lidar"] = spread(off)
    report["roofs_measured"] = {"measured": meta["roofs"]["measured"], "of": meta["roofs"]["of"]}
    report["mapped_outlines_moved"] = dict(zip(("typical_m", "nine_in_ten_within_m"), meta["roofs"]["outline_moved_m"]))
    report["photo_vs_roofs"] = {**spread(np.hypot(*photo_off.T)), "average_east_m": round(float(np.median(photo_off[:, 0])), 2), "average_north_m": round(float(np.median(photo_off[:, 1])), 2)}

    # 3. Trees: each one's height and foot against the lidar at the spot where it's drawn.
    tall, foot = [], []
    for f in rng.permutation(sorted((DATA / "trees").glob("*.bin")))[:12]:
        b = gzip.decompress(Path(f).read_bytes())
        n = sum(struct.unpack("<16I", b[:64]))
        x0, y0 = (int(q) * size / meta["trees"]["files"] for q in Path(f).stem.split("-"))
        x, y, z = (np.frombuffer(b, "<u2", n, 64 + 2 * n * k) for k in range(3))
        h = np.frombuffer(b, np.uint8, n, 64 + 6 * n)
        for i in rng.integers(0, n, 100):
            row, col = int((size - y0 - y[i] * 0.025) / PX), int((x0 + x[i] * 0.025) / PX)
            tall.append(h[i] * 0.15 - S.above(row - 1, row + 2, col - 1, col + 2).max())
            foot.append(z[i] * 0.02 + meta["elev"]["tree_base_m"] - S.ground(row, row + 1, col, col + 1)[0, 0])
    report["tree_height_vs_lidar"], report["tree_foot_vs_lidar"] = spread(tall), spread(foot)
    (ROOT / "docs" / "ACCURACY.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    main()
