"""Ground and photo as tiles that load as you zoom (used by prep_data.py).

A level 0 tile is 12 km across and each level halves the tiles, down to 375 m at level 5. Tiles count from the map's
north-west corner: X eastward, Y southward. A map that isn't whole 12 km tiles wide has coarse tiles that reach past its
edge; there the edge is repeated, and the app doesn't draw it.

  photo/L-X-Y.avif   640 px a side: 0.59 m a pixel at level 5, the photo's full detail
  ground/L-X-Y.bin   heights at 257 x 257 corners (level 5: 1.46 m apart), or 513 x 513 around buildings (0.73 m)

A ground file is gzipped: u16 corners along a side (with one extra row all round, for slopes), u16 step in 0.1 mm, i32
lowest height in steps; then what's left of each height after predicting it from its neighbours (left + up - upper left),
sign folded into the lowest bit, all low bytes and then all high bytes.

Each square of the map makes its own levels 2 to 5 and leaves its level 2 behind; `top` joins those into levels 1 and 0.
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
ROOT_M = 12000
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


def corners(soft: np.ndarray, S: Surface, x: float, y: float, side: float, px: int, pad: int) -> np.ndarray:
    """Heights at px + 1 corners a side from the corner x, y metres into the square, plus `pad` rows all round. `soft` is
    the square's ground with its margin."""
    margin = (soft.shape[0] - S.n) // 2
    at = np.arange(-pad, px + pad + 1) * (side / px) / PX + margin - 0.5
    return nd.map_coordinates(soft, np.meshgrid(at + y / PX, at + x / PX, indexing="ij"), order=1, mode="nearest")


def ground_tiles(S: Surface, buildings, q: Square, region: Region, folder: Path, work: Path) -> tuple[int, int]:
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
                if level == LEVELS - 1 and near[r, c]:
                    write(level, c, r, corners(fine, S, c * side, r * side, side, 2 * GROUND, 1), FINE_STEP)
                else:
                    a, b = pad + r * GROUND - 1, pad + c * GROUND - 1
                    write(level, c, r, whole[a : a + GROUND + 3, b : b + GROUND + 3], STEPS[level])
        if level > 2:
            whole = nd.gaussian_filter(whole, 0.8, mode="nearest")[::2, ::2]
            pad //= 2
    np.save(work / f"ground-{q.name}.npy", whole[pad : pad + GROUND + 1, pad : pad + GROUND + 1].astype(np.float32))
    return total, int(near.sum())




def picture(im: Image.Image, to: Path, level: int) -> int:
    im.save(to, quality=54 if level >= LEVELS - 2 else 58, subsampling="4:4:4", speed=7)
    return to.stat().st_size


def photo_tiles(P, q: Square, folder: Path, work: Path) -> int:
    total = 0

    def make(level: int, x: int, y: int) -> Image.Image:
        """x and y count within the square."""
        nonlocal total
        m = 1 << (level - 2)
        side = q.side / m
        if level == LEVELS - 1:
            a = P.patch(q.west + x * side, q.north - y * side, side, side, side / PHOTO, order=3)[:3]
            im = Image.fromarray(np.clip(np.round(a.transpose(1, 2, 0)), 0, 255).astype(np.uint8))
        else:
            im = Image.new("RGB", (2 * PHOTO, 2 * PHOTO))
            for j in range(2):
                for i in range(2):
                    im.paste(make(level + 1, 2 * x + i, 2 * y + j), (i * PHOTO, j * PHOTO))
            im = im.resize((PHOTO, PHOTO), Image.LANCZOS)
        total += picture(im, folder / f"{level}-{q.x * m + x}-{q.y * m + y}.avif", level)
        return im

    make(2, 0, 0).save(work / f"photo-{q.name}.png")
    return total


def top(region: Region, out: Path, work: Path) -> int:
    """Levels 1 and 0, from every square's level 2."""
    per = ROOT_M // region.side
    if per != 4:
        raise SystemExit("squares must be a quarter of the biggest tile")
    cols, rows = -(-region.cols // per) * per, -(-region.rows // per) * per
    h = np.zeros((rows * GROUND + 1, cols * GROUND + 1), np.float32)
    im = np.zeros((rows * PHOTO, cols * PHOTO, 3), np.uint8)
    for q in region.squares():
        h[q.y * GROUND : (q.y + 1) * GROUND + 1, q.x * GROUND : (q.x + 1) * GROUND + 1] = np.load(work / f"ground-{q.name}.npy")
        im[q.y * PHOTO : (q.y + 1) * PHOTO, q.x * PHOTO : (q.x + 1) * PHOTO] = np.asarray(Image.open(work / f"photo-{q.name}.png"))
    R, C = region.rows, region.cols
    h[R * GROUND + 1 :], im[R * PHOTO :] = h[R * GROUND], im[R * PHOTO - 1]
    h[:, C * GROUND + 1 :], im[:, C * PHOTO :] = h[:, C * GROUND : C * GROUND + 1], im[:, C * PHOTO - 1 : C * PHOTO]
    total = 0
    photo = Image.fromarray(im)
    for level in (1, 0):
        soft = nd.gaussian_filter(np.pad(h, 1, mode="reflect", reflect_type="odd"), 0.8, mode="nearest")[1:-1, 1:-1]
        h = soft[::2, ::2]
        photo = photo.resize((photo.width // 2, photo.height // 2), Image.LANCZOS)
        p = np.pad(h, 1, mode="reflect", reflect_type="odd")
        for r in range((h.shape[0] - 1) // GROUND):
            for c in range((h.shape[1] - 1) // GROUND):
                data = pack(p[r * GROUND : (r + 1) * GROUND + 3, c * GROUND : (c + 1) * GROUND + 3], STEPS[level])
                (out / "ground" / f"{level}-{c}-{r}.bin").write_bytes(data)
                total += len(data) + picture(photo.crop((c * PHOTO, r * PHOTO, (c + 1) * PHOTO, (r + 1) * PHOTO)), out / "photo" / f"{level}-{c}-{r}.avif", level)
    return total


def fire_square(S: Surface, cell: float, base: float, step: float, layers: list[np.ndarray]) -> tuple[bytes, float, float]:
    """What the fire needs for one square, gzipped, one layer after another with row 0 in the north: the average height of
    each cell (u16, `step` above `base`, as the difference from the cell to its left, sign folded in; low bytes then high),
    then each of `layers` (u8). Also returns the lowest and highest cell."""
    k = int(cell / PX)
    n = S.n // k
    e = S.ground(0, S.n, 0, S.n).reshape(n, k, n, k).mean((1, 3), dtype=np.float64)
    v = np.round((e - base) / step).astype(np.int32)
    if v.min() < 0 or v.max() > 65535:
        raise SystemExit("heights don't fit the fire grid's range")
    d = np.diff(v, axis=1, prepend=0)
    z = np.where(d < 0, -2 * d - 1, 2 * d).ravel()
    if z.max() > 65535:
        raise SystemExit("a step in the ground is too tall for the fire grid")
    body = (z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes() + b"".join(a.astype(np.uint8).tobytes() for a in layers)
    return gzip.compress(body, 9, mtime=0), float(e.min()), float(e.max())
