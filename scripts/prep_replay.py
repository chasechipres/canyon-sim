#!/usr/bin/env python3
"""Build the data for replaying a real past fire (replays/<id>/) from replays/<id>/source.json.

Free public sources, no keys:
  - What burned: Copernicus Sentinel-2 pictures from before and after, 10 m (AWS open data).
  - When it burned: NOAA GOES fire detections every 5 minutes (AWS open data). The heat given off so far is a fair
    stand-in for the area burned so far (Wooster and others 2005: heat released goes with fuel burned).
  - Weather: NOAA HRRR, 3 km and hourly, from the University of Utah's archive, from 22 days before the start.
  - Ground: USGS 3DEP elevation, 10 m.
  - Fuel and trees: LANDFIRE from before the fire, 30 m (scripts/fetch_landfire.py).
  - Roads and buildings: Overture Maps, today's.

Writes ground.bin.gz (the layers listed in fire.json, one after another, row 0 north), weather.json (the same shape as
Open-Meteo's answer, so the app's own code reads it), winds.json (every 3 km over the square) and fire.json.

Usage: pip install numpy pillow rasterio h5py numcodecs pyarrow shapely
       python3 scripts/prep_replay.py <id> [--landfire DIR]
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import io
import json
import math
import os
import re
import time
import urllib.error
import urllib.request
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

os.environ.update(GDAL_HTTP_TIMEOUT="30", GDAL_HTTP_MAX_RETRY="4", GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR")
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform
from rasterio.windows import from_bounds

ROOT = Path(__file__).resolve().parent.parent
S2 = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs"
DEM = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current"
HRRR = "https://hrrrzarr.s3.amazonaws.com/sfc"
HRRR_CRS = "+proj=lcc +lat_1=38.5 +lat_2=38.5 +lat_0=38.5 +lon_0=-97.5 +R=6371229 +units=m"
OVERTURE = "https://overturemaps-us-west-2.s3.amazonaws.com"
LAYERS = ["FBFM40", "CC", "CH", "CBH", "CBD"]
ROAD_WIDTH_M = {"motorway": 24, "trunk": 16, "primary": 12, "secondary": 10, "tertiary": 9, "unclassified": 7, "residential": 7}


def get(url: str, tries: int = 4) -> bytes | None:
    for k in range(tries):
        try:
            return urllib.request.urlopen(url, timeout=40).read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                return None
        except OSError:
            pass
        time.sleep(1 + k)
    raise RuntimeError(f"no answer from {url[:120]}")


def when(s: str) -> dt.datetime:
    return dt.datetime.fromisoformat(s.replace("Z", ""))


class Square:
    def __init__(self, src: dict):
        self.epsg, self.west, self.south, self.size = src["epsg"], src["west"], src["south"], src["size_m"]
        self.cell = src.get("cell_m", 10)
        self.n = self.size // self.cell
        self.box = (self.west, self.south, self.west + self.size, self.south + self.size)

    def lonlat(self, x: float, y: float) -> tuple[float, float]:
        a, b = transform(self.epsg, 4326, [x], [y])
        return a[0], b[0]

    def read(self, url: str, how=Resampling.bilinear) -> np.ndarray:
        n = self.n
        with rasterio.open(url) as f, WarpedVRT(
            f, crs=f"EPSG:{self.epsg}", transform=rasterio.transform.from_bounds(*self.box, n, n), width=n, height=n, resampling=how
        ) as v:
            return v.read(1)


# --- what burned ---------------------------------------------------------------------------------------------


def outlined(sq: Square, rings: list, holes: list) -> np.ndarray:
    """Ground inside the agencies' own outline."""
    from PIL import Image, ImageDraw

    img = Image.new("L", (sq.n, sq.n), 0)
    d = ImageDraw.Draw(img)
    at = lambda ring: [((x - sq.west) / sq.cell - 0.5, (sq.box[3] - y) / sq.cell - 0.5) for x, y in ring]
    for ring in rings:
        d.polygon(at(ring), fill=1)
    for ring in holes:
        d.polygon(at(ring), fill=0)
    return np.asarray(img) > 0


def burn_index(sq: Square, scene: str) -> np.ndarray:
    _, tile, day, *_ = scene.split("_")
    base = f"{S2}/{int(tile[:2])}/{tile[2]}/{tile[3:]}/{day[:4]}/{int(day[4:6])}/{scene}"
    with ThreadPoolExecutor(2) as p:
        nir, swir = (a.astype(np.float32) for a in p.map(lambda b: sq.read(f"{base}/{b}.tif"), ["B08", "B12"]))
    return (nir - swir) / (nir + swir + 1)


def patches(m: np.ndarray, reach: int):
    """Connected patches; cells up to `reach` apart count as touching."""
    seen, n = np.zeros_like(m), m.shape[0]
    steps = [(a, b) for a in range(-reach, reach + 1) for b in range(-reach, reach + 1) if a or b]
    for s in zip(*np.nonzero(m)):
        if seen[s]:
            continue
        seen[s] = True
        todo, patch = deque([s]), []
        while todo:
            r, c = todo.popleft()
            patch.append((r, c))
            for a, b in steps:
                y, x = r + a, c + b
                if 0 <= y < n and 0 <= x < n and m[y, x] and not seen[y, x]:
                    seen[y, x] = True
                    todo.append((y, x))
        yield patch


def burned(sq: Square, before: str, after: str, src: dict) -> np.ndarray:
    """Ground whose burn index fell by more than 0.1 to 0.27 (Key and Benson 2006 call that low to moderate severity)."""
    m = burn_index(sq, before) - burn_index(sq, after) > src.get("threshold", 0.2)
    x0, y0, x1, y1 = src.get("within", sq.box)
    k, top = sq.cell, sq.box[3]
    keep = np.zeros_like(m)
    keep[int((top - y1) / k) : int((top - y0) / k), int((x0 - sq.west) / k) : int((x1 - sq.west) / k)] = True
    for x0, y0, x1, y1 in src.get("without", []):  # shadows and clouds that aren't the fire
        keep[int((top - y1) / k) : int((top - y0) / k), int((x0 - sq.west) / k) : int((x1 - sq.west) / k)] = False
    m &= keep
    out = np.zeros_like(m)
    for p in patches(m, 2):
        if len(p) * k * k >= 4e4:
            out[tuple(np.array(p).T)] = True
    # Shaded slopes read as unburned: fill gaps under 5 ha, leave bigger islands alone.
    for p in patches(~out, 1):
        if len(p) * k * k <= src.get("fill_ha", 5) * 1e4:
            out[tuple(np.array(p).T)] = True
    return out


# --- when it burned --------------------------------------------------------------------------------------------


def goes_heat(sat: str, lat: float, lon: float, start: dt.datetime, hours: int, reach: int = 3) -> list[tuple[dt.datetime, float]]:
    import h5py

    base, keys = f"https://noaa-{sat}.s3.amazonaws.com", []
    for h in range(hours + 1):
        t = start + dt.timedelta(hours=h)
        keys += re.findall(r"<Key>([^<]+)", get(f"{base}/?prefix={t:ABI-L2-FDCC/%Y/%j/%H/}").decode())

    def one(key: str):
        f = h5py.File(io.BytesIO(get(f"{base}/{key}")))
        lon0 = float(f["goes_imager_projection"].attrs["longitude_of_projection_origin"][0])
        # GOES-R product user guide, volume 3, section 5.1.2.8.2.
        a, b, H = 6378137.0, 6356752.31414, 42164160.0
        pc = math.atan((b / a) ** 2 * math.tan(math.radians(lat)))
        rc = b / math.sqrt(1 - (1 - (b / a) ** 2) * math.cos(pc) ** 2)
        dl = math.radians(lon - lon0)
        sx, sy, sz = H - rc * math.cos(pc) * math.cos(dl), -rc * math.cos(pc) * math.sin(dl), rc * math.sin(pc)
        x, y = math.asin(-sy / math.sqrt(sx * sx + sy * sy + sz * sz)), math.atan(sz / sx)
        at = lambda v, q: round((q - f[v].attrs["add_offset"][0]) / f[v].attrs["scale_factor"][0] - f[v][0])
        c, r = at("x", x), at("y", y)
        s = np.s_[r - reach : r + reach + 1, c - reach : c + reach + 1]
        fire = np.isin(f["Mask"][s], [10, 11, 12, 13, 14, 15, 30, 31, 32, 33, 34, 35])
        mw = np.clip(f["Power"][s].astype(float), 0, None)
        t = dt.datetime.strptime(re.search(r"_s(\d{13})", key)[1], "%Y%j%H%M%S")
        return t, float(mw[fire].sum()), bool(fire.any())

    with ThreadPoolExecutor(24) as p:
        seen = [r for r in p.map(one, keys) if r[0] >= start]
    first = next((k for k, r in enumerate(seen) if r[2]), None)
    # Some detections come without a power: leave them out, so the curve runs straight across.
    return [] if first is None else [(seen[first][0], 0.0)] + [(t, mw) for t, mw, hit in seen[first:] if mw > 0 or not hit]


def growth(src: dict, sq: Square) -> list[dict]:
    g = src["growth"]
    if "points" in g:
        return g["points"]
    x, y = src.get("middle", [sq.west + sq.size / 2, sq.south + sq.size / 2])
    lon, lat = sq.lonlat(x, y)
    heat = goes_heat(g["goes"], lat, lon, when(src["ignitions"][0]["t"]), g["hours"])
    total, out = 0.0, [(heat[0][0], 0.0)]
    for (t0, a), (t1, b) in zip(heat, heat[1:]):
        total += (a + b) / 2 * (t1 - t0).total_seconds()
        out.append((t1, total))
    return [{"t": f"{t:%Y-%m-%dT%H:%MZ}", "share": round(v / total, 3)} for t, v in out]


# --- weather ----------------------------------------------------------------------------------------------------


def weather(lat: float, lon: float, start: dt.datetime, before_h: int = 22 * 24, after_h: int = 36, sq: Square | None = None) -> dict:
    from numcodecs import Blosc

    x, y = transform(4326, HRRR_CRS, [lon], [lat])
    gx, gy = (x[0] + 2697520.142522) / 3000, (y[0] + 1587306.152557) / 3000
    c, r, fx, fy = int(gx), int(gy), gx % 1, gy % 1
    names = {
        "temperature_2m": ("2m_above_ground", "TMP"), "relative_humidity_2m": ("2m_above_ground", "RH"),
        "u": ("10m_above_ground", "UGRD"), "v": ("10m_above_ground", "VGRD"), "wind_gusts_10m": ("surface", "GUST"),
        "shortwave_radiation": ("surface", "DSWRF"), "snow_depth": ("surface", "SNOD"), "precipitation": ("surface", "APCP_1hr_acc_fcst"),
    }

    def value(t: dt.datetime, name: str, cy: int, cx: int) -> float | None:
        level, var = names[name]
        kind, chunk = "anl", f"{cy // 150}.{cx // 150}"
        if name == "precipitation":  # rain only comes in forecasts: the first hour of the one made an hour earlier
            t, kind, chunk = t - dt.timedelta(hours=1), "fcst", "0." + chunk
        b = tiles.get((t, name, chunk)) or tiles.setdefault(
            (t, name, chunk), [get(f"{HRRR}/{t:%Y%m%d}/{t:%Y%m%d_%H}z_{kind}.zarr/{level}/{var}/{level}/{var}/{chunk}")])
        if b[0] is None:
            return None
        if isinstance(b[0], bytes):
            key = (t.date(), name)  # older days are stored in half precision, newer ones in single
            if key not in dtypes:
                dtypes[key] = json.loads(get(f"{HRRR}/{t:%Y%m%d}/{t:%Y%m%d_%H}z_{kind}.zarr/{level}/{var}/{level}/{var}/.zarray"))["dtype"]
            b[0] = np.frombuffer(Blosc().decode(b[0]), dtypes[key]).reshape(-1, 150, 150)[0]
        return float(b[0][cy % 150, cx % 150])

    tiles: dict = {}
    dtypes: dict = {}

    def here(job):
        t, name = job
        v = [value(t, name, r + a, c + b) for a in (0, 1) for b in (0, 1)]
        if None in v:  # empty tiles aren't stored: no sun at night, no rain, no snow
            return 0.0 if name in ("shortwave_radiation", "snow_depth", "precipitation") else None
        return (v[0] * (1 - fx) + v[1] * fx) * (1 - fy) + (v[2] * (1 - fx) + v[3] * fx) * fy

    t0 = start.replace(minute=0, second=0) - dt.timedelta(hours=before_h)
    times = [t0 + dt.timedelta(hours=k) for k in range(before_h + after_h)]
    with ThreadPoolExecutor(48) as p:
        got = dict(zip([(t, k) for t in times for k in names], p.map(here, [(t, k) for t in times for k in names])))
    out: dict = {"time": [f"{t:%Y-%m-%dT%H:%M}" for t in times]}
    turn = math.radians(math.sin(math.radians(38.5)) * (lon + 97.5))  # the model's grid isn't lined up with north
    for name, digits in (("temperature_2m", 2), ("relative_humidity_2m", 1), ("wind_gusts_10m", 2), ("snow_depth", 3), ("precipitation", 2), ("shortwave_radiation", 1)):
        shift = 273.15 if name == "temperature_2m" else 0
        out[name] = [None if got[t, name] is None else round(got[t, name] - shift, digits) for t in times]
    speed, bearing = [], []
    for t in times:
        u, v = got[t, "u"], got[t, "v"]
        if u is None or v is None:
            speed.append(None), bearing.append(None)
            continue
        e, n = u * math.cos(turn) + v * math.sin(turn), v * math.cos(turn) - u * math.sin(turn)
        speed.append(round(math.hypot(e, n), 2))
        bearing.append(round(math.degrees(math.atan2(-e, -n)) % 360, 1))
    out["wind_speed_10m"], out["wind_direction_10m"] = speed, bearing
    if sq is None:
        return out

    # The winds at every model point over the square, from an hour before the start on.
    corner = {}
    for name, (x, y) in {"nw": (sq.west, sq.box[3]), "ne": (sq.box[2], sq.box[3]), "sw": (sq.west, sq.south), "se": (sq.box[2], sq.south)}.items():
        a, b = transform(sq.epsg, HRRR_CRS, [x], [y])
        corner[name] = ((a[0] + 2697520.142522) / 3000, (b[0] + 1587306.152557) / 3000)
    c0, c1 = math.floor(min(p[0] for p in corner.values())), math.ceil(max(p[0] for p in corner.values()))
    r0, r1 = math.floor(min(p[1] for p in corner.values())), math.ceil(max(p[1] for p in corner.values()))
    grid = [(q, w) for w in range(r0, r1 + 1) for q in range(c0, c1 + 1)]
    hours = [t for t in times if t >= start - dt.timedelta(hours=1)]
    rows = {"speed": [], "gust": [], "from": []}
    for t in hours:
        s, g, d = [], [], []
        for q, w in grid:
            u, v, top = (value(t, k, w, q) for k in ("u", "v", "wind_gusts_10m"))
            if None in (u, v, top):
                break
            e, n = u * math.cos(turn) + v * math.sin(turn), v * math.cos(turn) - u * math.sin(turn)
            s.append(round(math.hypot(e, n), 1)), g.append(round(max(math.hypot(e, n), top), 1)), d.append(round(math.degrees(math.atan2(-e, -n)) % 360))
        if len(s) < len(grid):  # an hour the archive hasn't got keeps the winds of the one before
            s, g, d = (rows[k][-1] for k in ("speed", "gust", "from"))
        rows["speed"].append(s), rows["gust"].append(g), rows["from"].append(d)
    at = {k: [round(p[0] - c0, 4), round(p[1] - r0, 4)] for k, p in corner.items()}
    out["winds"] = {"cols": c1 - c0 + 1, "rows": r1 - r0 + 1, "corners": at, "time": [f"{t:%Y-%m-%dT%H:%M}" for t in hours], **rows}
    return out


# --- ground -------------------------------------------------------------------------------------------------------


def elevation(sq: Square) -> np.ndarray:
    corners = [sq.lonlat(x, y) for x in sq.box[::2] for y in sq.box[1::2]]
    out = None
    for name in {f"n{math.floor(lat) + 1}w{math.ceil(-lon):03d}" for lon, lat in corners}:
        a = sq.read(f"{DEM}/{name}/USGS_13_{name}.tif").astype(np.float32)
        a[a < -500] = np.nan
        out = a if out is None else np.where(np.isfinite(out), out, a)
    if not np.isfinite(out).all():
        raise SystemExit("elevation has holes")
    return out


def overture(sq: Square, theme: str, kind: str) -> list[tuple[str, object]]:
    import pyarrow.fs as pf
    import pyarrow.parquet as pq
    import shapely

    ll = [sq.lonlat(x, y) for x in sq.box[::2] for y in sq.box[1::2]]
    w, e, s, n = min(p[0] for p in ll), max(p[0] for p in ll), min(p[1] for p in ll), max(p[1] for p in ll)
    release = sorted(re.findall(r"release/(2[^/<]*)/", get(f"{OVERTURE}/?prefix=release/&delimiter=/").decode()))[-1]
    fs = pf.S3FileSystem(anonymous=True, region="us-west-2", request_timeout=60, connect_timeout=20)
    files = [f.path for f in fs.get_file_info(pf.FileSelector(f"overturemaps-us-west-2/release/{release}/theme={theme}/type={kind}")) if f.path.endswith("parquet")]

    def one(path: str):
        f, out = pq.ParquetFile(fs.open_input_file(path)), []
        md = f.metadata
        col = {md.row_group(0).column(i).path_in_schema: i for i in range(md.num_columns)}
        for g in range(md.num_row_groups):
            st = {k: md.row_group(g).column(col[f"bbox.{k}"]).statistics for k in ("xmin", "xmax", "ymin", "ymax")}
            if st["xmin"].min > e or st["xmax"].max < w or st["ymin"].min > n or st["ymax"].max < s:
                continue
            for r in f.read_row_group(g, columns=["geometry", "bbox", "class"]).to_pylist():
                b = r["bbox"]
                if b["xmin"] <= e and b["xmax"] >= w and b["ymin"] <= n and b["ymax"] >= s:
                    shape = shapely.transform(shapely.from_wkb(r["geometry"]), lambda a: np.column_stack(transform(4326, sq.epsg, a[:, 0], a[:, 1])))
                    out.append((r["class"], shape))
        return out

    with ThreadPoolExecutor(16) as p:
        return [r for part in p.map(one, files) for r in part]


def cut_roads(sq: Square, fuel: np.ndarray) -> None:
    from PIL import Image, ImageDraw

    img = Image.new("L", (sq.n, sq.n), 0)
    d = ImageDraw.Draw(img)
    at = lambda p: ((p[0] - sq.west) / sq.cell, (sq.box[3] - p[1]) / sq.cell)
    for cls, g in overture(sq, "transportation", "segment"):
        w = ROAD_WIDTH_M.get(cls)
        if w and g.geom_type == "LineString":
            d.line([at(p) for p in g.coords], fill=1, width=max(1 if w < 9 else 2, round((w + (14 if w >= 16 else 0)) / sq.cell)))
    for _, g in overture(sq, "buildings", "building"):
        for q in getattr(g, "geoms", [g]):
            d.polygon([at(p) for p in q.exterior.coords], fill=1)
    fuel[np.asarray(img) > 0] = 91


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("id")
    ap.add_argument("--landfire", default=str(ROOT / ".cache" / "landfire"), help="folder with <id>/<layer>.tif")
    ap.add_argument("--only", default="", help="weather or ground: redo just that part")
    a = ap.parse_args()
    out = ROOT / "replays" / a.id
    src = json.loads((out / "source.json").read_text())
    sq = Square(src)
    lon, lat = sq.lonlat(sq.west + sq.size / 2, sq.south + sq.size / 2)
    starts = []
    for s in src["ignitions"]:
        o, b = sq.lonlat(s["x"], s["y"])
        starts.append({"col": int((s["x"] - sq.west) // sq.cell), "row": int((sq.box[3] - s["y"]) // sq.cell), "lat": round(b, 5), "lon": round(o, 5), "t": s["t"]})
    if a.only != "ground":
        w = weather(starts[0]["lat"], starts[0]["lon"], when(starts[0]["t"]), sq=sq)
        winds = w.pop("winds")
        (out / "winds.json").write_text(json.dumps(winds, separators=(",", ":")))
        (out / "weather.json").write_text(json.dumps(w, separators=(",", ":")))
        print("weather: hours missing", sum(v is None for v in w["temperature_2m"]), "rain before", round(sum(w["precipitation"][: 22 * 24]), 1), "mm", flush=True)
    if a.only == "weather":
        return
    real = outlined(sq, src["outline"], src.get("holes", [])) if "outline" in src else burned(sq, src["before"], src["after"], src)
    print("burned acres", round(real.sum() * sq.cell**2 / 4046.86), "official", src["official_acres"], flush=True)
    elev = elevation(sq)
    lf = {k: sq.read(f"{a.landfire}/{a.id}/{k}.tif", Resampling.nearest).astype(int) for k in LAYERS}
    fuel = lf["FBFM40"]
    fuel[(fuel < 91) | (fuel > 204)] = 99
    cut_roads(sq, fuel)
    # A reported start is only good to a street or so. Light the nearest ground that really burned and that the fire could
    # leave: at least 5 ha of fuel in one piece, not a strip between two roads.
    able = np.zeros_like(real)
    for patch in patches(real & (fuel > 100), 1):
        if len(patch) * sq.cell**2 >= 5e4:
            able[tuple(np.array(patch).T)] = True
    rr, cc = np.nonzero(able)
    for s in starts:
        k = np.argmin(np.hypot(rr - s["row"], cc - s["col"]))
        s["moved_m"] = round(float(np.hypot(rr[k] - s["row"], cc[k] - s["col"]) * sq.cell))
        s["row"], s["col"] = int(rr[k]), int(cc[k])
        s["up_m"] = round(float(elev[rr[k], cc[k]]))
    print("start moved", [s["moved_m"] for s in starts], "m", flush=True)
    u8 = lambda v: np.clip(np.round(v), 0, 255).astype("u1")
    # LANDFIRE stores height and base height in m x 10 and density in kg/m3 x 100.
    layers = [("elev_dm", "u16", np.round(elev * 10).astype("<u2")), ("fuel", "u8", u8(fuel)), ("tall_cover_pct", "u8", u8(lf["CC"])),
              ("tall_height_dm", "u8", u8(lf["CH"])), ("canopy_base_dm", "u8", u8(lf["CBH"])), ("canopy_density_x100", "u8", u8(lf["CBD"])), ("burned", "u8", u8(real))]
    (out / "ground.bin.gz").write_bytes(gzip.compress(b"".join(v.tobytes() for *_, v in layers), 9, mtime=0))
    fire = {
        "id": a.id, "name": src["name"], "where": src["where"], "epsg": sq.epsg, "extent_utm": list(sq.box), "size_m": sq.size,
        "grid": {"px": sq.n, "cell_m": sq.cell}, "center": {"lat": round(lat, 5), "lon": round(lon, 5)}, "official_acres": src["official_acres"],
        "ignitions": starts, "growth": growth(src, sq), "layers": [[k, t] for k, t, _ in layers],
    }
    (out / "fire.json").write_text(json.dumps(fire, indent=1) + "\n")
    codes, k = np.unique(fuel[real], return_counts=True)
    print("fuel that burned", {int(c): round(float(v / real.sum()), 2) for c, v in sorted(zip(codes, k), key=lambda p: -p[1])[:8]})


if __name__ == "__main__":
    main()
