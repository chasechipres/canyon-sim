"""Ground and photo as tiles that load as you zoom (used by prep_data.py).

A level 2 tile is a square of the map, and each level halves the tiles, down to 350 m at level 5, which only the detailed part has. Tiles
count from the map's north-west corner: X eastward, Y southward. The two levels above, 11.2 and 5.6 km across, are made with the mountains
around (prep_far in prep_data.py).

  photo/L-X-Y.avif   640 px a side: 0.55 m a pixel at level 5, the photo's full detail
  ground/L-X-Y.bin   heights at 257 x 257 corners (level 5: 1.37 m apart), or 513 x 513 around buildings (0.68 m)

A ground file is gzipped: u16 corners along a side (with one extra row all round, for slopes), u16 step in 0.1 mm, i32
lowest height in steps; then what's left of each height after predicting it from its neighbours (left + up - upper left),
sign folded into the lowest bit, all low bytes and then all high bytes.

Each square of the map makes its own levels 2 to 5.
"""
from __future__ import annotations

import gzip
import struct
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from region import Region, Square
from surface import MARGIN as S_MARGIN
from surface import PX, Surface

LEVELS = 6
ROOT_M = 11200  # four squares of the map
GROUND = 256
PHOTO = 640
STEPS = [0.5, 0.25, 0.12, 0.06, 0.05, 0.04]  # height step per level, m
FINE_STEP = 0.02
PAD = 64  # level 5 corners kept past a square's edge while coarser levels are made from finer ones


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


def unpack(file: Path) -> np.ndarray:
    """A ground tile's heights, the way src/map/tiles.ts does it."""
    b = gzip.decompress(file.read_bytes())
    w, step, low = struct.unpack("<HHi", b[:8])
    z = np.frombuffer(b, np.uint8, w * w, 8).astype(np.int64) | (np.frombuffer(b, np.uint8, w * w, 8 + w * w).astype(np.int64) << 8)
    e = np.where(z & 1, -((z + 1) >> 1), z >> 1).reshape(w, w)
    return (e.cumsum(0).cumsum(1) + low) * step / 1e4


def corners(soft: np.ndarray, S: Surface, x: float, y: float, side: float, px: int, pad: int) -> np.ndarray:
    """Heights at px + 1 corners a side from the corner x, y metres into the square, plus `pad` rows all round. `soft` is
    the square's ground with its margin."""
    margin = (soft.shape[0] - S.n) // 2
    at = np.arange(-pad, px + pad + 1) * (side / px) / PX + margin - 0.5
    return nd.map_coordinates(soft, np.meshgrid(at + y / PX, at + x / PX, indexing="ij"), order=1, mode="nearest")


def _drawn(level: int, q: Square, region: Region, x: float, y: float, side: float) -> bool:
    """Whether a tile is kept: x and y metres into its square. The finest level is only for the detailed part."""
    west, south, east, north = region.fine
    w, n = q.west + x, q.north - y
    return level < LEVELS - 1 or (w >= west and n <= north and w + side <= east and n - side >= south)


def ground_tiles(S: Surface, buildings, q: Square, region: Region, folder: Path) -> tuple[int, int]:
    """Levels 2 to 5 of one square. Returns bytes written and how many of its finest tiles have double detail."""
    n = int(q.side / (ROOT_M >> (LEVELS - 1)))
    side = q.side / n
    near = np.zeros((n, n), bool)
    for b in buildings:
        xs, ys = [p[0] - q.west for p in b["ring"]], [q.north - p[1] for p in b["ring"]]
        near[max(0, int((min(ys) - 50) // side)) : max(0, int((max(ys) + 50) // side) + 1), max(0, int((min(xs) - 50) // side)) : max(0, int((max(xs) + 50) // side) + 1)] = True
    raw = S.ground(-S_MARGIN, S.n + S_MARGIN, -S_MARGIN, S.n + S_MARGIN)
    k = side / GROUND / PX
    whole = corners(nd.gaussian_filter(raw, 0.42 * k), S, 0, 0, q.side, n * GROUND, PAD)
    fine = nd.gaussian_filter(raw, 0.6)
    total = 0

    def write(level: int, c: int, r: int, h: np.ndarray, step: float):
        nonlocal total
        data = pack(h, step)
        m = n >> (LEVELS - 1 - level)
        (folder / f"{level}-{q.x * m + c}-{q.y * m + r}.bin").write_bytes(data)
        total += len(data)

    pad = PAD
    for level in range(LEVELS - 1, 1, -1):
        m = n >> (LEVELS - 1 - level)
        for r in range(m):
            for c in range(m):
                if not _drawn(level, q, region, c * side, r * side, side):
                    continue
                if level == LEVELS - 1 and near[r, c]:
                    write(level, c, r, corners(fine, S, c * side, r * side, side, 2 * GROUND, 1), FINE_STEP)
                else:
                    a, b = pad + r * GROUND - 1, pad + c * GROUND - 1
                    write(level, c, r, whole[a : a + GROUND + 3, b : b + GROUND + 3], STEPS[level])
        if level > 2:
            whole = nd.gaussian_filter(whole, 0.8, mode="nearest")[::2, ::2]
            pad //= 2
    return total, int(near.sum())




def picture(im: Image.Image, to: Path, level: int) -> int:
    im.save(to, quality=54 if level >= LEVELS - 2 else 58, subsampling="4:4:4", speed=7)
    return to.stat().st_size


def bare_ground(photo: np.ndarray, S: Surface, roofs: np.ndarray, roads: np.ndarray, x: float, y: float, step: float) -> np.ndarray:
    """The photo without what the app draws standing up: trees, their shadows, and roofs, which lean a few metres off
    their place in it. They're painted over with the colour of open ground nearby. photo is red, green, blue and infrared
    x rows x columns from the corner x, y; roofs and roads mark buildings and roads on the square's lidar
    grid, margin included. Hidden road is filled in from road, and the rest from the rest."""
    a, infrared = photo[:3], photo[3]
    n = a.shape[1]
    r = np.clip(((S.north - y + (np.arange(n) + 0.5) * step) / PX).astype(int), -S_MARGIN, S.n + S_MARGIN - 1)
    c = np.clip(((x - S.west + (np.arange(n) + 0.5) * step) / PX).astype(int), -S_MARGIN, S.n + S_MARGIN - 1)
    up = S.above(r[0], r[-1] + 1, c[0], c[-1] + 1)[np.ix_(r - r[0], c - c[0])]
    home = roofs[np.ix_(r + S_MARGIN, c + S_MARGIN)]
    paved = roads[np.ix_(r + S_MARGIN, c + S_MARGIN)]
    tall = up > 1.6
    # Things lean and crowns have grown since the lidar, so reach a little past them.
    cover = nd.binary_dilation(tall & ~home, iterations=3) | nd.binary_dilation(home, iterations=5)
    light = a.sum(0)
    open_ = (~cover).astype(np.float32)

    def around(px: int, w: np.ndarray):
        m = nd.uniform_filter(w, px, mode="nearest")
        return np.stack([nd.uniform_filter(b * w, px, mode="nearest") for b in a]) / np.maximum(m, 1e-6), m

    usual = np.stack([np.median(b[~cover]) if (~cover).any() else np.median(b) for b in a])[:, None, None]
    near, m = around(61, open_)
    near = np.where(m > 0.02, near, usual)
    # Lawns are dark to the eye too, but bright in infrared, which shadows aren't, and smooth, which tree crowns aren't.
    glow = nd.uniform_filter(infrared * open_, 61, mode="nearest") / np.maximum(m, 0.02)
    mean = nd.uniform_filter(light, 5)
    rough = np.sqrt(np.maximum(0, nd.uniform_filter(light**2, 5) - mean**2)) / np.maximum(mean, 1)
    lawn = nd.binary_dilation(nd.binary_opening((infrared > 0.85 * glow) & (rough < 0.09), iterations=3), iterations=4) & (infrared > 0.85 * glow)
    shade = (light < 0.76 * near.sum(0)) & ~lawn & nd.binary_dilation(tall, iterations=16)
    w = open_ * ~nd.binary_dilation(shade, iterations=1)

    def fill(w: np.ndarray, sizes: tuple, enough: float, last: np.ndarray) -> np.ndarray:
        out = np.zeros_like(a)
        left = np.ones(a.shape[1:], np.float32)
        for px in sizes:  # the nearest open ground that's enough to go by
            got, m = around(px, w)
            take = left * np.clip(m / enough, 0, 1)
            out += got * take
            left -= take
        return out + last * left

    # Mapped roads can be a few metres off, so what's beside one doesn't count as either.
    out = fill(w * ~nd.binary_dilation(paved, iterations=4), (9, 25, 71, 141), 0.12, usual)
    if paved.any():
        out = np.where(paved, fill(w * nd.binary_erosion(paved, iterations=1), (15, 41, 91), 0.03, out), out)
    # Where the trees are thick the floor is leaf litter in shade.
    thick = nd.uniform_filter((tall & ~home).astype(np.float32), 21)
    speckle = nd.gaussian_filter(np.random.default_rng(int(abs(x) + 7 * abs(y))).normal(size=light.shape), 0.8) * 0.13
    out *= (1 - 0.32 * np.clip(thick * 1.5 - 0.6, 0, 1)) * (1 + speckle)
    soft = np.clip(nd.uniform_filter(1 - w, 5) * 2 - 0.1, 0, 1)
    return a * (1 - soft) + out * soft


def photo_tiles(P, q: Square, region: Region, folder: Path, S: Surface, roofs: np.ndarray, roads: np.ndarray) -> int:
    """Levels 2 to 5 of one square. The two finest show bare ground, since trees and homes stand on them in 3D; from
    further off the photo's own trees do the work."""
    total = 0
    pad = 72

    def make(level: int, x: int, y: int) -> tuple[Image.Image, Image.Image]:
        """The photo and the bare ground. x and y count within the square."""
        nonlocal total
        m = 1 << (level - 2)
        side = q.side / m
        if level == LEVELS - 1:
            step = side / PHOTO
            wx, wy, wide = q.west + x * side - pad * step, q.north - y * side + pad * step, side + 2 * pad * step
            a = P.patch(wx, wy, wide, wide, step, order=3)
            both = [Image.fromarray(np.clip(np.round(v[:, pad:-pad, pad:-pad].transpose(1, 2, 0)), 0, 255).astype(np.uint8)) for v in (a[:3], bare_ground(a, S, roofs, roads, wx, wy, step))]
        else:
            both = [Image.new("RGB", (2 * PHOTO, 2 * PHOTO)) for _ in range(2)]
            for j in range(2):
                for i in range(2):
                    for whole, part in zip(both, make(level + 1, 2 * x + i, 2 * y + j)):
                        whole.paste(part, (i * PHOTO, j * PHOTO))
            both = [im.resize((PHOTO, PHOTO), Image.LANCZOS) for im in both]
        if _drawn(level, q, region, x * side, y * side, side):
            total += picture(both[level >= LEVELS - 2], folder / f"{level}-{q.x * m + x}-{q.y * m + y}.avif", level)
        return both[0], both[1]

    make(2, 0, 0)
    return total


def plant_square(S: Surface, cell: float, base: float, step: float, layers: list[np.ndarray]) -> tuple[bytes, float, float]:
    """What grows on one square, gzipped, one layer after another with row 0 in the north: the average height of
    each cell (u16, `step` above `base`, as the difference from the cell to its left, sign folded in; low bytes then high),
    then each of `layers` (u8). Also returns the lowest and highest cell."""
    k = int(cell / PX)
    n = S.n // k
    e = S.ground(0, S.n, 0, S.n).reshape(n, k, n, k).mean((1, 3), dtype=np.float64)
    v = np.round((e - base) / step).astype(np.int32)
    if v.min() < 0 or v.max() > 65535:
        raise SystemExit("heights don't fit the grid's range")
    d = np.diff(v, axis=1, prepend=0)
    z = np.where(d < 0, -2 * d - 1, 2 * d).ravel()
    if z.max() > 65535:
        raise SystemExit("a step in the ground is too tall for the grid")
    body = (z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes() + b"".join(a.astype(np.uint8).tobytes() for a in layers)
    return gzip.compress(body, 9, mtime=0), float(e.min()), float(e.max())
