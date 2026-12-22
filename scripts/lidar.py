"""Trees, vegetation cover and roof heights from Utah's 2020 lidar (used by prep_data.py).

The Utah Geospatial Resource Center publishes two 0.5 m surfaces per 1 km tile: bare ground (DEM) and first return
(DSM: treetops and roofs). Their difference is the height of whatever stands there.

Writes:
  trees.bin       one record per tree, struct of arrays, little endian: u32 count, then x[u16], y[u16], height[u8],
                  radius[u8], kind[u8]. x, y in 0.1 m from the south-west corner; height in 0.15 m; radius in 0.05 m;
                  kind 0 = broadleaf (oak, aspen, maple), 1 = conifer.
  veg.png         RGB per sim cell: % covered by plants taller than 2 m, height of the tall plants in 0.1 m (90th
                  percentile), % covered by brush 0.4 to 2 m
  features.json   adds "eave" and "ridge" (m above ground, 25th and 95th percentile of the roof) to buildings the
                  lidar saw
"""
from __future__ import annotations

import io
import json
import struct
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

BUCKET = "https://storage.googleapis.com/state-of-utah-sgid-downloads/lidar/northern-central-utah-2020/QL1"
PX = 0.5
MAX_TREE_M = 32.0  # anything taller here is a power line or a stray return


def tile_names(bbox) -> list[tuple[str, int, int]]:
    """US National Grid 1 km tiles (zone 12T, square VL) covering a UTM box: name, west edge, south edge."""
    out = []
    for e in range(int(bbox[0] // 1000), int((bbox[2] - 1) // 1000) + 1):
        for n in range(int(bbox[1] // 1000), int((bbox[3] - 1) // 1000) + 1):
            if not (400 <= e < 500 and 4500 <= n < 4600):
                raise SystemExit("lidar tile naming is only set up for grid square 12TVL")
            out.append((f"12TVL{e - 400:02d}{n - 4500:02d}", e * 1000, n * 1000))
    return out


def read_tile(body: bytes) -> tuple[np.ndarray, float, float]:
    """Heights plus the tile's west and north edge."""
    import tifffile

    z = zipfile.ZipFile(io.BytesIO(body))
    name = next(x for x in z.namelist() if x.lower().endswith(".tif"))
    page = tifffile.TiffFile(io.BytesIO(z.read(name))).pages[0]
    tie = page.tags[33922].value
    scale = page.tags[33550].value
    if abs(scale[0] - PX) > 1e-6:
        raise SystemExit(f"{name}: expected {PX} m pixels, got {scale[0]}")
    return page.asarray().astype(np.float32), tie[3], tie[4]


def heights(fetch, bbox, log) -> np.ndarray:
    """Height above ground, decimetres, for the whole square. Row 0 is north."""
    size = int(round((bbox[2] - bbox[0]) / PX))
    out = np.zeros((size, size), dtype=np.uint16)
    # Tiles are named by the last two digits of their km easting and northing: 458 km, 4514 km is 5814.
    for name, _, _ in tile_names(bbox):
        dem, west, north = read_tile(fetch(f"{BUCKET}/DEMs/{name}.zip"))
        dsm, w2, n2 = read_tile(fetch(f"{BUCKET}/DSMs/{name}.zip"))
        if (west, north) != (w2, n2) or dem.shape != dsm.shape:
            raise SystemExit(f"{name}: ground and surface tiles don't line up")
        ok = (dem > 0) & (dsm > 0)
        h = np.where(ok, np.clip(dsm - dem, 0, 100), 0)
        c0, r0 = int(round((west - bbox[0]) / PX)), int(round((bbox[3] - north) / PX))
        rs, cs = max(0, -r0), max(0, -c0)
        re, ce = min(h.shape[0], size - r0), min(h.shape[1], size - c0)
        if re > rs and ce > cs:
            out[r0 + rs : r0 + re, c0 + cs : c0 + ce] = np.round(h[rs:re, cs:ce] * 10).astype(np.uint16)
        log(f"  {name}")
    return out


def footprint_mask(features, size_m: float, px: int, grow_m: float) -> np.ndarray:
    img = Image.new("L", (px, px), 0)
    d = ImageDraw.Draw(img)
    k = px / size_m
    for b in features["buildings"]:
        pts = [(x * k, (size_m - y) * k) for x, y in b["ring"]]
        d.polygon(pts, fill=1)
        if grow_m:
            d.line(pts + [pts[0]], fill=1, width=max(1, int(round(2 * grow_m * k))))
    return np.asarray(img, dtype=bool)


def roof_heights(h_dm: np.ndarray, features, size_m: float) -> int:
    n, seen = h_dm.shape[0], 0
    k = n / size_m
    for b in features["buildings"]:
        b.pop("eave", None), b.pop("ridge", None)
        pts = np.array([(x * k, (size_m - y) * k) for x, y in b["ring"]])
        c0, r0 = np.maximum(0, np.floor(pts.min(0)).astype(int))
        c1, r1 = np.minimum(n, np.ceil(pts.max(0)).astype(int) + 1)
        if c1 - c0 < 2 or r1 - r0 < 2:
            continue
        m = Image.new("L", (int(c1 - c0), int(r1 - r0)), 0)
        ImageDraw.Draw(m).polygon([(x - c0, y - r0) for x, y in pts], fill=1)
        v = h_dm[r0:r1, c0:c1][np.asarray(m, dtype=bool)] / 10.0
        # Newer than the 2020 flight, or gone: mostly bare ground under the outline.
        if v.size < 12 or (v > 2).mean() < 0.6:
            continue
        roof = v[(v > 2) & (v < 25)]
        b["eave"] = round(float(np.percentile(roof, 25)), 1)
        b["ridge"] = round(float(np.percentile(roof, 95)), 1)
        b["height"] = b["ridge"]
        seen += 1
    return seen


def find_trees(h_dm: np.ndarray, photo: np.ndarray, size_m: float) -> np.ndarray:
    """Treetops are local peaks in height, looking further around taller ones. Columns: x, y, height, radius, kind."""
    from scipy.ndimage import gaussian_filter, maximum_filter
    from scipy.spatial import cKDTree

    n = h_dm.shape[0]
    rows, block, pad = [], 2000, 20
    for r in range(0, n, block):
        for c in range(0, n, block):
            r0, c0 = max(0, r - pad), max(0, c - pad)
            a = h_dm[r0 : min(n, r + block + pad), c0 : min(n, c + block + pad)].astype(np.float32) / 10
            a[a > MAX_TREE_M] = 0
            s = gaussian_filter(a, 0.9)
            peak = np.zeros(s.shape, bool)
            for lo, hi, win_m in ((1.8, 5, 3.0), (5, 10, 4.0), (10, 99, 5.0)):
                w = int(win_m / PX) | 1
                peak |= (s >= lo) & (s < hi) & (s == maximum_filter(s, size=w))
            rr, cc = np.nonzero(peak)
            keep = (rr + r0 >= r) & (rr + r0 < r + block) & (cc + c0 >= c) & (cc + c0 < c + block)
            rr, cc = rr[keep], cc[keep]
            top = maximum_filter(a, size=3)[rr, cc]
            rows.append(np.column_stack([(cc + c0 + 0.5) * PX, size_m - (rr + r0 + 0.5) * PX, top]))
    t = np.concatenate(rows)
    near = cKDTree(t[:, :2]).query(t[:, :2], k=2)[0][:, 1]
    radius = np.clip(0.62 * near, 0.7, 0.9 + 0.2 * t[:, 2])
    # Conifers read dark and bluish in the photo; oak, maple and aspen are brighter or have turned colour.
    q = photo.shape[0] / size_m
    pc = np.clip((t[:, 0] * q).astype(int), 0, photo.shape[1] - 1)
    pr = np.clip(((size_m - t[:, 1]) * q).astype(int), 0, photo.shape[0] - 1)
    rgb = photo[pr, pc].astype(np.float32)
    luma = rgb @ np.array([0.299, 0.587, 0.114], np.float32)
    conifer = (t[:, 2] > 5) & (luma < 78) & (rgb[:, 0] < rgb[:, 1] + 4)
    return np.column_stack([t, radius, conifer])


def write_trees(t: np.ndarray, out: Path) -> None:
    # Near neighbours together (100 m squares), so the file compresses and the app can draw it in blocks.
    order = np.lexsort((t[:, 0], t[:, 1], t[:, 0] // 100, t[:, 1] // 100))
    t = t[order]
    u8 = lambda v: np.clip(np.round(v), 0, 255).astype(np.uint8).tobytes()
    u16 = lambda v: np.clip(np.round(v), 0, 65535).astype("<u2").tobytes()
    out.write_bytes(
        struct.pack("<I", len(t)) + u16(t[:, 0] * 10) + u16(t[:, 1] * 10) + u8(t[:, 2] / 0.15) + u8(t[:, 3] / 0.05) + u8(t[:, 4])
    )


def cover(h_dm: np.ndarray, grid: int) -> np.ndarray:
    k = h_dm.shape[0] // grid
    if k * grid != h_dm.shape[0]:
        raise SystemExit("sim grid must divide the lidar grid evenly")
    out = np.zeros((grid, grid, 3), np.uint8)
    for r in range(grid):
        a = h_dm[r * k : (r + 1) * k].reshape(k, grid, k).transpose(1, 0, 2).reshape(grid, -1).astype(np.float32)
        a[a > MAX_TREE_M * 10] = 0
        tall = a > 20
        out[r, :, 0] = np.round(100 * tall.mean(1))
        hi = np.nanpercentile(np.where(tall, a, np.nan), 90, axis=1) if tall.any() else np.zeros(grid)
        out[r, :, 1] = np.clip(np.nan_to_num(hi), 0, 255)
        out[r, :, 2] = np.round(100 * ((a > 4) & ~tall).mean(1))
    return out


def prep_lidar(region, bbox, out: Path, meta: dict, fetch, log) -> None:
    import warnings

    warnings.filterwarnings("ignore", message="All-NaN slice")
    log("trees, cover and roofs: Utah 2020 lidar, 0.5 m")
    size_m = region["size_m"]
    h = heights(fetch, bbox, log)
    features = json.loads((out / "features.json").read_text())
    roofs = roof_heights(h, features, size_m)
    log(f"  measured {roofs} of {len(features['buildings'])} roofs")
    (out / "features.json").write_text(json.dumps(features, separators=(",", ":")))
    h[footprint_mask(features, size_m, h.shape[0], 1.5)] = 0  # roofs aren't trees
    photo = np.asarray(Image.open(out / "photo.webp").convert("RGB"))
    trees = find_trees(h, photo, size_m)
    write_trees(trees, out / "trees.bin")
    log(f"  {len(trees)} trees, {trees[:, 4].mean():.0%} conifer, tallest {trees[:, 2].max():.0f} m")
    Image.fromarray(cover(h, region["grid_px"])).save(out / "veg.png", optimize=True)
    meta["trees"] = {"file": "trees.bin", "count": len(trees)}
    meta["veg"] = {"file": "veg.png", "px": region["grid_px"], "channels": ["tall_cover_pct", "tall_height_dm", "brush_cover_pct"]}
    meta["features"]["roofs_measured"] = roofs
