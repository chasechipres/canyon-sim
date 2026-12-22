"""Trees, plant cover and roofs from Utah's 2020 lidar, checked against the 2024 photo (used by prep_data.py).

Writes:
  trees/X-Y.bin   trees of one 1.5 km square (see write_trees)
  veg.png         per sim cell: red, % covered by plants taller than 2 m; green, height of the tall plants in 0.1 m (90th
                  percentile). % covered by brush 0.4 to 2 m goes to .cache/work/brush.png, for sharpening the fuel map
  roofs.json      roof faces of every building the lidar could measure
  features.json   buildings gain "eave" and "ridge" (m above ground), and their outlines move to where the roofs are
"""
from __future__ import annotations

import gzip
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

import roofs
from photo import Photo, ndvi
from surface import PX, Surface

MAX_TREE_M = 34.0  # anything taller here is a power line or a stray return
TREE_TILES = 8  # tree files along one side of the map
PARTS = 4  # each file is sorted into this many squares a side


def footprints(features, r0: int, c0: int, n: int, size_m: float, grow_m: float, rings=None) -> np.ndarray:
    """Cells under buildings, in a window of the lidar grid."""
    img = Image.new("L", (n, n), 0)
    d = ImageDraw.Draw(img)
    for b in features["buildings"]:
        pts = [(x / PX - c0, (size_m - y) / PX - r0) for x, y in b["ring"]]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        if max(xs) < -20 or max(ys) < -20 or min(xs) > n + 20 or min(ys) > n + 20:
            continue
        d.polygon(pts, fill=1)
        d.line(pts + [pts[0]], fill=1, width=max(1, int(round(2 * grow_m / PX))))
    return np.asarray(img, dtype=bool)


def measure_roofs(S: Surface, P: Photo, features, size_m: float, out: Path, log) -> dict:
    found, moves = {}, []
    for k, b in enumerate(features["buildings"]):
        for old in ("eave", "ridge", "floor", "rgb"):
            b.pop(old, None)
        got = roofs.measure(S, b, size_m)
        if got:
            found[k] = got
            mid = np.mean(b["ring"], 0)
            moves.append((*mid, *got["move"]))
        if k % 500 == 499:
            log(f"  {k + 1} buildings, {len(found)} roofs measured")
    moves = np.array(moves)
    listed = []
    for k, b in enumerate(features["buildings"]):
        ring = np.array(b["ring"], float)
        if k not in found:
            # Outlines nearby were traced from the same photo, so this one is off by about as much.
            d = np.hypot(moves[:, 0] - ring[:, 0].mean(), moves[:, 1] - ring[:, 1].mean())
            near = np.argsort(d)[:9]
            if d[near[-1]] < 3000:
                ring = ring + np.median(moves[near, 2:], 0)
            b["ring"] = [[round(float(x), 1), round(float(y), 1)] for x, y in ring]
            b["floor"] = round(float(_ground_under(S, ring, size_m)), 1)
            b["rgb"] = _roof_colour(P, *ring.mean(0))
            continue
        g = found[k]
        v, floor = g["corners"], g["floor"]
        b["ring"] = _outline(g, ring + g["move"])
        area = 0.5 * abs(sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(b["ring"], b["ring"][1:] + b["ring"][:1])))
        b["area"] = round(area, 1)
        hs = np.concatenate([np.array(h) for _, h in g["faces"]]) - floor
        b["eave"], b["ridge"] = round(float(np.percentile(hs, 25)), 1), round(float(hs.max()), 1)
        b["height"], b["floor"] = b["ridge"], round(floor, 1)
        faces = []
        for ring_i, h in g["faces"]:
            pts = v[ring_i]
            c = pts.mean(0)
            faces.append({"c": [int(i) for i in ring_i], "h": [int(round((z - floor) * 100)) for z in h], "rgb": _roof_colour(P, *c)})
        b["rgb"] = faces[0]["rgb"]
        listed.append({"b": k, "xy": [int(round(q * 100)) for p in v for q in p], "faces": faces, "off": round(g["off_mean"], 3)})
    (out / "roofs.json").write_text(json.dumps(listed, separators=(",", ":")))
    off = np.array([g["off_mean"] for g in found.values()])
    dist = np.hypot(moves[:, 2], moves[:, 3])
    info = {
        "file": "roofs.json", "measured": len(found), "of": len(features["buildings"]), "faces": sum(len(g["faces"]) for g in found.values()),
        "height_off_m": [round(float(np.percentile(off, q)), 3) for q in (50, 90)],
        "outline_moved_m": [round(float(np.percentile(dist, q)), 2) for q in (50, 90)],
    }
    log(f"  measured {len(found)} of {len(features['buildings'])} roofs: {info}")
    return info


def _roof_colour(P: Photo, x: float, y: float) -> list[int]:
    q = P.patch(x - 1.2, y + 1.2, 2.4, 2.4, 0.6)[:3]
    return [int(v) for v in np.median(q.reshape(3, -1), 1)]


def _ground_under(S: Surface, ring: np.ndarray, size_m: float) -> float:
    c, r = np.clip((ring[:, 0] / PX).astype(int), 0, S.n - 1), np.clip(((size_m - ring[:, 1]) / PX).astype(int), 0, S.n - 1)
    return min(float(S.ground(a, a + 1, b, b + 1)[0, 0]) for a, b in zip(r, c))


def _outline(g: dict, mapped: np.ndarray) -> list:
    """The biggest loop around the roof."""
    from shapely import union_all
    from shapely.geometry import Polygon

    u = union_all([Polygon(g["corners"][i]).buffer(0.02) for i, _ in g["faces"]])
    if u.geom_type != "Polygon":
        u = max(u.geoms, key=lambda p: p.area)
    ring = np.array(u.simplify(0.15).exterior.coords[:-1])
    return [[round(float(x), 1), round(float(y), 1)] for x, y in (ring if len(ring) >= 3 else mapped)]


def find_trees(S: Surface, P: Photo, features, size_m: float, log) -> tuple[np.ndarray, int]:
    """Treetops are local peaks in height, looking further around taller ones.

    Columns: x, y, ground height, height, radius, conifer, red, green, blue."""
    from scipy.spatial import cKDTree

    block, pad = 1500, 24
    rows, gone = [], 0
    for r in range(0, S.n, block):
        for c in range(0, S.n, block):
            n = block + 2 * pad
            r0, c0 = r - pad, c - pad
            a = S.above(r0, r0 + n, c0, c0 + n)
            a[footprints(features, r0, c0, n, size_m, 1.5)] = 0  # roofs aren't trees
            a[a > MAX_TREE_M] = 0
            s = nd.gaussian_filter(a, 0.9)
            peak = np.zeros(s.shape, bool)
            for lo, hi, win_m in ((1.8, 5, 3.0), (5, 10, 4.0), (10, 99, 5.0)):
                peak |= (s >= lo) & (s < hi) & (s == nd.maximum_filter(s, size=int(win_m / PX) | 1))
            rr, cc = np.nonzero(peak)
            keep = (rr >= pad) & (rr < pad + block) & (cc >= pad) & (cc < pad + block)
            rr, cc = rr[keep], cc[keep]
            if not len(rr):
                continue
            top = nd.maximum_filter(a, size=3)[rr, cc]
            # How far the crown falls away 1.5 m from its tip: spires are conifers.
            ring = np.mean([a[rr + int(round(3 * math.sin(t))), cc + int(round(3 * math.cos(t)))] for t in np.arange(8) * math.pi / 4], 0)
            p = P.patch(c0 * PX, size_m - r0 * PX, n * PX, n * PX, PX)
            nir, green = nd.uniform_filter(p[3], 5)[rr, cc], nd.uniform_filter(ndvi(p), 5)[rr, cc]
            conifer = (top > 4) & (((top - ring > 1.9) & (nir < 130)) | ((top - ring > 1.2) & (nir < 95)))
            # Standing in 2020, but bare in 2024: cut, or never a tree (a new house, a pole, a truck).
            alive = green > 0.04
            gone += int((~alive).sum())
            # Colour of the sunlit half of the crown.
            lit = np.stack([nd.percentile_filter(p[b], 70, size=5)[rr, cc] for b in range(3)], 1)
            z = S.ground(r0, r0 + n, c0, c0 + n)[rr, cc]
            t = np.column_stack([(cc + c0 + 0.5) * PX, size_m - (rr + r0 + 0.5) * PX, z, top, np.zeros(len(rr)), conifer, lit, green])
            rows.append(t[alive])
        if (r // block) % 4 == 3:
            log(f"  trees: {min(100, 100 * (r + block) // S.n)}% of the map")
    t = np.concatenate(rows)
    # Tall, on its own and hardly green: a mast or a pole over grass (Lewis Peak has several).
    # Over 20 m with nothing else around, a little green is only the grass showing through.
    odd = np.nonzero(((t[:, 3] > 6) & (t[:, 9] < 0.15)) | ((t[:, 3] > 20) & (t[:, 9] < 0.27)))[0]
    around = cKDTree(t[:, :2]).query_ball_point(t[odd, :2], 15, return_length=True) - 1
    mast = around <= np.where(t[odd, 9] < 0.15, 2, 1)
    t = np.delete(t, odd[mast], 0)
    gone += int(mast.sum())
    near = cKDTree(t[:, :2]).query(t[:, :2], k=2)[0][:, 1]
    cap = np.where(t[:, 5] > 0, 0.6 + 0.15 * t[:, 3], 0.9 + 0.22 * t[:, 3])
    t[:, 4] = np.clip(0.62 * near, 0.7, cap)
    return t[:, :9], gone


def write_trees(t: np.ndarray, S: Surface, size_m: float, out: Path) -> int:
    """One gzipped file per square: 16 counts (u32), one per smaller square from the north-west, then every tree's x (u16),
    y (u16, both 0.025 m from the file's south-west corner), ground (u16, 0.02 m above the map's base), height (u8,
    0.15 m), radius (u8, 0.05 m), kind (u8, 1 = conifer), red, green and blue (u8), one list after another. Within a smaller
    square the tallest come first, so a far view can draw just the front of the list."""
    folder = out / "trees"
    folder.mkdir(exist_ok=True)
    for f in folder.glob("*.bin"):
        f.unlink()
    side = size_m / TREE_TILES
    part = side / PARTS
    tx, ty = (t[:, 0] // side).astype(int), (t[:, 1] // side).astype(int)
    total = 0
    for x in range(TREE_TILES):
        for y in range(TREE_TILES):
            q = t[(tx == x) & (ty == y)]
            lx, ly = q[:, 0] - x * side, q[:, 1] - y * side
            col, row = np.minimum(PARTS - 1, lx // part).astype(int), PARTS - 1 - np.minimum(PARTS - 1, ly // part).astype(int)
            order = np.lexsort((-q[:, 3], row * PARTS + col))
            q, lx, ly, cell = q[order], lx[order], ly[order], (row * PARTS + col)[order]
            counts = np.bincount(cell, minlength=PARTS**2)
            u8 = lambda v: np.clip(np.round(v), 0, 255).astype(np.uint8).tobytes()
            u16 = lambda v: np.clip(np.round(v), 0, 65535).astype("<u2").tobytes()
            body = struct.pack("<16I", *counts) + u16(lx / 0.025) + u16(ly / 0.025) + u16((q[:, 2] - S.base) / 0.02) + u8(q[:, 3] / 0.15) + u8(q[:, 4] / 0.05) + u8(q[:, 5]) + b"".join(u8(q[:, 6 + b]) for b in range(3))
            data = gzip.compress(body, 9, mtime=0)
            (folder / f"{x}-{y}.bin").write_bytes(data)
            total += len(data)
    return total


def cover(S: Surface, features, size_m: float, grid: int) -> np.ndarray:
    k = S.n // grid
    if k * grid != S.n:
        raise SystemExit("sim grid must divide the lidar grid evenly")
    out = np.zeros((grid, grid, 3), np.uint8)
    step = 50
    for r in range(0, grid, step):
        rows = min(step, grid - r)
        a = S.above(r * k, (r + rows) * k, 0, S.n)
        img = Image.new("L", (S.n, rows * k), 0)
        d = ImageDraw.Draw(img)
        for b in features["buildings"]:
            pts = [(x / PX, (size_m - y) / PX - r * k) for x, y in b["ring"]]
            if max(p[1] for p in pts) > -5 and min(p[1] for p in pts) < rows * k + 5:
                d.polygon(pts, fill=1)
                d.line(pts + [pts[0]], fill=1, width=6)
        a[np.asarray(img, bool)] = 0
        a[a > MAX_TREE_M] = 0
        a = a.reshape(rows, k, grid, k).transpose(0, 2, 1, 3).reshape(rows, grid, k * k)
        tall = a > 2
        out[r : r + rows, :, 0] = np.round(100 * tall.mean(2))
        s = np.sort(np.where(tall, a, 0), 2)  # the 90th percentile of the tall part
        n = tall.sum(2)
        at = np.clip(k * k - n + np.floor(0.9 * n).astype(int), 0, k * k - 1)
        out[r : r + rows, :, 1] = np.clip(np.take_along_axis(s, at[..., None], 2)[..., 0] * 10, 0, 255)
        out[r : r + rows, :, 2] = np.round(100 * ((a > 0.4) & ~tall).mean(2))
    return out


def write_cover(veg: np.ndarray, work: Path, out: Path) -> None:
    """The brush layer is only needed to sharpen the fuel map, so it stays out of the site."""
    Image.fromarray(veg[..., 2]).save(work / "brush.png")
    veg = veg.copy()
    veg[..., 2] = 0
    Image.fromarray(veg).save(out / "veg.png", optimize=True)


def prep(region, S: Surface, P: Photo, out: Path, meta: dict, log) -> None:
    size_m = region["size_m"]
    log("roofs, trees and cover: Utah 2020 lidar, 0.5 m")
    features = json.loads((out / "features.json").read_text())
    meta["roofs"] = measure_roofs(S, P, features, size_m, out, log)
    (out / "features.json").write_text(json.dumps(features, separators=(",", ":")))
    trees, gone = find_trees(S, P, features, size_m, log)
    size = write_trees(trees, S, size_m, out)
    log(f"  {len(trees)} trees, {trees[:, 5].mean():.0%} conifer, tallest {trees[:, 3].max():.0f} m, {gone} gone by 2024, {size / 1e6:.1f} MB")
    write_cover(cover(S, features, size_m, region["grid_px"]), S.folder, out)
    meta["trees"] = {"count": len(trees), "files": TREE_TILES, "parts": PARTS, "gone": gone, "conifer_share": round(float(trees[:, 5].mean()), 3)}
    meta["veg"] = {"file": "veg.png", "px": region["grid_px"], "channels": ["tall_cover_pct", "tall_height_dm"]}
