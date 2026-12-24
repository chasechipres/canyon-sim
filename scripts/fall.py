"""How green the ground still is in late October, 10 m a cell, from ESA's Sentinel-2 satellites (used by prep_data.py).

By then the aspen, maple and oak are bare, so whatever tall is still green is an evergreen. The scenes are free to use
with credit ("contains modified Copernicus Sentinel data"), and are read from Element 84's copy on AWS, which needs no key.
"""
from __future__ import annotations

import io
import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np

SEARCH = "https://earth-search.aws.element84.com/v1/search"
UA = {"User-Agent": "terrain-data-prep/0.2"}


def _get(url: str, a: int, b: int) -> bytes:
    for tries in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={**UA, "Range": f"bytes={a}-{b}"}), timeout=60) as r:
                return r.read()
        except OSError:
            if tries == 3:
                raise
    raise AssertionError


def _scene(day: str, box_ll, grid: str) -> dict:
    body = {"collections": ["sentinel-2-l2a"], "bbox": list(box_ll), "datetime": f"{day}T00:00:00Z/{day}T23:59:59Z", "limit": 20}
    with urllib.request.urlopen(urllib.request.Request(SEARCH, data=json.dumps(body).encode(), headers={**UA, "Content-Type": "application/json"}), timeout=60) as r:
        found = [f for f in json.load(r)["features"] if grid in f["id"]]
    if not found:
        raise SystemExit(f"no Sentinel-2 scene of {grid} on {day}")
    return found[0]["assets"]


def _band(url: str, box, shape, pool) -> np.ndarray:
    """One 10 m band over the box, reading only the blocks it needs."""
    import tifffile

    page = tifffile.TiffFile(io.BytesIO(_get(url, 0, 262143))).pages[0]
    tie, k, tw = page.tags[33922].value, page.tags[33550].value[0], page.tilewidth
    c0, r0 = round((box[0] - tie[3]) / k), round((tie[4] - box[3]) / k)
    across = (page.imagewidth + tw - 1) // tw
    out = np.zeros(shape, np.uint16)

    def one(at):
        ty, tx = at
        i = ty * across + tx
        d = page.decode(_get(url, page.dataoffsets[i], page.dataoffsets[i] + page.databytecounts[i] - 1), i)[0].squeeze()
        y, x = ty * tw - r0, tx * tw - c0
        ys, xs = max(0, -y), max(0, -x)
        z = d[ys : min(tw, shape[0] - y), xs : min(tw, shape[1] - x)]
        out[y + ys : y + ys + z.shape[0], x + xs : x + xs + z.shape[1]] = z

    list(pool.map(one, [(y, x) for y in range(r0 // tw, (r0 + shape[0] - 1) // tw + 1) for x in range(c0 // tw, (c0 + shape[1] - 1) // tw + 1)]))
    return out


def late_green(box_utm, box_ll, days: list[str], grid: str) -> np.ndarray:
    """NDVI, the middle value of several clear days, one value per 10 m from the north-west corner of the box."""
    shape = (round((box_utm[3] - box_utm[1]) / 10), round((box_utm[2] - box_utm[0]) / 10))
    with ThreadPoolExecutor(8) as pool:
        seen = []
        for day in days:
            s = _scene(day, box_ll, grid)
            red, nir = (_band(s[b]["href"], box_utm, shape, pool).astype(np.float32) for b in ("red", "nir"))
            seen.append((nir - red) / np.maximum(1, nir + red))
    return np.median(seen, 0).astype(np.float32)
