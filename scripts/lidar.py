"""Trees, plant cover and roofs from Utah's 2020 lidar, checked against the 2024 photo (used by prep_data.py).

Works on one square of the map at a time. Measured buildings gain "eave" and "ridge" (m above ground), and outlines move
to where the roofs are.
"""
from __future__ import annotations

import gzip
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

import roofs
from photo import Photo, ndvi
from region import Square
from surface import MARGIN, PX, Surface

MAX_TREE_M = 34.0  # anything taller here is a power line or a stray return
TREE_FILES = 2  # tree files along one side of a square of the map
PARTS = 4  # each file is sorted into this many smaller squares a side



def footprints(buildings, S: Surface, r0: int, c0: int, n: int, grow_m: float) -> np.ndarray:
    """Cells under buildings, in a window of the lidar grid."""
    img = Image.new("L", (n, n), 0)
    d = ImageDraw.Draw(img)
    for b in buildings:
        pts = [((x - S.west) / PX - c0, (S.north - y) / PX - r0) for x, y in b["ring"]]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        if max(xs) < -20 or max(ys) < -20 or min(xs) > n + 20 or min(ys) > n + 20:
            continue
        d.polygon(pts, fill=1)
        d.line(pts + [pts[0]], fill=1, width=max(1, int(round(2 * grow_m / PX))))
    return np.asarray(img, dtype=bool)


def measure_roofs(S: Surface, P: Photo, buildings: list[dict]) -> dict[int, dict]:
    """Measures every building it's given, moves its outline to its roof, and returns the roofs by place in the list."""
    found, moves = {}, []
    for k, b in enumerate(buildings):
        got = roofs.measure(S, b) or roofs.simple(S, b)
        if got:
            found[k] = got
        if got and "simple" not in got:
            moves.append((*np.mean(b["ring"], 0), *got["move"]))
    moves = np.array(moves).reshape(-1, 4)
    listed = {}
    for k, b in enumerate(buildings):
        ring = np.array(b["ring"], float)
        if k not in found:
            # Outlines nearby were traced from the same photo, so this one is off by about as much.
            d = np.hypot(moves[:, 0] - ring[:, 0].mean(), moves[:, 1] - ring[:, 1].mean())
            near = np.argsort(d)[:9]
            # Outlines traced from the 2024 photo itself (data/traced.json) are within a metre already.
            if len(near) == 9 and d[near[-1]] < 3000 and b.get("source") != "photo":
                ring = ring + np.median(moves[near, 2:], 0)
            b["ring"] = [[round(float(x), 1), round(float(y), 1)] for x, y in ring]
            b["floor"] = round(_ground_under(S, ring), 1)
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
            c = v[ring_i].mean(0)
            faces.append({"c": [int(i) for i in ring_i], "h": [int(round((z - floor) * 100)) for z in h], "rgb": _roof_colour(P, *c)})
        b["rgb"] = faces[0]["rgb"]
        listed[k] = {"xy": [int(round(q * 100)) for p in v for q in p], "faces": faces, "off": round(g["off_mean"], 3), "moved": round(math.hypot(*g["move"]), 2), **({"simple": 1} if "simple" in g else {})}
    return listed


def _roof_colour(P: Photo, x: float, y: float) -> list[int]:
    q = P.patch(x - 1.2, y + 1.2, 2.4, 2.4, 0.6)[:3]
    return [int(v) for v in np.median(q.reshape(3, -1), 1)]


def _ground_under(S: Surface, ring: np.ndarray) -> float:
    keep = lambda v: int(np.clip(v, -MARGIN, S.n + MARGIN - 1))
    return min(float(S.ground(r, r + 1, c, c + 1)[0, 0]) for r, c in ((keep(S.row(y)), keep(S.col(x))) for x, y in ring))


def _outline(g: dict, mapped: np.ndarray) -> list:
    """The biggest loop around the roof."""
    from shapely import union_all
    from shapely.geometry import Polygon

    u = union_all([Polygon(g["corners"][i]).buffer(0.02) for i, _ in g["faces"]])
    if u.geom_type != "Polygon":
        u = max(u.geoms, key=lambda p: p.area)
    ring = np.array(u.simplify(0.15).exterior.coords[:-1])
    return [[round(float(x), 1), round(float(y), 1)] for x, y in (ring if len(ring) >= 3 else mapped)]


OAK, EVERGREEN, ASPEN, MAPLE = 0, 1, 2, 3
# LANDFIRE's names for what grows somewhere: aspen forest, and bigtooth maple.
ASPEN_LAND, MAPLE_LAND = (7011, 7061), (7012,)


def kinds(top, drop, nir, fall, land) -> np.ndarray:
    """What each tree is. Evergreens are still green in late October (Sentinel-2) and dark in July's infrared, or have a
    spire's shape. Among the rest, LANDFIRE says where aspen and maple grow; the low ones are Gambel oak, which seldom tops
    6 m here. The limits are this project's estimate, set where they matched bare-tree photos from November 2021."""
    spire = (top > 4) & (((drop > 1.9) & (nir < 130)) | ((drop > 1.2) & (nir < 95)))
    green = (top > 4) & (((fall > 0.5) & (nir < 135)) | ((fall > 0.42) & (nir < 105)))
    broad = np.where(np.isin(land, ASPEN_LAND) & (top > 4.5), ASPEN, np.where(np.isin(land, MAPLE_LAND) & (top > 3.5), MAPLE, np.where(top > 9, ASPEN, OAK)))
    return np.where((spire & (fall > 0.3)) | green, EVERGREEN, broad)


def find_trees(S: Surface, P: Photo, buildings, q: Square, fall, land) -> tuple[np.ndarray, int]:
    """Treetops are local peaks in height, looking further around taller ones.

    `fall` and `land` give late October greenness and LANDFIRE's vegetation at places x, y.
    Columns: x, y, ground height, height, radius, kind, red, green, blue."""
    from scipy.spatial import cKDTree

    block, pad, over = S.n // 4, 24, 60  # trees up to 30 m past the edge are found too, so spacing there comes out right
    rows, gone = [], 0
    for r in range(0, S.n, block):
        for c in range(0, S.n, block):
            top_, left = (over if r == 0 else 0), (over if c == 0 else 0)
            bottom, right = (over if r + block >= S.n else 0), (over if c + block >= S.n else 0)
            n = block + 2 * (pad + over)
            r0, c0 = r - pad - over, c - pad - over
            a = S.above(r0, r0 + n, c0, c0 + n)
            a[footprints(buildings, S, r0, c0, n, 1.5)] = 0  # roofs aren't trees
            a[a > MAX_TREE_M] = 0
            s = nd.gaussian_filter(a, 0.9)
            peak = np.zeros(s.shape, bool)
            for lo, hi, win_m in ((1.8, 5, 3.0), (5, 10, 4.0), (10, 99, 5.0)):
                peak |= (s >= lo) & (s < hi) & (s == nd.maximum_filter(s, size=int(win_m / PX) | 1))
            rr, cc = np.nonzero(peak)
            m = pad + over
            keep = (rr >= m - top_) & (rr < m + block + bottom) & (cc >= m - left) & (cc < m + block + right)
            rr, cc = rr[keep], cc[keep]
            if not len(rr):
                continue
            top = nd.maximum_filter(a, size=3)[rr, cc]
            # How far the crown falls away 1.5 m from its tip: spires are conifers.
            ring = np.mean([a[rr + int(round(3 * math.sin(t))), cc + int(round(3 * math.cos(t)))] for t in np.arange(8) * math.pi / 4], 0)
            p = P.patch(S.west + c0 * PX, S.north - r0 * PX, n * PX, n * PX, PX)
            nir, green = nd.uniform_filter(p[3], 5)[rr, cc], nd.uniform_filter(ndvi(p), 5)[rr, cc]
            tx, ty = S.west + (cc + c0 + 0.5) * PX, S.north - (rr + r0 + 0.5) * PX
            kind = kinds(top, top - ring, nir, fall(tx, ty), land(tx, ty))
            # Standing in 2020, but bare in 2024: cut, or never a tree (a new house, a pole, a truck).
            alive = green > 0.04
            # Colour of the sunlit half of the crown.
            lit = np.stack([nd.percentile_filter(p[b], 70, size=5)[rr, cc] for b in range(3)], 1)
            z = S.ground(r0, r0 + n, c0, c0 + n)[rr, cc]
            t = np.column_stack([tx, ty, z, top, np.zeros(len(rr)), kind, lit, green])
            gone += int((~alive & _in(t, q)).sum())
            rows.append(t[alive])
    if not rows:
        return np.zeros((0, 9)), gone
    t = np.concatenate(rows)
    # Tall, on its own and hardly green: a mast or a pole over grass (Lewis Peak has several).
    # Over 20 m with nothing else around, a little green is only the grass showing through.
    odd = np.nonzero(((t[:, 3] > 6) & (t[:, 9] < 0.15)) | ((t[:, 3] > 20) & (t[:, 9] < 0.27)))[0]
    around = cKDTree(t[:, :2]).query_ball_point(t[odd, :2], 15, return_length=True) - 1
    mast = around <= np.where(t[odd, 9] < 0.15, 2, 1)
    gone += int(_in(t[odd[mast]], q).sum())
    t = np.delete(t, odd[mast], 0)
    near = cKDTree(t[:, :2]).query(t[:, :2], k=2)[0][:, 1]
    cap = np.where(t[:, 5] == EVERGREEN, 0.6 + 0.15 * t[:, 3], 0.9 + 0.22 * t[:, 3])
    t[:, 4] = np.clip(0.62 * near, 0.7, cap)
    return t[_in(t, q), :9], gone


def _in(t: np.ndarray, q: Square) -> np.ndarray:
    return (t[:, 0] >= q.west) & (t[:, 0] < q.east) & (t[:, 1] > q.south) & (t[:, 1] <= q.north)


def write_trees(t: np.ndarray, base: float, q: Square, folder: Path) -> int:
    """TREE_FILES x TREE_FILES gzipped files, named by column and row across the whole map from its north-west corner.
    Each has 16 counts (u32), one per smaller square from the north-west, then every tree's x (u16), y (u16, both 0.025 m
    from the file's south-west corner), ground (u16, 0.025 m above `base`), height (u8, 0.15 m), radius (u8, 0.05 m), kind
    (u8: 0 oak, 1 evergreen, 2 aspen, 3 maple), red, green and blue (u8), one list after another. Within a smaller square the tallest come first, so
    a far view can draw just the front of the list."""
    side = q.side / TREE_FILES
    part = side / PARTS
    total = 0
    for i in range(TREE_FILES):
        for j in range(TREE_FILES):
            west, south = q.west + i * side, q.north - (j + 1) * side
            lx, ly = t[:, 0] - west, t[:, 1] - south
            own = (lx >= 0) & (lx < side) & (ly > 0) & (ly <= side)
            p, lx, ly = t[own], lx[own], ly[own]
            col, row = np.minimum(PARTS - 1, lx // part).astype(int), PARTS - 1 - np.minimum(PARTS - 1, ly // part).astype(int)
            order = np.lexsort((-p[:, 3], row * PARTS + col))
            p, lx, ly, cell = p[order], lx[order], ly[order], (row * PARTS + col)[order]
            counts = np.bincount(cell, minlength=PARTS**2)
            u8 = lambda v: np.clip(np.round(v), 0, 255).astype(np.uint8).tobytes()
            u16 = lambda v: np.clip(np.round(v), 0, 65535).astype("<u2").tobytes()
            body = struct.pack("<16I", *counts) + u16(lx / 0.025) + u16(ly / 0.025) + u16((p[:, 2] - base) / 0.025) + u8(p[:, 3] / 0.15) + u8(p[:, 4] / 0.05) + u8(p[:, 5]) + b"".join(u8(p[:, 6 + b]) for b in range(3))
            data = gzip.compress(body, 9, mtime=0)
            (folder / f"{q.x * TREE_FILES + i}-{q.y * TREE_FILES + j}.bin").write_bytes(data)
            total += len(data)
    return total


def cover(S: Surface, buildings, cell: float) -> np.ndarray:
    """Per 10 m cell: % covered by plants over 2 m, their height in 0.1 m (90th percentile), % covered by brush 0.4 to 2 m."""
    k = int(cell / PX)
    grid = S.n // k
    a = S.above(0, S.n, 0, S.n)
    a[footprints(buildings, S, 0, 0, S.n, 1.5)] = 0
    a[a > MAX_TREE_M] = 0
    a = a.reshape(grid, k, grid, k).transpose(0, 2, 1, 3).reshape(grid, grid, k * k)
    out = np.zeros((grid, grid, 3), np.uint8)
    tall = a > 2
    out[..., 0] = np.round(100 * tall.mean(2))
    s = np.sort(np.where(tall, a, 0), 2)  # the 90th percentile of the tall part
    n = tall.sum(2)
    at = np.clip(k * k - n + np.floor(0.9 * n).astype(int), 0, k * k - 1)
    out[..., 1] = np.clip(np.take_along_axis(s, at[..., None], 2)[..., 0] * 10, 0, 255)
    out[..., 2] = np.round(100 * ((a > 0.4) & ~tall).mean(2))
    return out
