#!/usr/bin/env python3
"""Download and prepare the map for the area in data/region.json into public/data/, one square at a time.

Everything comes from free public services, no keys:
  - Ground, trees, plant cover and roofs: Utah Geospatial Resource Center 2020 lidar, 0.5 m (surface.py, lidar.py,
    roofs.py).
  - Aerial photo: USDA NAIP, 0.6 m with near infrared (photo.py).
  - Which trees are evergreens, aspen or maple: Sentinel-2 in late October (fall.py) and LANDFIRE's vegetation types.
  - Lakes and ponds: USGS 3D Hydrography Program. What buildings are used for: USA Structures.
  - What else grows where: LANDFIRE 2025 (or 2024) 40 Scott & Burgan fuel models, for where animals would be.
  - Buildings, roads, streams: OpenStreetMap through the Overpass API, plus Overture Maps building footprints
    (which add Microsoft's and Google's) for homes OpenStreetMap doesn't have yet.
  - The mountains around the map: USGS 3D Elevation Program and NAIP, coarser the further out.

Outputs (north-up; squares are named X-Y from the map's north-west corner):
  meta.json          region, extent, scales, how well things matched, sources and when they were fetched
  squares/X-Y.json   buildings (outlines), roads and streams, in metres from the region's corner
  roofs/X-Y.json     the measured roof faces of those buildings
  plants/X-Y.bin     what grows there per 10 m cell: height, kind, cover (plant_square in tiles.py)
  trees/X-Y.bin      every tree of a 1.5 km square (write_trees in lidar.py)
  ground/, photo/    tiles that load as you zoom (tiles.py)
  far/ground/, far/photo/   the same kind of tiles of the mountains around, for the view only (prep_far)

Usage: python3 scripts/prep_data.py [--region data/region.json] [--out public/data] [--squares 0-0,3-1] [--again] [--far]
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
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer

import fall
import guesses
import lidar
import photo
import tiles
from region import Region, Square
from surface import MARGIN, PX, Surface

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / ".cache" / "work"  # main() moves this to a folder of the region's own
UA = "terrain-data-prep/0.2"

# USGS 3D Elevation Program, a third of an arc second (10 m), a file for each degree.
HEIGHTS = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/{0}/USGS_13_{0}.tif"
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

RIVER_FALL = 2.5  # water whose surface differs by more than this many metres inside one square is a river (estimate)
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
    """LANDFIRE and late greenness over the whole map, a value per 10 m cell."""
    fuel = landfire("FBFM40", region)
    fuel[(fuel < 91) | (fuel > 204)] = 99  # no data: treat as bare ground
    grows = landfire("EVT", region)
    ll = Transformer.from_crs(region.epsg, 4326, always_xy=True).transform_bounds(*region.utm)
    keep = WORK / "fall.npy"
    if not keep.exists():
        log("late October greenness: Sentinel-2")
        np.save(keep, fall.late_green(region.utm, ll, region.raw["fall_days"], "12TVL"))
    return {"grows": grows, "fall": np.load(keep), "fuel": fuel}


def sharpen_fuel(lf: np.ndarray, veg: np.ndarray, roads: list[dict], q: Square, cell: float) -> np.ndarray:
    """LANDFIRE's fuel is one value per 30 m, and it calls whole house lots "urban, doesn't burn", oak and all. Use the
    lidar's 10 m plant cover to put back clearings, thickets and the brush around homes. Rules are this project's
    estimate."""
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


def heights(epsg: int, west: float, north: float, k: float, wide: int, tall: int) -> np.ndarray:
    """Heights from USGS, k metres apart, from one step north-west of a corner. Its files hold smaller versions of themselves: the
    smallest that's still finer than k is read, and only the parts of it that are needed."""
    import tifffile
    from scipy.ndimage import map_coordinates

    x, y = west + (np.arange(wide) - 1) * k, north - (np.arange(tall) - 1) * k
    lon, lat = Transformer.from_crs(epsg, 4269, always_xy=True).transform(*np.meshgrid(x, y))
    out = np.full((tall, wide), np.nan)
    for a in range(math.floor(lon.min()), math.floor(lon.max()) + 1):
        for b in range(math.floor(lat.min()), math.floor(lat.max()) + 1):
            here = (np.floor(lon) == a) & (np.floor(lat) == b)
            if not here.any():
                continue
            url = HEIGHTS.format(f"n{b + 1}w{-a:03}")
            with tifffile.TiffFile(io.BufferedReader(photo.Remote(url), 1 << 16)) as t:
                first = t.pages[0]
                tie, scale = first.tags[33922].value, first.tags[33550].value[0]
                page = max((q for q in t.pages if q.photometric == 1 and first.shape[1] / q.shape[1] * scale * 111e3 * math.cos(math.radians(b)) <= max(k, 10)), key=lambda q: first.shape[1] / q.shape[1])
                step = first.shape[1] / page.shape[1] * scale
                r, c = (tie[4] - lat[here]) / step - 0.5, (lon[here] - tie[3]) / step - 0.5
                size, across = page.tilewidth, -(-page.shape[1] // page.tilewidth)
                rows, cols = (range(max(0, int(v.min()) - 1) // size, min(m - 1, int(v.max()) + 2) // size + 1) for v, m in ((r, page.shape[0]), (c, page.shape[1])))
                part = np.zeros((len(rows) * size, len(cols) * size), np.float32)

                def lay(row: int, col: int) -> None:
                    at = row * across + col
                    got = np.squeeze(page.decode(photo.piece(url, page.dataoffsets[at], page.databytecounts[at]), at)[0])
                    y0, x0 = (row - rows[0]) * size, (col - cols[0]) * size
                    part[y0 : y0 + got.shape[0], x0 : x0 + got.shape[1]] = got

                with ThreadPoolExecutor(8) as pool:
                    list(pool.map(lay, *zip(*((row, col) for row in rows for col in cols))))
                out[here] = map_coordinates(part, [r - rows[0] * size, c - cols[0] * size], order=1, mode="nearest")
    return out


#: How far out from the map's edge the mountains around are bent to meet it, m: the two are 0.7 m apart there as a rule, at most 4. By eye.
MEET = 500


def meet(region: Region, out: Path, h: np.ndarray, west: float, north: float, k: float) -> None:
    """Bend heights k metres apart, from a corner, to the map's own at its edge."""
    from scipy.ndimage import map_coordinates

    level, G = 3, tiles.GROUND
    side = tiles.ROOT_M / 2**level
    cols, rows = round((region.east - region.west) / side), round((region.north - region.south) / side)
    own = np.zeros((rows * G + 1, cols * G + 1))
    for r in range(rows):
        for c in range(cols):
            own[r * G : (r + 1) * G + 1, c * G : (c + 1) * G + 1] = tiles.unpack(out / "ground" / f"{level}-{c}-{r}.bin")[1:-1, 1:-1]
    x, y = np.meshgrid(west + np.arange(h.shape[1]) * k, north - np.arange(h.shape[0]) * k)
    at_x, at_y = np.clip(x, region.west, region.east), np.clip(y, region.south, region.north)
    off = np.hypot(x - at_x, y - at_y)
    near = off < MEET
    at_x, at_y, t = at_x[near], at_y[near], off[near] / MEET
    mine = map_coordinates(own, [(region.north - at_y) / side * G, (at_x - region.west) / side * G], order=1)
    theirs = map_coordinates(h, [(north - at_y) / k, (at_x - west) / k], order=1)
    h[near] += (mine - theirs) * (1 - t * t * (3 - 2 * t))


def prep_far(region: Region, out: Path) -> dict:
    """The mountains around the map, to look at and not to go to: tiles like the map's own, but only as fine as anyone gets to see. region.json's
    far_m says how far out each level goes. They count from the corner of level 0, and leave out what the map has itself."""
    to_ll, (x, y) = Transformer.from_crs(region.epsg, 4326, always_xy=True), region.corner
    boxes = region.raw["far_m"]
    left, _, _, top = boxes["0"]
    for level, (west, south, east, north) in boxes.items():
        side = tiles.ROOT_M / 2 ** int(level)
        wide, tall = round((east - west) / side), round((north - south) / side)
        log(f"far level {level}: {(east - west) / 1000:g} by {(north - south) / 1000:g} km")
        box, k = (x + west, y + south, x + east, y + north), side / tiles.GROUND
        h = heights(region.epsg, box[0], box[3], k, wide * tiles.GROUND + 3, tall * tiles.GROUND + 3)
        meet(region, out, h, west - k, north + k, k)
        rgb = photo.overview(WORK, box, to_ll.transform_bounds(*box), region.raw["photo_year"], wide * tiles.PHOTO, tall * tiles.PHOTO, log)
        if int(level) < 2:  # the map's own two biggest sizes are made here too, with its own photo
            px = round(region.side / side * tiles.PHOTO)
            for q in region.squares():
                at = round((north - q.north) / side * tiles.PHOTO), round((q.west - west) / side * tiles.PHOTO)
                own = Image.open(out / "photo" / f"2-{q.x}-{q.y}.avif").convert("RGB").resize((px, px), Image.Resampling.LANCZOS)
                rgb[at[0] : at[0] + px, at[1] : at[1] + px] = np.asarray(own)
        for r in range(tall):
            for c in range(wide):
                w, t = west + c * side, north - r * side
                if int(level) >= 2 and w >= region.west and w + side <= region.east and t <= region.north and t - side >= region.south:
                    continue
                name, G, P = f"{level}-{round((w - left) / side)}-{round((top - t) / side)}", tiles.GROUND, tiles.PHOTO
                (out / "far/ground" / f"{name}.bin").write_bytes(tiles.pack(h[r * G : (r + 1) * G + 3, c * G : (c + 1) * G + 3], tiles.STEPS[int(level)]))
                tiles.picture(Image.fromarray(rgb[r * P : (r + 1) * P, c * P : (c + 1) * P]), out / "far/photo" / f"{name}.avif", int(level))
    return {"whole": boxes["0"], "only": {k: v for k, v in boxes.items() if k != "0"}}


ROAD_WIDTH_M = {
    "motorway": 24, "trunk": 16, "primary": 12, "secondary": 10, "tertiary": 9,
    "unclassified": 7, "residential": 7, "service": 5, "track": 4,
    "motorway_link": 8, "trunk_link": 8, "primary_link": 8, "secondary_link": 8,
}


def get_features(region: Region) -> dict:
    """Every building, road and stream on the map, before the lidar has moved or measured anything."""
    keep = WORK / "features.json"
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
    traced, scraps = traced_buildings(region, buildings)
    buildings = [b for k, b in enumerate(buildings) if k not in scraps] + traced
    log(f"  {len(traced)} more traced from the photo, dropped again where a map has the building")
    water = water_bodies(region)
    log(f"  {len(water)} lakes and ponds from USGS, {note_uses(region, buildings, to_utm)} buildings that aren't homes by FEMA's count")
    found = {"buildings": buildings, "roads": roads, "streams": streams, "water": water}
    keep.write_text(json.dumps(found, separators=(",", ":")))
    return found


def arcgis(url: str, region: Region, fields: str, geometry: bool) -> list[dict]:
    """Every feature of a public ArcGIS layer on the map, in the map's UTM metres."""
    out: list[dict] = []
    while True:
        q = {
            "geometry": ",".join(str(v) for v in region.utm), "geometryType": "esriGeometryEnvelope", "inSR": region.epsg, "outSR": region.epsg, "where": "1=1",
            "outFields": fields, "returnGeometry": str(geometry).lower(), "resultOffset": len(out), "resultRecordCount": 1000, "orderByFields": "OBJECTID", "f": "json",
        }
        got = json.loads(fetch(url + "/query", q))
        if "features" not in got:
            raise RuntimeError(f"{url}: {str(got)[:200]}")
        out += got["features"]
        if len(got["features"]) < 1000 and not got.get("exceededTransferLimit"):
            return out


WATER = "https://hydro.nationalmap.gov/arcgis/rest/services/3DHP_all/MapServer/60"
USES = "https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0"


def water_bodies(region: Region) -> list[dict]:
    """Lakes, reservoirs and ponds from the USGS 3D Hydrography Program (public domain)."""
    x0, y0 = region.corner
    out = []
    for f in arcgis(WATER, region, "id3dhp,gnisidlabel", True):
        for ring in f.get("geometry", {}).get("rings", []):
            turn = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:]))
            if turn < 0:  # clockwise rings are shores; the others are islands
                out.append({"id": f["attributes"]["id3dhp"], "name": f["attributes"]["gnisidlabel"] or "", "ring": [[round(x - x0, 1), round(y - y0, 1)] for x, y in ring[:-1]]})
    return out


def note_uses(region: Region, buildings: list[dict], to_utm) -> int:
    """Tell shops, schools and barns from homes, from FEMA's and Oak Ridge's USA Structures (CC BY 4.0). It only says what
    a building is for; outlines stay as they are. Returns how many it changed."""
    from scipy.spatial import cKDTree

    known = [f["attributes"] for f in arcgis(USES, region, "OCC_CLS,LONGITUDE,LATITUDE", False)]
    known = [a for a in known if a["LONGITUDE"] and a["OCC_CLS"]]
    if not known:
        return 0
    x, y = to_utm.transform([a["LONGITUDE"] for a in known], [a["LATITUDE"] for a in known])
    tree = cKDTree(np.column_stack([np.array(x) - region.corner[0], np.array(y) - region.corner[1]]))
    changed = 0
    for b in buildings:
        d, i = tree.query(np.mean(b["ring"], 0))
        use = known[i]["OCC_CLS"].lower() if d < 6 + 0.25 * math.sqrt(b["area"]) else ""
        if b["kind"] == "yes" and use in ("agriculture", "commercial", "education", "government", "industrial", "utility and misc"):
            b["kind"] = use
            changed += 1
    return changed


def cut_ring(ring: list, q: Square) -> list[list]:
    """The parts of an outline inside a square."""
    from shapely import box, get_parts
    from shapely.geometry import Polygon

    inside = Polygon(ring).buffer(0).intersection(box(q.west, q.south, q.east, q.north))
    return [[[round(x, 1), round(y, 1)] for x, y in p.exterior.coords[:-1]] for p in get_parts(inside) if p.geom_type == "Polygon" and p.area > 20]


def river_banks(S: Surface, ring: list) -> dict:
    """A river falls along its way, so it gets a height at every point of its banks: the lowest ground within 5 m."""
    from scipy.ndimage import median_filter
    from shapely import segmentize
    from shapely.geometry import Polygon

    points = [[round(x, 1), round(y, 1)] for x, y in segmentize(Polygon(ring), 15).exterior.coords[:-1]]
    heights = []
    for x, y in points:
        r, c = S.row(y), S.col(x)
        heights.append(float(np.nanmin(S.ground(r - 10, r + 11, c - 10, c + 11))))
    # Bridges, steep banks and boulders leave bumps; water has none.
    heights = median_filter(heights, 9, mode="wrap")
    return {"ring": points, "heights": np.round(heights, 1).tolist()}


def road_mask(S: Surface, roads: list[dict]) -> np.ndarray:
    """Where the roads are on the square's lidar grid, margin included."""
    whole = S.n + 2 * MARGIN
    im = Image.new("L", (whole, whole), 0)
    draw = ImageDraw.Draw(im)
    for road in roads:
        line = [((x - S.west) / PX + MARGIN, (S.north - y) / PX + MARGIN) for x, y in road["line"]]
        if max(p[0] for p in line) > 0 and min(p[0] for p in line) < whole and max(p[1] for p in line) > 0 and min(p[1] for p in line) < whole:
            draw.line(line, fill=1, width=max(4, round(road["width"] / PX)), joint="curve")
    return np.asarray(im, bool)


def cut_line(line: list, q: Square) -> list[list]:
    """The parts of a line inside a square, cut exactly at its edges so the pieces still join across them."""
    from shapely import box, get_parts
    from shapely.geometry import LineString

    if len(line) < 2:
        return []
    inside = LineString(line).intersection(box(q.west, q.south, q.east, q.north))
    return [[[round(x, 1), round(y, 1)] for x, y in p.coords] for p in get_parts(inside) if p.geom_type == "LineString" and p.length > 0.3]


def covers(a, b) -> bool:
    return a.intersection(b).area > 0.2 * min(a.area, b.area)


def drop_mapped(buildings: list[dict], found: dict[int, dict]) -> tuple[list[dict], dict[int, dict]]:
    """The buildings and their measured roofs without the traced homes that a map has too. Only for buildings moved to their
    roofs: before that, a mapped outline can lie over the home next door."""
    from shapely import STRtree
    from shapely.geometry import Polygon

    shapes = [Polygon(b["ring"]).buffer(0) for b in buildings]
    mapped = [k for k, b in enumerate(buildings) if b.get("source") != "photo"]
    tree = STRtree([shapes[k] for k in mapped])
    twice = {k for k, b in enumerate(buildings) if b.get("source") == "photo" and any(covers(shapes[k], shapes[mapped[i]]) for i in tree.query(shapes[k]))}
    keep = [k for k in range(len(buildings)) if k not in twice]
    return [buildings[k] for k in keep], {i: found[k] for i, k in enumerate(keep) if k in found}


def traced_buildings(region: Region, known: list[dict]) -> tuple[list[dict], set[int]]:
    """Roofs in the 2024 photo that no map had yet: data/traced.json, outlines only (docs/GAPS.md says how they were found).
    drop_mapped() leaves one out as soon as a map has a building there. The first few are whole homes where a map had a scrap
    of one; the places of those scraps in `known` come back too, to be dropped."""
    from shapely import STRtree
    from shapely.geometry import Polygon

    listed = ROOT / "data" / "traced.json"
    if not listed.exists():
        return [], set()
    found = json.loads(listed.read_text())
    if tuple(found["corner_utm"]) != tuple(region.corner):
        return [], set()
    shapes = [Polygon(b["ring"]).buffer(0) for b in known]
    tree, out, scraps = STRtree(shapes), [], set()
    for k, ring in enumerate(found["rings"]):
        shape = Polygon(ring)
        x, y = shape.centroid.coords[0]
        if not (region.west <= x < region.east and region.south < y <= region.north):
            continue
        if k < found["whole"]:
            under = [int(i) for i in tree.query(shape, "intersects")]
            if all(shapes[i].area < 0.45 * shape.area for i in under):
                scraps.update(under)
        # Numbered well clear of Overture's, and the same at every build.
        out.append({"id": -1_000_001 - k, "kind": "yes", "ring": ring, "area": round(shape.area, 1), "height": 4.5 if shape.area < 60 else 7.0, "source": "photo"})
    return out, scraps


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
    seen = ROOT / ".cache" / "lidar-files.json"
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
    # Which square has a building goes by where the maps put it, so that it's the same in every square.
    for b in close:
        b["mine"] = q.holds(*mid(b))
    close, found = drop_mapped(close, lidar.measure_roofs(S, P, close))
    mine = [b.pop("mine") for b in close]
    # The 10 m grid, looked up at any place. Trees just past the map's edge take the nearest cell.
    pick = lambda layer: lambda x, y: layer[np.clip(((region.north - y) / region.cell).astype(int), 0, layer.shape[0] - 1), np.clip(((x - region.west) / region.cell).astype(int), 0, layer.shape[1] - 1)]
    trees, gone = lidar.find_trees(S, P, close, q, pick(lf["fall"]), pick(lf["grows"]))
    lidar.write_trees(trees, BASE_M, q, out / "trees")
    veg = lidar.cover(S, close, region.cell)
    n = int(region.side / region.cell)
    part = {k: v[q.y * n : (q.y + 1) * n, q.x * n : (q.x + 1) * n] for k, v in lf.items()}
    fuel = sharpen_fuel(part["fuel"], veg, features["roads"], q, region.cell)
    ponds = []
    for w in features["water"]:
        for ring in cut_ring(w["ring"], q):
            wet = Image.new("L", (n, n), 0)
            ImageDraw.Draw(wet).polygon([((x - q.west) / region.cell - 0.5, (q.north - y) / region.cell - 0.5) for x, y in ring], fill=1)
            fuel[np.asarray(wet, bool)] = 98
            wet = Image.new("L", (S.n // 4, S.n // 4), 0)
            ImageDraw.Draw(wet).polygon([((x - q.west) / (4 * PX), (q.north - y) / (4 * PX)) for x, y in ring], fill=1)
            seen = S.ground(0, S.n, 0, S.n)[2::4, 2::4][np.asarray(wet, bool)]
            if len(seen):
                pond = {"id": w["id"], "name": w["name"], "ring": ring, "level": round(float(np.percentile(seen, 30)), 1)}
                if np.subtract(*np.percentile(seen, (95, 5))) > RIVER_FALL:
                    pond.update(river_banks(S, ring))
                ponds.append(pond)
    body, low, high = tiles.plant_square(S, region.cell, BASE_M, ELEV_STEP_M, [fuel, veg[..., 0], veg[..., 1]])
    (out / "plants" / f"{q.name}.bin").write_bytes(body)
    place = {k: i for i, k in enumerate(k for k in range(len(close)) if mine[k])}
    cut = lambda kind: [{**r, "line": line} for r in features[kind] for line in cut_line(r["line"], q)]
    own = {"buildings": [close[k] for k in place], "roads": cut("roads"), "streams": cut("streams"), "water": ponds}
    shapes = [{"b": place[k], **r} for k, r in found.items() if k in place]
    moved = [r.pop("moved") for r in shapes]
    (out / "roofs" / f"{q.name}.json").write_text(json.dumps(shapes, separators=(",", ":")))
    (out / "squares" / f"{q.name}.json").write_text(json.dumps(own, separators=(",", ":")))
    _, fine = tiles.ground_tiles(S, close, q, region, out / "ground")
    whole = S.n + 2 * MARGIN
    tiles.photo_tiles(P, q, region, out / "photo", S, lidar.footprints(close, S, -MARGIN, -MARGIN, whole, 0.3), road_mask(S, features["roads"]))
    return {
        "low": low, "high": high, "buildings": len(place), "ponds": len(ponds), "roads": len(own["roads"]), "streams": len(own["streams"]), "empty": S.empty, "photo_gaps": P.gaps,
        "off": [r["off"] for r in shapes], "moved": moved, "faces": sum(len(r["faces"]) for r in shapes),
        "trees": len(trees), "gone": gone, "kinds": np.bincount(trees[:, 5].astype(int), minlength=4).tolist(), "simple": sum("simple" in r for r in shapes), "fine": fine, "days": P.days,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--region", default=str(ROOT / "data" / "region.json"))
    ap.add_argument("--out", default=str(ROOT / "public" / "data"))
    ap.add_argument("--squares", help="only these, such as 0-0,3-1, and leave meta.json alone")
    ap.add_argument("--start", action="store_true", help="only fetch what all squares share")
    ap.add_argument("--groups", type=int, help="print the squares in this many even groups, for .github/workflows/data.yml")
    ap.add_argument("--far", action="store_true", help="only the mountains around a map that's there already, and leave meta.json alone")
    ap.add_argument("--again", action="store_true", help="make squares even if they're done")
    args = ap.parse_args()

    global WORK
    region, out = Region(Path(args.region)), Path(args.out)
    WORK = WORK / "_".join(str(int(v)) for v in (region.west, region.south, region.east, region.north))
    if args.groups:
        names = [q.name for q in region.squares()]
        print("groups=" + json.dumps([",".join(names[i :: args.groups]) for i in range(args.groups)]))
        return
    for d in ("squares", "roofs", "plants", "trees", "ground", "photo", "far/ground", "far/photo"):
        (out / d).mkdir(parents=True, exist_ok=True)
    WORK.mkdir(parents=True, exist_ok=True)
    if args.far:
        prep_far(region, out)
        return
    log(f"{region.name}: {region.cols} x {region.rows} squares of {region.side / 1000:g} km")
    features = get_features(region)
    lf = fuel_layers(region)
    if args.start:
        return
    want = args.squares.split(",") if args.squares else None
    order = sorted(region.squares(), key=lambda q: want.index(q.name) if want and q.name in want else 0)
    done = {}
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    for q in order:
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
    log(guesses.improve(out, features["buildings"]))
    far = prep_far(region, out)
    every = list(done.values())
    add = lambda k: sum(d[k] for d in every)
    off, moved = np.concatenate([d["off"] for d in every]), np.concatenate([d["moved"] for d in every])
    spread = lambda a, digits: [round(float(np.percentile(a, p)), digits) for p in (50, 90)]
    days: dict[str, int] = {}
    for d in every:
        for k, v in d["days"].items():
            days[k] = days.get(k, 0) + v
    taken = max(days, key=days.get)
    lidar_name = "Utah Geospatial Resource Center: 2020 Northern and Central Utah lidar, 0.5 m"
    names = {
        "features": "OpenStreetMap contributors and Overture Maps (ODbL)", "lidar": lidar_name, "photo": f"USDA NAIP aerial photo, {taken}, 0.6 m",
        "water": "USGS 3D Hydrography Program", "uses": "FEMA and Oak Ridge National Laboratory: USA Structures (CC BY 4.0)",
        "kinds": "LANDFIRE existing vegetation, and modified Copernicus Sentinel-2 data " + ", ".join(region.raw["fall_days"]),
        "fuel": "LANDFIRE: 40 Scott & Burgan fuel models (FBFM40), sharpened with lidar",
        "far": "USGS 3D Elevation Program and USDA NAIP",
    }
    meta = {
        "region": region.name, "epsg": region.epsg, "size_m": region.size, "corner_utm": region.corner,
        "whole": [region.west, region.south, region.east, region.north], "fine": region.fine, "square_m": region.side,
        "center": region.raw["center"], "focus": region.raw["focus_m"], "grid": {"px": int(region.size / region.cell), "cell_m": region.cell},
        "elev": {"base_m": BASE_M, "step_m": ELEV_STEP_M, "min_m": round(min(d["low"] for d in every), 2), "max_m": round(max(d["high"] for d in every), 2)},
        "features": {"buildings": add("buildings"), "roads": add("roads"), "streams": add("streams"), "water": add("ponds")},
        "roofs": {"measured": len(off) - add("simple"), "fitted": add("simple"), "of": add("buildings"), "faces": add("faces"), "height_off_m": spread(off, 3), "outline_moved_m": spread(moved, 2)},
        "trees": {"count": add("trees"), "file_m": region.side / lidar.TREE_FILES, "parts": lidar.PARTS, "gone": add("gone"), "kinds": dict(zip(("oak", "evergreen", "aspen", "maple"), np.sum([d["kinds"] for d in every], 0).tolist()))},
        "ground": {"levels": tiles.LEVELS, "root_m": tiles.ROOT_M, "corners": tiles.GROUND, "fine_tiles": add("fine"), "empty_cells": add("empty")},
        "photo": {"px": tiles.PHOTO, "taken": taken, "days": days, "gaps": add("photo_gaps")},
        "far": far, "sources": {k: {"name": v, "fetched": stamp} for k, v in names.items()},
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
    log("done")


if __name__ == "__main__":
    sys.exit(main())
