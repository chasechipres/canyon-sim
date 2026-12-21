#!/usr/bin/env python3
"""Download and prepare the map data for one square region (data/region.json) into public/data/.

Everything comes from free public services, no keys:
  - Elevation: USGS 3D Elevation Program (3DEP), which in Utah is built from the statewide lidar.
  - Aerial photo: USDA NAIP imagery through the USGS National Map.
  - Fuel and canopy: LANDFIRE 2025 (or 2024) 40 Scott & Burgan fuel models, canopy cover, height, base height.
  - Buildings, roads, streams: OpenStreetMap through the Overpass API, plus Overture Maps building footprints
    (which add Microsoft's and Google's) for homes OpenStreetMap doesn't have yet.

Outputs (all north-up, covering exactly the same square in UTM):
  public/data/meta.json      region, extent, elevation scale, sources and when they were fetched
  public/data/dem.png        16-bit grayscale elevation, metres = base_m + value * step_m
  public/data/photo.jpg      aerial photo
  public/data/fuel.png       8-bit fuel model code per sim cell (Scott & Burgan numbers, 91-204)
  public/data/canopy.png     RGB per sim cell: canopy cover %, canopy height m, canopy base height dm
  public/data/features.json  buildings (footprints), roads and streams in local metres

Usage: python3 scripts/prep_data.py [--region data/region.json] [--out public/data] [--only dem,photo,...]
Raw downloads are cached in .cache/ (git-ignored), so a rerun only fetches what's missing.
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

ROOT = Path(__file__).resolve().parent.parent
UA = "canyon-sim-data-prep/0.1 (open-source terrain and wildfire simulation)"

DEM_SERVICE = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
NAIP_SERVICE = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage"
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

DEM_STEP_M = 0.02  # 2 cm per unit in dem.png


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
    to_utm = Transformer.from_crs(4326, region["epsg"], always_xy=True)
    cx, cy = to_utm.transform(region["center"]["lon"], region["center"]["lat"])
    half = region["size_m"] / 2
    # Snap to whole metres so reruns line up exactly.
    x0, y0 = round(cx - half), round(cy - half)
    return (x0, y0, x0 + region["size_m"], y0 + region["size_m"])


def prep_dem(region, bbox, out: Path, meta: dict) -> None:
    n = region["dem_px"]
    log(f"elevation: 3DEP {n}x{n} px ({region['size_m'] / n:.2f} m)")
    body = export_image(
        DEM_SERVICE, bbox, region["epsg"], (n, n),
        format="tiff", pixelType="F32", noData="-9999", compression="None",
        interpolation="RSP_BilinearInterpolation",
    )
    h = read_tiff(body).astype(np.float64)
    if h.ndim == 3:
        h = h[..., 0]
    bad = (h < -1000) | ~np.isfinite(h)
    if bad.any():
        log(f"  filling {int(bad.sum())} empty cells")
        h[bad] = np.nanmedian(np.where(bad, np.nan, h))
    base = math.floor(float(h.min()))
    vals = np.round((h - base) / DEM_STEP_M)
    if vals.max() > 65535:
        raise SystemExit("elevation range too large for 2 cm steps; raise DEM_STEP_M")
    Image.fromarray(vals.astype(np.uint16)).save(out / "dem.png", optimize=True)
    meta["dem"] = {
        "file": "dem.png", "px": n, "base_m": base, "step_m": DEM_STEP_M,
        "min_m": round(float(h.min()), 2), "max_m": round(float(h.max()), 2),
    }
    log(f"  {h.min():.1f} to {h.max():.1f} m")


def prep_photo(region, bbox, out: Path, meta: dict) -> None:
    n = region["photo_px"]
    tiles = max(1, n // 2048)
    t = n // tiles
    log(f"aerial photo: NAIP {n}x{n} px ({region['size_m'] / n:.2f} m) in {tiles * tiles} pieces")
    x0, y0, x1, y1 = bbox
    step = (x1 - x0) / tiles
    canvas = Image.new("RGB", (n, n))
    for r in range(tiles):
        for c in range(tiles):
            tb = (x0 + c * step, y1 - (r + 1) * step, x0 + (c + 1) * step, y1 - r * step)
            body = export_image(NAIP_SERVICE, tb, region["epsg"], (t, t), format="jpg", interpolation="RSP_BilinearInterpolation")
            canvas.paste(Image.open(io.BytesIO(body)).convert("RGB").resize((t, t)), (c * t, r * t))
    canvas.save(out / "photo.jpg", quality=86, optimize=True, progressive=True)
    meta["photo"] = {"file": "photo.jpg", "px": n}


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
    Image.fromarray(fuel.astype(np.uint8)).save(out / "fuel.png", optimize=True)
    codes, counts = np.unique(fuel, return_counts=True)
    meta["fuel"] = {
        "file": "fuel.png", "px": n,
        "share": {int(c): round(int(k) / fuel.size, 4) for c, k in zip(codes, counts)},
    }
    log("  " + ", ".join(f"{c}:{k / fuel.size:.0%}" for c, k in sorted(zip(codes, counts), key=lambda p: -p[1])[:8]))

    canopy = np.zeros((n, n, 3), dtype=np.uint8)
    got = []
    for ch, layer, conv in (
        (0, "CC", lambda a: a),  # percent
        (1, "CH", lambda a: a / 10.0),  # LANDFIRE stores metres x 10
        (2, "CBH", lambda a: a),  # metres x 10, kept as decimetres
    ):
        try:
            a = landfire(layer, region, bbox).astype(np.float64)
            a[a < 0] = 0
            canopy[..., ch] = np.clip(np.round(conv(a)), 0, 255).astype(np.uint8)
            got.append(layer)
        except Exception as e:  # canopy layers improve wind and visuals but aren't required
            log(f"  {layer} unavailable ({e}); leaving it at 0")
    Image.fromarray(canopy).save(out / "canopy.png", optimize=True)
    meta["canopy"] = {"file": "canopy.png", "px": n, "channels": ["cover_pct", "height_m", "base_height_dm"], "layers": got}
    meta["landfire"] = dict(LANDFIRE_USED)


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


def point_in_ring(x: float, y: float, ring: list) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi:
            inside = not inside
        j = i
    return inside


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
    x0, y0 = bbox[0], bbox[1]
    S = region["size_m"]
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
        cx = sum(p[0] for p in ring) / len(ring)
        cy = sum(p[1] for p in ring) / len(ring)
        if not (0 <= cx <= S and 0 <= cy <= S):
            continue
        if any(point_in_ring(cx, cy, b["ring"]) for b in existing):
            continue
        area = 0.5 * abs(sum(ring[i][0] * ring[i - 1][1] - ring[i - 1][0] * ring[i][1] for i in range(len(ring))))
        h = float(height) if height else (float(floors) * 3.2 + 1.5 if floors else (4.5 if area < 60 else 7.0))
        out.append({"id": -len(out) - 1, "kind": cls or "yes", "ring": ring, "area": round(area, 1), "height": round(h, 1), "source": "overture"})
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--region", default=str(ROOT / "data" / "region.json"))
    ap.add_argument("--out", default=str(ROOT / "public" / "data"))
    ap.add_argument("--only", default="dem,photo,fuel,features")
    args = ap.parse_args()

    region = json.loads(Path(args.region).read_text())
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    bbox = region_extent(region)
    meta_path = out / "meta.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    if meta.get("extent_utm") and meta["extent_utm"] != list(bbox):
        meta = {}  # region moved: start over
    meta.update({
        "region": region["name"], "epsg": region["epsg"], "size_m": region["size_m"],
        "extent_utm": list(bbox), "center": region["center"],
        "grid": {"px": region["grid_px"], "cell_m": region["size_m"] / region["grid_px"]},
    })
    log(f"{region['name']}: {region['size_m'] / 1000:g} km square, UTM {bbox}")

    steps = {"dem": prep_dem, "photo": prep_photo, "fuel": prep_fuel, "features": prep_features}
    for name in args.only.split(","):
        steps[name](region, bbox, out, meta)
    meta.setdefault("sources", {})
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    labels = {
        "dem": "USGS 3D Elevation Program (lidar)",
        "photo": "USDA NAIP aerial imagery via USGS The National Map",
        "fuel": "LANDFIRE: 40 Scott & Burgan fuel models (FBFM40), canopy cover, height, base height",
        "features": "OpenStreetMap contributors and Overture Maps (ODbL)",
    }
    for name in args.only.split(","):
        meta["sources"][name] = {"name": labels[name], "fetched": stamp}
    meta_path.write_text(json.dumps(meta, indent=2) + "\n")
    log("done")


if __name__ == "__main__":
    sys.exit(main())
