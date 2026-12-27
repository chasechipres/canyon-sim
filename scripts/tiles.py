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


def photo_tiles(P, q: Square, folder: Path, work: Path, S: Surface, roofs: np.ndarray, roads: np.ndarray) -> int:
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
        total += picture(both[level >= LEVELS - 2], folder / f"{level}-{q.x * m + x}-{q.y * m + y}.avif", level)
        return both[0], both[1]

    make(2, 0, 0)[0].save(work / f"photo-{q.name}.png")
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
