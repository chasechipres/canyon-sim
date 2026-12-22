#!/usr/bin/env python3
"""Download and prepare the map data for one square region (data/region.json) into public/data/.

Everything comes from free public services, no keys:
  - Ground, trees, plant cover and roofs: Utah Geospatial Resource Center 2020 lidar, 0.5 m (surface.py, lidar.py,
    roofs.py).
  - Aerial photo: USDA NAIP, 0.6 m with near infrared (photo.py).
  - Fuel and canopy: LANDFIRE 2025 (or 2024) 40 Scott & Burgan fuel models, canopy base height and bulk density.
  - Buildings, roads, streams: OpenStreetMap through the Overpass API, plus Overture Maps building footprints
    (which add Microsoft's and Google's) for homes OpenStreetMap doesn't have yet.
  - The hills around the map: USGS 3D Elevation Program and NAIP, coarse.

Outputs (all north-up, covering exactly the same square in UTM):
  meta.json          region, extent, scales, how well things matched, sources and when they were fetched
  ground/, photo/    tiles that load as you zoom (tiles.py)
  trees/, roofs.json trees and roof shapes (lidar.py)
  features.json      buildings (outlines), roads and streams in local metres from the south-west corner
  elev.png           16-bit height per fire cell, metres = base_m + value * step_m
  fuel.png           8-bit fuel model code per sim cell (Scott & Burgan numbers, 91-204), sharpened from LANDFIRE's
                     30 m with the lidar (sharpen_fuel below)
  canopy.png         RGB per sim cell: canopy base height dm, canopy bulk density kg/m3 x 100, LANDFIRE's own fuel code
                     before sharpening
  veg.png            plant cover per sim cell (lidar.py)
  around-*           elevation and photo of the hills around the map, for the view only

Usage: python3 scripts/prep_data.py [--region data/region.json] [--out public/data] [--only features,lidar,...]
Raw downloads (about 6 GB) and working files (4 GB) stay in .cache/ (git-ignored), so a rerun only fetches what's missing.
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
import surface
import tiles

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

ELEV_STEP_M = 0.04  # 4 cm per unit in elev.png: finer than the lidar


def log(msg: str) -> None:
    print(msg, flush=True)


def fetch(url: str, params: dict | None = None, data: bytes | None = None, tries: int = 4, timeout: int = 180) -> bytes:
    if params:
        url = url + "?" + urllib.parse.urlencode(params)
    cache = ROOT / ".cache" / (hashlib.sha256((url + (data or b"").decode()).encode()).hexdigest()[:24] + ".bin")
    if cache.exists() and cache.stat().st_size > 0:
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


def region_extent(region: dict) -> tuple[float, float, float, float]:
    x0, y0 = region["corner_utm"]
    return (x0, y0, x0 + region["size_m"], y0 + region["size_m"])


LANDFIRE_USED: dict[str, str] = {}


def landfire(layer: str, region, bbox) -> np.ndarray:
    n = region["grid_px"]
    errors = []
    for version, url in LANDFIRE_SOURCES:
        try:
            body = export_image(
                url.format(layer=layer), bbox, region["epsg"], (n, n),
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


def prep_fuel(region, bbox, out: Path, meta: dict) -> None:
    n = region["grid_px"]
    log(f"fuel: LANDFIRE FBFM40 on a {n}x{n} grid ({region['size_m'] / n:.0f} m cells)")
    fuel = landfire("FBFM40", region, bbox)
    fuel[(fuel < 91) | (fuel > 204)] = 99  # no data: treat as bare ground
    canopy = np.zeros((n, n, 3), dtype=np.uint8)
    for ch, layer in ((0, "CBH"), (1, "CBD")):  # stored by LANDFIRE as m x 10 and kg/m3 x 100
        a = landfire(layer, region, bbox)
        canopy[..., ch] = np.clip(a, 0, 255)
    canopy[..., 2] = fuel
    Image.fromarray(canopy).save(out / "canopy.png", optimize=True)
    meta["canopy"] = {"file": "canopy.png", "px": n, "channels": ["base_height_dm", "bulk_density_x100", "landfire_fuel"]}
    meta["landfire"] = dict(LANDFIRE_USED)
    sharpen_fuel(region, out, meta)


def sharpen_fuel(region, out: Path, meta: dict) -> None:
    """LANDFIRE's fuel is one value per 30 m, and it calls whole house lots "urban, doesn't burn", oak and all. Use the
    lidar's 10 m plant cover to put back clearings, thickets and the brush around homes. Rules are this project's
    estimate; LANDFIRE's own value is kept in canopy.png for comparison."""
    n = region["grid_px"]
    canopy = np.asarray(Image.open(out / "canopy.png"))
    lf = canopy[..., 2].astype(int)
    veg = np.asarray(Image.open(out / "veg.png")).astype(int)
    tall, height, brush = veg[..., 0], veg[..., 1] / 10, np.asarray(Image.open(WORK / "brush.png")).astype(int)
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
    wide = np.zeros((n, n), bool)  # freeways and their shoulders really are bare
    feats = json.loads((out / "features.json").read_text())
    from PIL import ImageDraw

    img = Image.new("L", (n, n), 0)
    k = n / region["size_m"]
    for r in feats["roads"]:
        if r["width"] >= 16:
            ImageDraw.Draw(img).line([(x * k, (region["size_m"] - y) * k) for x, y in r["line"]], fill=1, width=max(3, round((r["width"] + 14) * k)))
    wide = np.asarray(img, bool)
    fuel[wide & urban] = 91
    changed = float((fuel != lf).mean())
    Image.fromarray(fuel.astype(np.uint8)).save(out / "fuel.png", optimize=True)
    codes, counts = np.unique(fuel, return_counts=True)
    meta["fuel"] = {
        "file": "fuel.png", "px": n, "changed_from_landfire": round(changed, 3),
        "share": {int(c): round(int(k) / fuel.size, 4) for c, k in zip(codes, counts)},
    }
    log(f"  sharpened {changed:.0%} of cells with lidar; " + ", ".join(f"{c}:{k / fuel.size:.0%}" for c, k in sorted(zip(codes, counts), key=lambda p: -p[1])[:8]))


def prep_around(region, bbox, out: Path, meta: dict) -> None:
    """The hills around the map, so it doesn't end in thin air. Coarse, and only for looking at."""
    size, dem_px, photo_px = region["around_m"], 512, 2560
    log(f"surroundings: {size / 1000:g} km square")
    cx, cy = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2
    box = (cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2)
    h = read_tiff(export_image(DEM_SERVICE, box, region["epsg"], (dem_px, dem_px), format="tiff", pixelType="F32",
                               noData="-9999", compression="None", interpolation="RSP_BilinearInterpolation")).astype(np.float64)
    if h.ndim == 3:
        h = h[..., 0]
    h[h < -1000] = np.median(h[h > -1000])
    base = math.floor(float(h.min()))
    Image.fromarray(np.round((h - base) / 0.5).astype(np.uint16)).save(out / "around-dem.png", optimize=True)
    to_ll = Transformer.from_crs(region["epsg"], 4326, always_xy=True)
    rgb = photo.overview(WORK, box, to_ll.transform_bounds(*box), region["photo_year"], photo_px, log)
    Image.fromarray(rgb).save(out / "around-photo.webp", quality=70, method=6)
    meta["around"] = {"size_m": size, "dem": "around-dem.png", "px": dem_px, "base_m": base, "step_m": 0.5, "photo": "around-photo.webp"}


ROAD_WIDTH_M = {
    "motorway": 24, "trunk": 16, "primary": 12, "secondary": 10, "tertiary": 9,
    "unclassified": 7, "residential": 7, "service": 5, "track": 4,
    "motorway_link": 8, "trunk_link": 8, "primary_link": 8, "secondary_link": 8,
}


def prep_features(region, bbox, out: Path, meta: dict) -> None:
    log("buildings, roads, streams: OpenStreetMap")
    to_ll = Transformer.from_crs(region["epsg"], 4326, always_xy=True)
    to_utm = Transformer.from_crs(4326, region["epsg"], always_xy=True)
    x0, y0, x1, y1 = bbox
    lons, lats = to_ll.transform([x0, x1, x0, x1], [y0, y0, y1, y1])
    s, w, n_, e = min(lats), min(lons), max(lats), max(lons)
    q = f"""[out:json][timeout:120];
(way["building"]({s},{w},{n_},{e});
 way["highway"]({s},{w},{n_},{e});
 way["waterway"]({s},{w},{n_},{e}););
out tags geom;"""
    body = fetch(OVERPASS, data=urllib.parse.urlencode({"data": q}).encode(), timeout=200)
    els = json.loads(body)["elements"]

    def local(geom):
        xs, ys = to_utm.transform([p["lon"] for p in geom], [p["lat"] for p in geom])
        return [[round(x - x0, 1), round(y - y0, 1)] for x, y in zip(xs, ys)]

    S = region["size_m"]
    inside = lambda pts: any(0 <= x <= S and 0 <= y <= S for x, y in pts)
    buildings, roads, streams = [], [], []
    for el in els:
        if el.get("type") != "way" or "geometry" not in el:
            continue
        tags = el.get("tags", {})
        pts = local(el["geometry"])
        if not inside(pts):
            continue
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
    try:
        buildings += overture_buildings(region, bbox, buildings, to_utm, (s, w, n_, e))
    except Exception as ex:  # extra coverage, not required
        log(f"  Overture buildings unavailable ({ex})")
    log(f"  {osm_count} buildings from OpenStreetMap, {len(buildings) - osm_count} more from Overture Maps")
    (out / "features.json").write_text(json.dumps({"buildings": buildings, "roads": roads, "streams": streams}, separators=(",", ":")))
    meta["features"] = {"file": "features.json", "buildings": len(buildings), "roads": len(roads), "streams": len(streams)}
    log(f"  {len(buildings)} buildings, {len(roads)} roads, {len(streams)} streams")


def overture_release() -> str:
    body = fetch(OVERTURE_BUCKET + "/", {"list-type": "2", "prefix": "release/", "delimiter": "/"}, tries=2)
    import re

    releases = sorted(re.findall(rb"<Prefix>release/([0-9][^/<]*)/</Prefix>", body))
    if not releases:
        raise RuntimeError("no Overture releases listed")
    return releases[-1].decode()


def overture_buildings(region, bbox, existing, to_utm, ll_box) -> list:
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

    x0, y0 = bbox[0], bbox[1]
    S = region["size_m"]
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
        if not Polygon([(0, 0), (S, 0), (S, S), (0, S)]).contains(shape.centroid):
            continue
        # OpenStreetMap has this one already if the two outlines share a third of the smaller one.
        if any(shape.intersection(known[k]).area > 0.33 * min(shape.area, known[k].area) for k in tree.query(shape)):
            continue
        area = 0.5 * abs(sum(ring[i][0] * ring[i - 1][1] - ring[i - 1][0] * ring[i][1] for i in range(len(ring))))
        h = float(height) if height else (float(floors) * 3.2 + 1.5 if floors else (4.5 if area < 60 else 7.0))
        out.append({"id": -len(out) - 1, "kind": cls or "yes", "ring": ring, "area": round(area, 1), "height": round(h, 1), "source": "overture"})
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--region", default=str(ROOT / "data" / "region.json"))
    ap.add_argument("--out", default=str(ROOT / "public" / "data"))
    ap.add_argument("--only", default="features,lidar,ground,photo,fuel,around")
    args = ap.parse_args()

    region = json.loads(Path(args.region).read_text())
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    bbox = region_extent(region)
    meta_path = out / "meta.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    if meta.get("extent_utm") != list(bbox):
        meta = {}  # region moved: start over
    meta.update({
        "region": region["name"], "epsg": region["epsg"], "size_m": region["size_m"],
        "extent_utm": list(bbox), "center": region["center"], "focus": region["focus_m"],
        "grid": {"px": region["grid_px"], "cell_m": region["size_m"] / region["grid_px"]},
    })
    log(f"{region['name']}: {region['size_m'] / 1000:g} km square, UTM {bbox}")

    to_ll = Transformer.from_crs(region["epsg"], 4326, always_xy=True)
    ground = lambda: surface.build(WORK, bbox, fetch, log)
    picture = lambda: photo.build(WORK, photo.download(ROOT / ".cache" / "naip", to_ll.transform_bounds(*bbox), region["photo_year"], log), bbox, log)
    found = lambda: json.loads((out / "features.json").read_text())

    def prep_ground(*_):
        log("ground: Utah 2020 lidar, 0.5 m, in tiles")
        s = ground()
        meta["elev"] = tiles.sim_ground(s, region["grid_px"], ELEV_STEP_M, out)
        meta["ground"] = tiles.ground_tiles(s, found(), out, log)

    def prep_photo(*_):
        log("aerial photo: NAIP 0.6 m, in tiles")
        meta["photo"] = tiles.photo_tiles(picture(), region["size_m"], out, log)

    steps = {
        "features": prep_features, "lidar": lambda *_: lidar.prep(region, ground(), picture(), out, meta, log),
        "ground": prep_ground, "photo": prep_photo, "fuel": prep_fuel, "around": prep_around,
    }
    for name in args.only.split(","):
        steps[name](region, bbox, out, meta)
    meta.setdefault("sources", {})
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    labels = {
        "features": "OpenStreetMap contributors and Overture Maps (ODbL)",
        "lidar": "Utah Geospatial Resource Center: 2020 Northern and Central Utah lidar, 0.5 m",
        "ground": "Utah Geospatial Resource Center: 2020 Northern and Central Utah lidar, 0.5 m",
        "photo": f"USDA NAIP aerial photo, {meta.get('photo', {}).get('taken', region['photo_year'])}, 0.6 m",
        "fuel": "LANDFIRE: 40 Scott & Burgan fuel models (FBFM40), canopy base height and bulk density; sharpened with lidar",
        "around": "USGS 3D Elevation Program and USDA NAIP",
    }
    for name in args.only.split(","):
        meta["sources"][name] = {"name": labels[name], "fetched": stamp}
    meta_path.write_text(json.dumps(meta, indent=2) + "\n")
    log("done")


if __name__ == "__main__":
    sys.exit(main())
