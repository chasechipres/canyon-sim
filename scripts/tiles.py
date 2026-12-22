"""Ground and photo as tiles that load as you zoom (used by prep_data.py).

Level 0 is one tile for the whole map; each level halves the tiles. Level 5 tiles are 375 m across.

  photo/L-X-Y.webp   640 px a side: 0.59 m a pixel at level 5, the photo's full detail
  ground/L-X-Y.bin   heights at 257 x 257 corners (level 5: 1.46 m apart), or 513 x 513 around buildings (0.73 m)

X counts from the west, Y from the north. A ground file is gzipped: u16 corners along a side (with one extra row all
round, for slopes), u16 step in 0.1 mm, i32 lowest height in steps; then what's left of each height after predicting it from
its neighbours (left + up - upper left), sign folded into the lowest bit, all low bytes and then all high bytes.
"""
from __future__ import annotations

import gzip
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from surface import PX, Surface

LEVELS = 6
GROUND = 256
PHOTO = 640
STEPS = [0.5, 0.25, 0.12, 0.06, 0.04, 0.03]  # height step per level, m
FINE_STEP = 0.02


def pack(h: np.ndarray, step: float) -> bytes:
    v = np.round(h / step).astype(np.int32)
    low = int(v.min())
    v -= low
    if v.max() > 32000:
        raise SystemExit("a ground tile is too tall for its height step")
    p = np.zeros_like(v)
    p[0, 1:], p[1:, 0] = v[0, :-1], v[:-1, 0]
    p[1:, 1:] = v[1:, :-1] + v[:-1, 1:] - v[:-1, :-1]
    e = v - p
    z = np.where(e < 0, -2 * e - 1, 2 * e).astype(np.uint16).ravel()
    body = struct.pack("<HHi", v.shape[0], int(round(step * 1e4)), low) + (z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes()
    return gzip.compress(body, 9, mtime=0)


def corners(S: Surface, x0: float, y1: float, side: float, px: int) -> np.ndarray:
    """Heights at px + 1 corners a side from the north-west corner x0, y1 (local metres), plus one row all round."""
    k = side / px / PX  # lidar cells per corner step
    at = np.arange(-1, px + 2) * k
    pad = int(np.ceil(k + 6))
    r0, c0 = int(round((S.size_m - y1) / PX)), int(round(x0 / PX))
    n = int(round(side / PX))
    a = S.ground(r0 - pad, r0 + n + pad, c0 - pad, c0 + n + pad)
    if k > 1:
        a = nd.gaussian_filter(a, 0.42 * k)
    else:
        a = nd.gaussian_filter(a, 0.6)
    q = at + pad - 0.5
    return nd.map_coordinates(a, np.meshgrid(q, q, indexing="ij"), order=1)


def ground_tiles(S: Surface, features, out: Path, log) -> dict:
    folder = out / "ground"
    folder.mkdir(exist_ok=True)
    for f in folder.glob("*.bin"):
        f.unlink()
    n = 1 << (LEVELS - 1)
    side = S.size_m / n
    near = np.zeros((n, n), bool)
    for b in features["buildings"]:
        xs, ys = [p[0] for p in b["ring"]], [S.size_m - p[1] for p in b["ring"]]
        near[max(0, int((min(ys) - 50) // side)) : int((max(ys) + 50) // side) + 1, max(0, int((min(xs) - 50) // side)) : int((max(xs) + 50) // side) + 1] = True
    total = 0
    # All corners of level 5, kept so coarser levels are made from finer ones.
    whole = np.zeros((n * GROUND + 3, n * GROUND + 3), np.float32)
    for r in range(n):
        for c in range(n):
            h = corners(S, c * side, S.size_m - r * side, side, GROUND)
            whole[r * GROUND : (r + 1) * GROUND + 3, c * GROUND : (c + 1) * GROUND + 3] = h
            data = pack(corners(S, c * side, S.size_m - r * side, side, 2 * GROUND), FINE_STEP) if near[r, c] else pack(h, STEPS[LEVELS - 1])
            (folder / f"{LEVELS - 1}-{c}-{r}.bin").write_bytes(data)
            total += len(data)
        if r % 8 == 7:
            log(f"  ground: {100 * (r + 1) // n}%")
    for level in range(LEVELS - 2, -1, -1):
        soft = nd.gaussian_filter(whole, 0.8, mode="nearest")
        inner = soft[1:-1, 1:-1][::2, ::2]
        whole = np.pad(inner, 1, mode="reflect", reflect_type="odd")
        for r in range(1 << level):
            for c in range(1 << level):
                data = pack(whole[r * GROUND : (r + 1) * GROUND + 3, c * GROUND : (c + 1) * GROUND + 3], STEPS[level])
                (folder / f"{level}-{c}-{r}.bin").write_bytes(data)
                total += len(data)
    log(f"  ground tiles {total / 1e6:.1f} MB, {int(near.sum())} of {n * n} at double detail")
    return {"levels": LEVELS, "corners": GROUND, "fine_tiles": int(near.sum())}


def photo_tiles(P, size_m: float, out: Path, log) -> dict:
    folder = out / "photo"
    folder.mkdir(exist_ok=True)
    for f in folder.glob("*.webp"):
        f.unlink()
    total = 0

    def make(level: int, x: int, y: int) -> Image.Image:
        nonlocal total
        side = size_m / (1 << level)
        if level == LEVELS - 1:
            a = P.patch(x * side, size_m - y * side, side, side, side / PHOTO, order=3)[:3]
            im = Image.fromarray(np.clip(np.round(a.transpose(1, 2, 0)), 0, 255).astype(np.uint8))
        else:
            im = Image.new("RGB", (2 * PHOTO, 2 * PHOTO))
            for j in range(2):
                for i in range(2):
                    im.paste(make(level + 1, 2 * x + i, 2 * y + j), (i * PHOTO, j * PHOTO))
            im = im.resize((PHOTO, PHOTO), Image.LANCZOS)
        to = folder / f"{level}-{x}-{y}.webp"
        im.save(to, quality=68 if level == LEVELS - 1 else 72, method=4)
        total += to.stat().st_size
        if level == 2:
            log(f"  photo: square {x}, {y} done")
        return im

    make(0, 0, 0)
    log(f"  photo tiles {total / 1e6:.1f} MB")
    return {"levels": LEVELS, "px": PHOTO, "taken": P.date}


def sim_ground(S: Surface, grid: int, step: float, out: Path) -> dict:
    """elev.png: the average height of each fire cell, 16 bits. All the fire and the wind need."""
    k = S.n // grid
    e = np.zeros((grid, grid), np.float64)
    for r in range(grid):
        e[r] = S.ground(r * k, (r + 1) * k, 0, S.n).reshape(k, grid, k).mean((0, 2))
    base = float(np.floor(e.min()))
    Image.fromarray(np.round((e - base) / step).astype(np.uint16)).save(out / "elev.png", optimize=True)
    return {"file": "elev.png", "base_m": base, "step_m": step, "min_m": round(float(e.min()), 2), "max_m": round(float(e.max()), 2), "tree_base_m": S.base}
