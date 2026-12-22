"""The lidar around one square of the map, 0.5 m a cell, row 0 at the north edge (used by prep_data.py).

ground is the height of bare ground, and above is the height of whatever stands on it (first return minus ground), both
in metres. MARGIN extra cells on every side let slopes, roofs and trees at the edges come out the same from both sides.
"""
from __future__ import annotations

import io
import math
import zipfile

import numpy as np

BUCKET = "https://storage.googleapis.com/state-of-utah-sgid-downloads/lidar/northern-central-utah-2020/QL1"
PX = 0.5
MARGIN = 400


def tile_names(box) -> list[str]:
    """US National Grid 1 km tiles (zone 12T, square VL) covering a UTM box."""
    out = []
    for e in range(int(box[0] // 1000), int((box[2] - 1) // 1000) + 1):
        for n in range(int(box[1] // 1000), int((box[3] - 1) // 1000) + 1):
            if not (400 <= e < 500 and 4500 <= n < 4600):
                raise SystemExit("lidar tile naming is only set up for grid square 12TVL")
            out.append(f"12TVL{e - 400:02d}{n - 4500:02d}")
    return out


def read_tile(body: bytes) -> tuple[np.ndarray, float, float]:
    """Heights plus the tile's west and north edge."""
    import tifffile

    z = zipfile.ZipFile(io.BytesIO(body))
    name = next(x for x in z.namelist() if x.lower().endswith(".tif"))
    page = tifffile.TiffFile(io.BytesIO(z.read(name))).pages[0]
    tie, scale = page.tags[33922].value, page.tags[33550].value
    if abs(scale[0] - PX) > 1e-6:
        raise SystemExit(f"{name}: expected {PX} m pixels, got {scale[0]}")
    return page.asarray().astype(np.float32), tie[3], tie[4]


class Surface:
    def __init__(self, square, box, fetch):
        self.west, self.north, self.side = square.west, square.north, square.side
        self.n = int(self.side / PX)
        size = self.n + 2 * MARGIN
        west, north = box[0], box[3]
        g, a = np.zeros((size, size), np.float32), np.zeros((size, size), np.float32)
        for name in tile_names(box):
            dem, w, n = read_tile(fetch(f"{BUCKET}/DEMs/{name}.zip"))
            dsm, w2, n2 = read_tile(fetch(f"{BUCKET}/DSMs/{name}.zip"))
            if (w, n) != (w2, n2) or dem.shape != dsm.shape:
                raise SystemExit(f"{name}: ground and surface tiles don't line up")
            c0, r0 = int(round((w - west) / PX)), int(round((north - n) / PX))
            rs, cs = max(0, -r0), max(0, -c0)
            re, ce = min(dem.shape[0], size - r0), min(dem.shape[1], size - c0)
            if re <= rs or ce <= cs:
                continue
            d, s = dem[rs:re, cs:ce], dsm[rs:re, cs:ce]
            ok = d > 0
            at = (slice(r0 + rs, r0 + re), slice(c0 + cs, c0 + ce))
            g[at] = np.where(ok, d, g[at])
            a[at] = np.where(ok & (s > 0), np.clip(s - d, 0, 100), a[at])
        gone = g == 0
        self.empty = int(gone.sum())
        if self.empty > 0.2 * g.size:
            raise SystemExit(f"square {square.name}: {self.empty / g.size:.0%} of the lidar is missing")
        if self.empty:  # small gaps in the ground take the nearest height
            from scipy.ndimage import distance_transform_edt

            g = g[tuple(distance_transform_edt(gone, return_distances=False, return_indices=True))]
        self._ground, self._above = g, a

    def row(self, y: float) -> int:
        return math.floor((self.north - y) / PX)

    def col(self, x: float) -> int:
        return math.floor((x - self.west) / PX)

    def ground(self, r0: int, r1: int, c0: int, c1: int) -> np.ndarray:
        """Metres above sea level. Rows and columns count from the square's north-west corner and may run MARGIN past it."""
        return self._ground[r0 + MARGIN : r1 + MARGIN, c0 + MARGIN : c1 + MARGIN]

    def above(self, r0: int, r1: int, c0: int, c1: int) -> np.ndarray:
        """Metres above the ground."""
        return self._above[r0 + MARGIN : r1 + MARGIN, c0 + MARGIN : c1 + MARGIN].copy()
