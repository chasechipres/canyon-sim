#!/usr/bin/env python3
"""How close is the map to its sources? Compares the finished files in public/data/ with the lidar, the photo, USGS
elevation and government survey marks, and writes docs/ACCURACY.json. The lidar and photo are compared in SQUARES of the
map's squares, spread over it. The random spots are the same every time. Takes two or three minutes, more if the lidar
has to be fetched again.

Usage: python3 scripts/check_map.py
"""
from __future__ import annotations

import gzip
import json
import math
import struct
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from pyproj import Transformer
from scipy.ndimage import map_coordinates

from photo import Photo
from prep_data import lidar_file, log
from region import Region
from surface import MARGIN, PX, Surface

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
SQUARES = 8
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


def drawn(meta: dict, x: float, y: float) -> float:
    """Height of the finest drawn ground at the map's metres x, y."""
    level = meta["ground"]["levels"] - 1
    side = meta["ground"]["root_m"] / 2**level
    e, s = x - meta["whole"][0], meta["whole"][3] - y
    tx, ty = int(e // side), int(s // side)
    h = tile(level, tx, ty)
    px = h.shape[0] - 3
    return float(map_coordinates(h, [[(s - ty * side) / side * px + 1], [(e - tx * side) / side * px + 1]], order=1)[0])


def spread(v) -> dict:
    v = np.abs(np.asarray(v, float))
    return {"checked": len(v), "typical_m": round(float(np.median(v)), 2), "nine_in_ten_within_m": round(float(np.percentile(v, 90)), 2)}


def main() -> None:
    meta, region = json.loads((DATA / "meta.json").read_text()), Region(ROOT / "data" / "region.json")
    x0, y0 = region.corner
    to_ll, to_m = Transformer.from_crs(region.epsg, 4326, always_xy=True), Transformer.from_crs(4326, region.epsg, always_xy=True)
    rng = np.random.default_rng(1)
    report: dict = {}

    # 1. Ground: the tiles as drawn against others' measurements.
    spots = rng.uniform((region.west + 20, region.south + 20), (region.east - 20, region.north - 20), (150, 2))
    lon, lat = to_ll.transform(*(spots + (x0, y0)).T)
    q = {"geometry": json.dumps({"points": [list(map(float, p)) for p in zip(lon, lat)], "spatialReference": {"wkid": 4326}}), "geometryType": "esriGeometryMultipoint", "returnFirstValueOnly": "true", "interpolation": "RSP_BilinearInterpolation", "f": "json"}
    got = get("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples?" + urllib.parse.urlencode(q))["samples"]
    d = np.array([float(s["value"]) - drawn(meta, *spots[s["locationId"]]) for s in got])
    report["ground_vs_usgs"] = {**spread(d), "average_m": round(float(d.mean()), 2)}
    west, south, east, north = region.utm
    box = [*to_ll.transform(west, south), *to_ll.transform(east, north)]
    marks = []
    for m in get(f"https://geodesy.noaa.gov/api/nde/bounds?minlat={box[1]:.4f}&maxlat={box[3]:.4f}&minlon={box[0]:.4f}&maxlon={box[2]:.4f}"):
        if m["posSource"] == "SCALED" or not m["orthoHt"].strip():
            continue  # its place is only known to a hundred metres or so, or it has no height
        x, y = to_m.transform(float(m["lon"]), float(m["lat"]))
        if west + 5 < x < east - 5 and south + 5 < y < north - 5:
            marks.append({"id": m["pid"], "name": m["name"], "mark_m": round(float(m["orthoHt"]), 2), "map_m": round(drawn(meta, x - x0, y - y0), 2)})
    report["ground_vs_survey_marks"] = marks

    # 2. The rest, square by square: ground, roofs and trees against the lidar, and roof edges in the photo.
    every = region.squares()
    counts = [len(json.loads((DATA / "roofs" / f"{q.name}.json").read_text())) for q in every]
    homes_first = sorted(range(len(every)), key=lambda i: -counts[i])
    chosen = homes_first[: SQUARES // 2] + [int(i) for i in rng.choice(homes_first[SQUARES // 2 :], SQUARES - SQUARES // 2, replace=False)]
    ground, off, photo_off, tall, foot = [], [], [], [], []
    for i in chosen:
        square(meta, region, every[i], rng, to_ll, ground, off, photo_off, tall, foot)
        log(f"  {every[i].name} checked")
    photo_off = np.array(photo_off)
    report["squares_checked"] = [every[i].name for i in chosen]
    report["ground_drawn_vs_lidar"] = spread(ground)
    report["roof_height_vs_lidar"] = spread(off)
    report["roofs_measured"] = {"measured": meta["roofs"]["measured"], "plain_shape_fitted": meta["roofs"].get("fitted", 0), "of": meta["roofs"]["of"]}
    report["mapped_outlines_moved"] = dict(zip(("typical_m", "nine_in_ten_within_m"), meta["roofs"]["outline_moved_m"]))
    report["photo_vs_roofs"] = {**spread(np.hypot(*photo_off.T)), "average_east_m": round(float(np.median(photo_off[:, 0])), 2), "average_north_m": round(float(np.median(photo_off[:, 1])), 2)}
    report["tree_height_vs_lidar"], report["tree_foot_vs_lidar"] = spread(tall), spread(foot)
    (ROOT / "docs" / "ACCURACY.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=1))


def square(meta, region, q, rng, to_ll, ground, off, photo_off, tall, foot) -> None:
    box = region.square_utm(q, MARGIN * PX)
    S = Surface(q, box, lidar_file)
    P = Photo(q, box, region.corner, ROOT / ".cache" / "naip", region.raw["photo_year"], to_ll, log)
    at = lambda f, x, y: float(f(S.row(y), S.row(y) + 1, S.col(x), S.col(x) + 1)[0, 0])
    for x, y in rng.uniform((q.west + 5, q.south + 5), (q.east - 5, q.north - 5), (50, 2)):
        ground.append(drawn(meta, x, y) - at(S.ground, x, y))

    # Roofs: how far the drawn faces are from the lidar, and how far the photo is from the roofs.
    listed = json.loads((DATA / "roofs" / f"{q.name}.json").read_text())
    homes = json.loads((DATA / "squares" / f"{q.name}.json").read_text())["buildings"]
    shift = np.arange(-20, 21) * 0.25
    for k in rng.permutation(len(listed))[:60]:
        r = listed[k]
        if r.get("simple"):
            continue  # trees cover part of these, so the lidar's own points aren't all roof
        v, floor = np.array(r["xy"]).reshape(-1, 2) / 100, homes[r["b"]]["floor"]
        for f in r["faces"]:
            c, h = v[f["c"]], np.array(f["h"]) / 100
            a = np.column_stack([c, np.ones(len(c))])
            plane = np.linalg.lstsq(a, h, rcond=None)[0]
            # The middle of the face and halfway to each corner: clear of edges, where half a metre sideways matters.
            for p in [c.mean(0), *(0.5 * (c + c.mean(0)))]:
                off.append(plane @ [*p, 1] + floor - at(S.ground, *p) - at(S.above, *p))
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

    # Trees: each one's height and foot against the lidar at the spot where it's drawn.
    side = meta["trees"]["file_m"]
    m = int(q.side / side)
    for i in range(m):
        for j in range(m):
            b = gzip.decompress((DATA / "trees" / f"{q.x * m + i}-{q.y * m + j}.bin").read_bytes())
            n = sum(struct.unpack("<16I", b[:64]))
            if not n:
                continue
            x, y, z = (np.frombuffer(b, "<u2", n, 64 + 2 * n * k) * 0.025 for k in range(3))
            h = np.frombuffer(b, np.uint8, n, 64 + 6 * n)
            for t in rng.integers(0, n, 40):
                row, col = S.row(q.north - (j + 1) * side + y[t]), S.col(q.west + i * side + x[t])
                tall.append(h[t] * 0.15 - S.above(row - 1, row + 2, col - 1, col + 2).max())
                foot.append(z[t] + meta["elev"]["base_m"] - S.ground(row, row + 1, col, col + 1)[0, 0])


if __name__ == "__main__":
    main()
