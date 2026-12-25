"""Turns NOAA's rain amounts and the soil survey into the small files the rain simulation reads:

    python3 scripts/rain_sources.py FOLDER

FOLDER holds the downloads as docs/SOURCES.md lists them: noaa-atlas14/*.csv and temporal/*.csv,
usda-soils/{shapes,horizons}.json.
Writes data/atlas14.json, data/soil.json and data/soil.png.
"""
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from shapely import wkt

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1])
CELL = 10
# Height of each place asked about, m, from the app's own 10 m ground.
PLACES = {"mouth": 1910.9, "middle": 2149.4, "highest": 2530.9}
LONGEST = 24 * 60
# How long storms are spread out: NOAA's area, and which of its curves. The big storms of the convective area were mostly in the warm season, the
# season of the storms here. Of its storms with most of the rain in the first quarter, one in five was at least this bunched up.
AREA, QUARTER, SHARE = "convective", "First Quartile", "20%"


def atlas14():
    out = {"source": "NOAA Atlas 14 Volume 1 Version 5, partial duration series, inches", "years": [], "minutes": [], "places": []}
    for name, height in PLACES.items():
        tables, rows = [], None
        for line in (SRC / "noaa-atlas14" / f"{name}.csv").read_text().splitlines():
            if line.startswith("by duration"):
                out["years"] = [int(v) for v in line.split(":,")[1].split(",")]
                tables.append(rows := [])
            elif (m := re.match(r"(\d+)-(min|hr|day):, (.*)", line)) and rows is not None:
                mins = int(m[1]) * {"min": 1, "hr": 60, "day": 1440}[m[2]]
                if mins > LONGEST or (m[1], m[2]) == ("1", "day"):
                    continue
                if name == "mouth" and len(tables) == 1:
                    out["minutes"].append(mins)
                rows.append([float(v) for v in m[3].split(",")])
        assert len(tables) == 3 and all(len(t) == len(out["minutes"]) and all(len(r) == len(out["years"]) for r in t) for t in tables)
        out["places"].append({"name": name, "height_m": height, "inches": tables[0], "high": tables[1], "low": tables[2]})
    out["spread"] = {"of": f"Atlas 14 Volume 1 temporal distributions, {AREA} area, {QUARTER.lower()}, {SHARE}: percent of the time, and of the rain fallen by then", "minutes": [], "time": [], "fallen": []}
    for hours in (6, 12, 24):
        lines = iter((SRC / "noaa-atlas14/temporal" / f"sa_{AREA}_{hours}h_temporal.csv").read_text().splitlines())
        next(l for l in lines if l.startswith(QUARTER))
        # The steps aren't the same from table to table, so each table's own first row goes along.
        time, fallen = ([float(v) for v in next(l for l in lines if l.startswith(row)).split(",")[1:] if v] for row in ("percent of duration", SHARE))
        assert len(time) == len(fallen) == 13 and (time[0], fallen[0], time[-1], fallen[-1]) == (0, 0, 100, 100) and fallen == sorted(fallen)
        for key, v in (("minutes", hours * 60), ("time", time), ("fallen", fallen)):
            out["spread"][key].append(v)
    (ROOT / "data/atlas14.json").write_text(json.dumps(out).replace("]], ", "]],\n") + "\n")
    print(f"rain: {len(out['minutes'])} lengths by {len(out['years'])} rarities at {len(PLACES)} places")


def soils():
    region = json.loads((ROOT / "data/region.json").read_text())
    west, south, east, north = region["whole_m"]
    cols, rows = round((east - west) / CELL), round((north - south) / CELL)

    # What share of each map unit is group B, C and D. Parts with no group on record are left out of the count. Two-letter groups
    # (wet ground that would act as the first letter if it were drained) count as D: nobody has drained these.
    parts, seen = defaultdict(lambda: [0.0] * 4), set()
    table = json.loads((SRC / "usda-soils/horizons.json").read_text())["Table"]
    for r in (dict(zip(table[0], row)) for row in table[1:]):
        if r["cokey"] in seen:
            continue
        seen.add(r["cokey"])
        if r["hydgrp"] and r["comppct_r"]:
            parts[r["mukey"]]["ABCD".index(r["hydgrp"][-1])] += float(r["comppct_r"])

    mixes, number, unit = [], {}, {}
    table = json.loads((SRC / "usda-soils/shapes.json").read_text())["Table"]
    shapes = [dict(zip(table[0], row)) for row in table[1:]]
    for key in sorted({s["mukey"] for s in shapes}):
        p = parts.get(key)
        # Gravel and borrow pits have no soil left to group.
        mix = tuple(round(v / sum(p), 2) for v in p) if p and sum(p) else None
        if mix not in number:
            number[mix] = len(mixes)
            mixes.append(mix)
        unit[key] = number[mix]

    to_utm = Transformer.from_crs(4326, region["epsg"], always_xy=True)
    ox, oy = region["corner_utm"]
    img = Image.new("L", (cols, rows), 255)
    draw = ImageDraw.Draw(img)
    shapes = [(wkt.loads(s["wkt"]), unit[s["mukey"]]) for s in shapes]
    # Biggest first: a shape inside another's hole is painted over it.
    for shape, k in sorted(shapes, key=lambda s: -s[0].envelope.area):
        for poly in getattr(shape, "geoms", [shape]):
            x, y = to_utm.transform(*np.array(poly.exterior.coords).T[:2])
            draw.polygon(list(zip((x - ox - west) / CELL - 0.5, (north - (y - oy)) / CELL - 0.5)), fill=k)
    a = np.asarray(img)
    assert (a != 255).all(), f"{(a == 255).sum()} cells have no soil"
    img.save(ROOT / "data/soil.png", optimize=True)
    info = {"source": "USDA NRCS Soil Survey Geographic Database (SSURGO): Summit Area, Morgan Area and Salt Lake Area, Utah, versions of September 2026", "groups": "ABCD", "mixes": mixes}
    (ROOT / "data/soil.json").write_text(json.dumps(info).replace("], [", "],\n[") + "\n")
    share = np.bincount(a.ravel(), minlength=len(mixes)) / a.size
    all_ = sum(share[k] * np.array(m) for k, m in enumerate(mixes) if m)
    print(f"soil: {len(unit)} map units, {len(mixes)} mixes; the map is", ", ".join(f"{g} {v:.0%}" for g, v in zip("ABCD", all_)))


if __name__ == "__main__":
    atlas14()
    soils()
