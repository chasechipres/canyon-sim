#!/usr/bin/env python3
"""Download and prepare the map for the area in data/region.json into public/data/, one 3 km square at a time.

Everything comes from free public services, no keys:
  - Ground, trees, plant cover and roofs: Utah Geospatial Resource Center 2020 lidar, 0.5 m (surface.py, lidar.py,
    roofs.py).
  - Aerial photo: USDA NAIP, 0.6 m with near infrared (photo.py).
  - Fuel and canopy: LANDFIRE 2025 (or 2024) 40 Scott & Burgan fuel models, canopy base height and bulk density.
  - Buildings, roads, streams: OpenStreetMap through the Overpass API, plus Overture Maps building footprints
    (which add Microsoft's and Google's) for homes OpenStreetMap doesn't have yet.
  - The hills around the map: USGS 3D Elevation Program and NAIP, coarse.

Outputs (north-up; squares are named X-Y from the map's north-west corner):
  meta.json          region, extent, scales, how well things matched, sources and when they were fetched
  squares/X-Y.json   buildings (outlines), roads and streams, in metres from the region's corner
  roofs/X-Y.json     the measured roof faces of those buildings
  fire/X-Y.bin       what a fire needs per 10 m cell: height, fuel, plant cover, canopy (fire_square in tiles.py)
  trees/X-Y.bin      every tree of a 1.5 km square (write_trees in lidar.py)
  ground/, photo/    tiles that load as you zoom (tiles.py)
  around-*           elevation and photo of the hills around the map, for the view only

Usage: python3 scripts/prep_data.py [--region data/region.json] [--out public/data] [--squares 0-0,3-1] [--again]
Squares already made are skipped unless --again is given, so it can be stopped and restarted. A square downloads about
400 MB of lidar and part of a 450 MB photo. Only the newest are kept in .cache/ (git-ignored): 14 GB at most.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import io
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image
from pyproj import Transformer

import lidar
import photo
import tiles
from region import Region, Square
from surface import MARGIN, PX, Surface

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / ".cache" / "work"
UA = "terrain-data-prep/0.2"

DEM_SERVICE = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
# LANDFIRE moves its services between hosts and versions; try the newest first.
LANDFIRE_SOURCES = [
    ("LF 2025", "https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2025/LF2025_{layer}_CONUS/ImageServer/exportImage"),
    ("LF 2025", "https://edcintl.cr.usgs.gov/arcgis/rest/services/Landfire_LF2025/LF2025_{layer}_CONUS/ImageServer/exportImage"),
    ("LF 2024", "https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_{layer}_CONUS/ImageServer/exportImage"),
    ("LF 2024", "https://edcintl.cr.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_{layer}_CONUS/ImageServer/exportImage"),
]
OVERPASS = "https://overpass-api.de/api/interpreter"
# Overture Maps buildings (OpenStreetMap plus Microsoft and Google footprints, ODbL) fill in homes
# OpenStreetMap hasn't mapped yet. Read straight from Overture's public bucket with DuckDB.
OVERTURE_BUCKET = "https://overturemaps-us-west-2.s3.amazonaws.com"

BASE_M, ELEV_STEP_M = 1500, 0.05  # heights are kept as steps above a level under the lowest ground
LIDAR_KEEP = 460  # lidar files kept on disk at once, about 8 MB each


def log(msg: str) -> None:
    print(msg, flush=True)


def fetch(url: str, params: dict | None = None, data: bytes | None = None, tries: int = 4, timeout: int = 180) -> bytes:
    if params:
        url = url + "?" + urllib.parse.urlencode(params)
    cache = ROOT / ".cache" / (hashlib.sha256((url + (data or b"").decode()).encode()).hexdigest()[:24] + ".bin")
    if cache.exists() and cache.stat().st_size > 0:
        cache.touch()
        return cache.read_bytes()
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read()
                ctype = r.headers.get("Content-Type", "")
            # ArcGIS reports errors as JSON with HTTP 200.
            if "json" in ctype and b'"error"' in body[:200]:
                raise RuntimeError(body[:500].decode(errors="replace"))
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_bytes(body)
            return body
        except urllib.error.HTTPError as e:
            if e.code in (400, 403, 404):
                raise RuntimeError(f"HTTP {e.code} for {url[:160]}") from e
            last = e
            log(f"  retry {i + 1}/{tries} after error: {e}")
            time.sleep(3 * (i + 1))
        except (urllib.error.URLError, TimeoutError, RuntimeError, ConnectionError) as e:
            last = e
            log(f"  retry {i + 1}/{tries} after error: {e}")
            time.sleep(3 * (i + 1))
    raise RuntimeError(f"failed to fetch {url[:160]}: {last}")


def export_image(service: str, bbox: tuple[float, float, float, float], epsg: int, size: tuple[int, int], **extra) -> bytes:
    params = {
        "bbox": ",".join(f"{v:.3f}" for v in bbox),
        "bboxSR": epsg,
        "imageSR": epsg,
        "size": f"{size[0]},{size[1]}",
        "f": "image",
    }
    params.update(extra)
    return fetch(service, params)


def read_tiff(body: bytes) -> np.ndarray:
    import tifffile

    return tifffile.imread(io.BytesIO(body))


LANDFIRE_USED: dict[str, str] = {}


def landfire(layer: str, region: Region) -> np.ndarray:
    size = (int((region.east - region.west) / region.cell), int((region.north - region.south) / region.cell))
    errors = []
    for version, url in LANDFIRE_SOURCES:
        try:
            body = export_image(
                url.format(layer=layer), region.utm, region.epsg, size,
                format="tiff", pixelType="S16", noData="-9999", compression="None",
                interpolation="RSP_NearestNeighbor",
            )
            a = read_tiff(body)
            LANDFIRE_USED[layer] = f"{version}: {url.split('/rest/services/')[1].split('/exportImage')[0].format(layer=layer)}"
            break
        except Exception as e:
            errors.append(str(e))
            log(f"  {layer}: {version} at {url.split('/')[2]} failed ({str(e)[:120]})")
    else:
        raise RuntimeError(f"LANDFIRE {layer} unavailable: {errors}")
    if a.ndim == 3:
        a = a[..., 0]
    return a.astype(np.int32)


def fuel_layers(region: Region) -> dict[str, np.ndarray]:
    """LANDFIRE over the whole map, a value per fire cell: fuel model, canopy base height (m x 10), bulk density (x 100)."""
    fuel = landfire("FBFM40", region)
    fuel[(fuel < 91) | (fuel > 204)] = 99  # no data: treat as bare ground
    return {"fuel": fuel, "cbh": np.clip(landfire("CBH", region), 0, 255), "cbd": np.clip(landfire("CBD", region), 0, 255)}


def sharpen_fuel(lf: np.ndarray, veg: np.ndarray, roads: list[dict], q: Square, cell: float) -> np.ndarray:
    """LANDFIRE's fuel is one value per 30 m, and it calls whole house lots "urban, doesn't burn", oak and all. Use the
    lidar's 10 m plant cover to put back clearings, thickets and the brush around homes. Rules are this project's
    estimate; LANDFIRE's own value is kept beside it for comparison."""
    from PIL import ImageDraw

    n = lf.shape[0]
    tall, height, brush = veg[..., 0].astype(int), veg[..., 1] / 10, veg[..., 2].astype(int)
    woody = tall + brush
    fuel = lf.copy()
    grass = (lf >= 101) & (lf <= 122)
    shrub = (lf >= 141) & (lf <= 149)
    urban = lf == 91
    # Clearings inside mapped brush.
    fuel[shrub & (woody < 25)] = 122  # GS2: grass with scattered brush
    # GS1, not plain grass: sagebrush under 0.4 m is there but too low for the lidar to tell from ground.
    fuel[(shrub | (lf == 122)) & (woody < 6)] = 121
    # Thickets inside mapped grass: oak and maple by height (SH7 tall brush, TU1 light timber with understory).
    fuel[grass & (tall >= 45) & (height < 6.5)] = 147
    fuel[grass & (tall >= 45) & (height >= 6.5)] = 161
    # House lots: what stands there decides. The app cuts roads and buildings back out from their real outlines.
    fuel[urban & (woody >= 45)] = 147
    fuel[urban & (woody >= 12) & (woody < 45)] = 122
    fuel[urban & (woody < 12)] = 101  # GR1: short, patchy grass
    img = Image.new("L", (n, n), 0)  # freeways and their shoulders really are bare
    for r in roads:
        if r["width"] >= 16:
            ImageDraw.Draw(img).line([((x - q.west) / cell, (q.north - y) / cell) for x, y in r["line"]], fill=1, width=max(3, round((r["width"] + 14) / cell)))
    fuel[np.asarray(img, bool) & urban] = 91
    return fuel


def prep_around(region: Region, out: Path, meta: dict) -> None:
    """The hills around the map, so it doesn't end in thin air. Coarse, and only for looking at."""
    size, dem_px, photo_px = region.raw["around_m"], 512, 2560
    log(f"surroundings: {size / 1000:g} km square")
    bbox = region.utm
    cx, cy = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2
    box = (cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2)
    h = read_tiff(export_image(DEM_SERVICE, box, region.epsg, (dem_px, dem_px), format="tiff", pixelType="F32",
                               noData="-9999", compression="None", interpolation="RSP_BilinearInterpolation")).astype(np.float64)
    if h.ndim == 3:
        h = h[..., 0]
    h[h < -1000] = np.median(h[h > -1000])
    base = math.floor(float(h.min()))
    Image.fromarray(np.round((h - base) / 0.5).astype(np.uint16)).save(out / "around-dem.png", optimize=True)
    to_ll = Transformer.from_crs(region.epsg, 4326, always_xy=True)
    rgb = photo.overview(WORK, box, to_ll.transform_bounds(*box), region.raw["photo_year"], photo_px, log)
    Image.fromarray(rgb).save(out / "around-photo.avif", quality=55, subsampling="4:4:4", speed=6)
    x, y = region.corner
    meta["around"] = {"size_m": size, "center": [cx - x, cy - y], "px": dem_px, "base_m": base, "step_m": 0.5}


ROAD_WIDTH_M = {
    "motorway": 24, "trunk": 16, "primary": 12, "secondary": 10, "tertiary": 9,
    "unclassified": 7, "residential": 7, "service": 5, "track": 4,
    "motorway_link": 8, "trunk_link": 8, "primary_link": 8, "secondary_link": 8,
}


def get_features(region: Region) -> dict:
    """Every building, road and stream on the map, before the lidar has moved or measured anything."""
    keep = WORK / f"features-{'-'.join(str(int(v)) for v in region.utm)}.json"
    if keep.exists():
        return json.loads(keep.read_text())
    log("buildings, roads, streams: OpenStreetMap")
    to_ll = Transformer.from_crs(region.epsg, 4326, always_xy=True)
    to_utm = Transformer.from_crs(4326, region.epsg, always_xy=True)
    w, s, e, n_ = to_ll.transform_bounds(*region.utm)
    q = f"""[out:json][timeout:170];
(way["building"]({s},{w},{n_},{e});
 way["highway"]({s},{w},{n_},{e});
 way["waterway"]({s},{w},{n_},{e}););
out tags geom;"""
    els = json.loads(fetch(OVERPASS, data=urllib.parse.urlencode({"data": q}).encode(), timeout=200))["elements"]
    x0, y0 = region.corner

    def local(geom):
        xs, ys = to_utm.transform([p["lon"] for p in geom], [p["lat"] for p in geom])
        return [[round(x - x0, 1), round(y - y0, 1)] for x, y in zip(xs, ys)]

    buildings, roads, streams = [], [], []
    for el in els:
        if el.get("type") != "way" or "geometry" not in el:
            continue
        tags = el.get("tags", {})
        pts = local(el["geometry"])
        if "building" in tags:
            ring = pts[:-1] if pts[0] == pts[-1] else pts
            if len(ring) < 3:
                continue
            area = 0.5 * abs(sum(ring[i][0] * ring[i - 1][1] - ring[i - 1][0] * ring[i][1] for i in range(len(ring))))
            levels = tags.get("building:levels")
            height = tags.get("height")
            try:
                h = float(height) if height else (float(levels) * 3.2 + 1.5 if levels else (4.5 if area < 60 else 7.0))
            except ValueError:
                h = 7.0
            buildings.append({"id": el["id"], "kind": tags["building"], "ring": ring, "area": round(area, 1), "height": round(h, 1)})
        elif tags.get("highway") in ROAD_WIDTH_M:
            roads.append({"id": el["id"], "kind": tags["highway"], "name": tags.get("name", ""), "width": ROAD_WIDTH_M[tags["highway"]], "line": pts})
        elif tags.get("waterway") in ("river", "stream", "canal", "ditch"):
            streams.append({"id": el["id"], "kind": tags["waterway"], "name": tags.get("name", ""), "line": pts})
    osm_count = len(buildings)
    buildings += overture_buildings(region, buildings, to_utm, (s, w, n_, e))
    log(f"  {osm_count} buildings from OpenStreetMap, {len(buildings) - osm_count} more from Overture Maps, {len(roads)} roads, {len(streams)} streams")
    found = {"buildings": buildings, "roads": roads, "streams": streams}
    keep.write_text(json.dumps(found, separators=(",", ":")))
    return found


def cut_line(line: list, q: Square) -> list[list]:
    """The parts of a line inside a square, cut exactly at its edges so the pieces still join across them."""
    from shapely import box, get_parts
    from shapely.geometry import LineString

    if len(line) < 2:
        return []
    inside = LineString(line).intersection(box(q.west, q.south, q.east, q.north))
    return [[[round(x, 1), round(y, 1)] for x, y in p.coords] for p in get_parts(inside) if p.geom_type == "LineString" and p.length > 0.3]


def overture_release() -> str:
    body = fetch(OVERTURE_BUCKET + "/", {"list-type": "2", "prefix": "release/", "delimiter": "/"}, tries=2)
    import re

    releases = sorted(re.findall(rb"<Prefix>release/([0-9][^/<]*)/</Prefix>", body))
    if not releases:
        raise RuntimeError("no Overture releases listed")
    return releases[-1].decode()


def overture_buildings(region: Region, existing, to_utm, ll_box) -> list:
    import duckdb

    s, w, n_, e = ll_box
    rel = overture_release()
    log(f"  Overture release {rel}")
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    rows = con.execute(
        f"""SELECT ST_AsGeoJSON(geometry), height, num_floors, class
            FROM read_parquet('s3://overturemaps-us-west-2/release/{rel}/theme=buildings/type=building/*', hive_partitioning=1)
            WHERE bbox.xmin > {w} AND bbox.xmax < {e} AND bbox.ymin > {s} AND bbox.ymax < {n_}"""
    ).fetchall()
    from shapely import STRtree
    from shapely.geometry import Polygon

    x0, y0 = region.corner
    whole = Polygon([(region.west, region.south), (region.east, region.south), (region.east, region.north), (region.west, region.north)])
    known = [Polygon(b["ring"]).buffer(0) for b in existing]
    tree = STRtree(known)
    out = []
    for gj, height, floors, cls in rows:
        g = json.loads(gj)
        if g["type"] == "MultiPolygon":
            g = {"type": "Polygon", "coordinates": max(g["coordinates"], key=lambda p: len(p[0]))}
        if g["type"] != "Polygon":
            continue
        ring_ll = g["coordinates"][0]
        xs, ys = to_utm.transform([p[0] for p in ring_ll], [p[1] for p in ring_ll])
        ring = [[round(x - x0, 1), round(y - y0, 1)] for x, y in zip(xs, ys)]
        if ring[0] == ring[-1]:
            ring = ring[:-1]
        if len(ring) < 3:
            continue
        shape = Polygon(ring).buffer(0)
        if not whole.contains(shape.centroid):
            continue
        # OpenStreetMap has this one already if the two outlines share a third of the smaller one.
        if any(shape.intersection(known[k]).area > 0.33 * min(shape.area, known[k].area) for k in tree.query(shape)):
            continue
        area = 0.5 * abs(sum(ring[i][0] * ring[i - 1][1] - ring[i - 1][0] * ring[i][1] for i in range(len(ring))))
        h = float(height) if height else (float(floors) * 3.2 + 1.5 if floors else (4.5 if area < 60 else 7.0))
        out.append({"id": -len(out) - 1, "kind": cls or "yes", "ring": ring, "area": round(area, 1), "height": round(h, 1), "source": "overture"})
    return out


def lidar_file(url: str) -> bytes:
    """A lidar file, dropping the ones used longest ago so they don't fill the disk."""
    body = fetch(url)
    seen = WORK / "lidar-files.json"
    order = json.loads(seen.read_text()) if seen.exists() else []
    name = hashlib.sha256(url.encode()).hexdigest()[:24]
    order = [x for x in order if x != name] + [name]
    for old in order[:-LIDAR_KEEP]:
        (ROOT / ".cache" / f"{old}.bin").unlink(missing_ok=True)
    seen.write_text(json.dumps(order[-LIDAR_KEEP:]))
    return body


def make_square(region: Region, q: Square, features: dict, lf: dict, out: Path) -> dict:
    """Everything for one square. Returns the numbers meta.json adds up."""
    box = region.square_utm(q, MARGIN * PX)
    S = Surface(q, box, lidar_file)
    to_ll = Transformer.from_crs(region.epsg, 4326, always_xy=True)
    P = photo.Photo(q, box, region.corner, ROOT / ".cache" / "naip", region.raw["photo_year"], to_ll, log)
    # Buildings just outside matter too: they aren't trees, and they shape the ground tiles at the edge.
    reach = MARGIN * PX - 60
    mid = lambda b: np.mean(b["ring"], 0)
    close = [dict(b) for b in features["buildings"] if q.west - reach < mid(b)[0] < q.east + reach and q.south - reach < mid(b)[1] < q.north + reach]
    mine = [q.holds(*mid(b)) for b in close]
    found = lidar.measure_roofs(S, P, close)
    trees, gone = lidar.find_trees(S, P, close, q)
    lidar.write_trees(trees, BASE_M, q, out / "trees")
    veg = lidar.cover(S, close, region.cell)
    n = int(region.side / region.cell)
    part = {k: v[q.y * n : (q.y + 1) * n, q.x * n : (q.x + 1) * n] for k, v in lf.items()}
    fuel = sharpen_fuel(part["fuel"], veg, features["roads"], q, region.cell)
    body, low, high = tiles.fire_square(S, region.cell, BASE_M, ELEV_STEP_M, [fuel, veg[..., 0], veg[..., 1], part["cbh"], part["cbd"], part["fuel"]])
    (out / "fire" / f"{q.name}.bin").write_bytes(body)
    place = {k: i for i, k in enumerate(k for k in range(len(close)) if mine[k])}
    cut = lambda kind: [{**r, "line": line} for r in features[kind] for line in cut_line(r["line"], q)]
    own = {"buildings": [close[k] for k in place], "roads": cut("roads"), "streams": cut("streams")}
    shapes = [{"b": place[k], **r} for k, r in found.items() if k in place]
    moved = [r.pop("moved") for r in shapes]
    (out / "roofs" / f"{q.name}.json").write_text(json.dumps(shapes, separators=(",", ":")))
    (out / "squares" / f"{q.name}.json").write_text(json.dumps(own, separators=(",", ":")))
    _, fine = tiles.ground_tiles(S, close, q, region, out / "ground", WORK)
    tiles.photo_tiles(P, q, out / "photo", WORK)
    codes, counts = np.unique(fuel, return_counts=True)
    return {
        "low": low, "high": high, "buildings": len(place), "roads": len(own["roads"]), "streams": len(own["streams"]), "empty": S.empty, "photo_gaps": P.gaps,
        "off": [r["off"] for r in shapes], "moved": moved, "faces": sum(len(r["faces"]) for r in shapes),
        "trees": len(trees), "gone": gone, "conifers": int(trees[:, 5].sum()), "fine": fine, "days": P.days,
        "fuel": {int(c): int(k) for c, k in zip(codes, counts)}, "changed": int((fuel != part["fuel"]).sum()),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--region", default=str(ROOT / "data" / "region.json"))
    ap.add_argument("--out", default=str(ROOT / "public" / "data"))
    ap.add_argument("--squares", help="only these, such as 0-0,3-1, and leave meta.json alone")
    ap.add_argument("--again", action="store_true", help="make squares even if they're done")
    args = ap.parse_args()

    region, out = Region(Path(args.region)), Path(args.out)
    for d in ("squares", "roofs", "fire", "trees", "ground", "photo"):
        (out / d).mkdir(parents=True, exist_ok=True)
    WORK.mkdir(parents=True, exist_ok=True)
    log(f"{region.name}: {region.cols} x {region.rows} squares of {region.side / 1000:g} km")
    features = get_features(region)
    lf = fuel_layers(region)
    want = args.squares.split(",") if args.squares else None
    done = {}
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    for q in region.squares():
        if want and q.name not in want:
            continue
        mark = WORK / f"square-{q.name}.json"
        if not args.again and mark.exists():
            done[q.name] = json.loads(mark.read_text())
            continue
        t = time.time()
        done[q.name] = make_square(region, q, features, lf, out)
        mark.write_text(json.dumps(done[q.name]))
        d = done[q.name]
        log(f"  {q.name}: {d['trees']} trees, {len(d['off'])} of {d['buildings']} roofs, {time.time() - t:.0f} s")
    if want:
        return
    meta: dict = {}
    tiles.top(region, out, WORK)
    prep_around(region, out, meta)
    every = list(done.values())
    add = lambda k: sum(d[k] for d in every)
    off, moved = np.concatenate([d["off"] for d in every]), np.concatenate([d["moved"] for d in every])
    spread = lambda a, digits: [round(float(np.percentile(a, p)), digits) for p in (50, 90)]
    days: dict[str, int] = {}
    codes: dict[int, int] = {}
    for d in every:
        for k, v in d["days"].items():
            days[k] = days.get(k, 0) + v
        for k, v in d["fuel"].items():
            codes[int(k)] = codes.get(int(k), 0) + v
    cells = region.cols * region.rows * (region.side / region.cell) ** 2
    taken = max(days, key=days.get)
    lidar_name = "Utah Geospatial Resource Center: 2020 Northern and Central Utah lidar, 0.5 m"
    names = {
        "features": "OpenStreetMap contributors and Overture Maps (ODbL)", "lidar": lidar_name, "photo": f"USDA NAIP aerial photo, {taken}, 0.6 m",
        "fuel": "LANDFIRE: 40 Scott & Burgan fuel models (FBFM40), canopy base height and bulk density; sharpened with lidar",
        "around": "USGS 3D Elevation Program and USDA NAIP",
    }
    meta = {
        "region": region.name, "epsg": region.epsg, "size_m": region.fire, "corner_utm": region.corner,
        "whole": [region.west, region.south, region.east, region.north], "square_m": region.side,
        "center": region.raw["center"], "focus": region.raw["focus_m"], "grid": {"px": int(region.fire / region.cell), "cell_m": region.cell},
        "elev": {"base_m": BASE_M, "step_m": ELEV_STEP_M, "min_m": round(min(d["low"] for d in every), 2), "max_m": round(max(d["high"] for d in every), 2)},
        "features": {"buildings": add("buildings"), "roads": add("roads"), "streams": add("streams")},
        "roofs": {"measured": len(off), "of": add("buildings"), "faces": add("faces"), "height_off_m": spread(off, 3), "outline_moved_m": spread(moved, 2)},
        "trees": {"count": add("trees"), "file_m": region.side / lidar.TREE_FILES, "parts": lidar.PARTS, "gone": add("gone"), "conifer_share": round(add("conifers") / add("trees"), 3)},
        "ground": {"levels": tiles.LEVELS, "root_m": tiles.ROOT_M, "corners": tiles.GROUND, "fine_tiles": add("fine"), "empty_cells": add("empty")},
        "photo": {"px": tiles.PHOTO, "taken": taken, "days": days, "gaps": add("photo_gaps")},
        "landfire": dict(LANDFIRE_USED),
        "fuel": {"changed_from_landfire": round(add("changed") / cells, 3), "share": {k: round(v / cells, 4) for k, v in sorted(codes.items())}},
        **meta, "sources": {k: {"name": v, "fetched": stamp} for k, v in names.items()},
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
    log("done")


if __name__ == "__main__":
    sys.exit(main())
