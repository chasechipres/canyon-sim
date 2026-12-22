"""The lidar as two big grids on disk, 0.5 m a cell, row 0 at the north edge (used by prep_data.py).

  ground.npy   height of bare ground, uint16: metres = base + value * 0.02
  above.npy    height of whatever stands on it (first return minus ground), uint16 centimetres

A 12 km square is 576 million cells, so both live in .cache/work/ and are read a piece at a time.
"""
from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import numpy as np

BUCKET = "https://storage.googleapis.com/state-of-utah-sgid-downloads/lidar/northern-central-utah-2020/QL1"
PX = 0.5
STEP = 0.02
MARGIN = 100  # cells kept past the map's edge, so slopes and roofs there come out right


def tile_names(bbox) -> list[str]:
    """US National Grid 1 km tiles (zone 12T, square VL) covering a UTM box."""
    out = []
    for e in range(int(bbox[0] // 1000), int((bbox[2] - 1) // 1000) + 1):
        for n in range(int(bbox[1] // 1000), int((bbox[3] - 1) // 1000) + 1):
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
    """ground and above, with MARGIN extra cells on every side."""

    def __init__(self, folder: Path):
        info = json.loads((folder / "surface.json").read_text())
        self.base, self.size_m, self.empty = info["base"], info["size_m"], info["empty"]
        self.folder = folder
        self.low, self.high = info["low"], info["high"]
        self.n = int(self.size_m / PX)
        self._ground = np.load(folder / "ground.npy", mmap_mode="r")
        self._above = np.load(folder / "above.npy", mmap_mode="r")

    def ground(self, r0: int, r1: int, c0: int, c1: int) -> np.ndarray:
        """Metres above sea level. Rows and columns count from the map's own corner and may run MARGIN past it."""
        return self._ground[r0 + MARGIN : r1 + MARGIN, c0 + MARGIN : c1 + MARGIN].astype(np.float32) * STEP + self.base

    def above(self, r0: int, r1: int, c0: int, c1: int) -> np.ndarray:
        """Metres above the ground."""
        return self._above[r0 + MARGIN : r1 + MARGIN, c0 + MARGIN : c1 + MARGIN].astype(np.float32) / 100


def build(folder: Path, bbox, fetch, log) -> Surface:
    want = {"bbox": list(bbox), "margin": MARGIN}
    mark = folder / "surface.json"
    if mark.exists() and all(json.loads(mark.read_text()).get(k) == v for k, v in want.items()):
        return Surface(folder)
    folder.mkdir(parents=True, exist_ok=True)
    size = int(round((bbox[2] - bbox[0]) / PX)) + 2 * MARGIN
    west, north = bbox[0] - MARGIN * PX, bbox[3] + MARGIN * PX
    box = (west, bbox[1] - MARGIN * PX, bbox[2] + MARGIN * PX, north)
    ground = np.lib.format.open_memmap(folder / "ground.npy", "w+", np.uint16, (size, size))
    above = np.lib.format.open_memmap(folder / "above.npy", "w+", np.uint16, (size, size))
    names, base, low, high = tile_names(box), None, 1e9, -1e9
    for k, name in enumerate(names):
        dem, w, n = read_tile(fetch(f"{BUCKET}/DEMs/{name}.zip"))
        dsm, w2, n2 = read_tile(fetch(f"{BUCKET}/DSMs/{name}.zip"))
        if (w, n) != (w2, n2) or dem.shape != dsm.shape:
            raise SystemExit(f"{name}: ground and surface tiles don't line up")
        if base is None:
            base = float(np.floor(dem[dem > 0].min() / 100) * 100 - 400)  # room for lower and higher neighbours
        c0, r0 = int(round((w - west) / PX)), int(round((north - n) / PX))
        rs, cs = max(0, -r0), max(0, -c0)
        re, ce = min(dem.shape[0], size - r0), min(dem.shape[1], size - c0)
        if re <= rs or ce <= cs:
            continue
        d, s = dem[rs:re, cs:ce], dsm[rs:re, cs:ce]
        ok = d > 0
        g = np.round((d - base) / STEP)
        if ok.any() and (g[ok].min() < 1 or g[ok].max() > 65535):
            raise SystemExit(f"{name}: heights don't fit above {base} m")
        at = (slice(r0 + rs, r0 + re), slice(c0 + cs, c0 + ce))
        old = ground[at]
        ground[at] = np.where(ok, g, old).astype(np.uint16)  # 0 stays "no data"
        above[at] = np.where(ok & (s > 0), np.round(np.clip(s - d, 0, 100) * 100), above[at]).astype(np.uint16)
        if ok.any():
            low, high = min(low, float(d[ok].min())), max(high, float(d[ok].max()))
        if k % 20 == 19:
            log(f"  {k + 1} of {len(names)} lidar tiles")
    empty = 0
    for r in range(0, size, 1000):
        empty += int((ground[r : r + 1000] == 0).sum())
    ground.flush(), above.flush()
    mark.write_text(json.dumps({**want, "base": base, "size_m": bbox[2] - bbox[0], "empty": empty, "low": low, "high": high}))
    log(f"  ground {low:.1f} to {high:.1f} m, {empty} cells with no data")
    return Surface(folder)
