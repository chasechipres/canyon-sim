"""The aerial photo: USDA NAIP originals, 0.6 m, red, green, blue and near infrared (used by prep_data.py).

The files are public domain and come from Microsoft's Planetary Computer, which hosts USDA's originals for free. The
National Map's own picture service only gives a softened copy without infrared. They are joined into one grid on disk,
.cache/work/photo.npy, and read a piece at a time.
"""
from __future__ import annotations

import io
import json
import shutil
import urllib.request
from pathlib import Path

import numpy as np

STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
TOKEN = "https://planetarycomputer.microsoft.com/api/sas/v1/token/naip"
PX = 0.6
MARGIN_M = 60


def _json(url: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body else None
    req = urllib.request.Request(url, data=data, headers={"User-Agent": "terrain-data-prep/0.2", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def download(folder: Path, box_ll, year: int, log) -> list[Path]:
    """Every original touching the box (west, south, east, north), about 450 MB each."""
    folder.mkdir(parents=True, exist_ok=True)
    listing = folder / f"list-{year}.json"
    if not listing.exists():
        found = _json(STAC, {"collections": ["naip"], "bbox": list(box_ll), "datetime": f"{year}-01-01/{year}-12-31", "limit": 100})
        listing.write_text(json.dumps([f["assets"]["image"]["href"] for f in found["features"]]))
    out = []
    for url in json.loads(listing.read_text()):
        to = folder / url.split("/")[-1]
        out.append(to)
        if to.exists():
            continue
        log(f"  fetching {to.name}")
        part = to.with_suffix(".part")
        with urllib.request.urlopen(f"{url}?{_json(TOKEN)['token']}", timeout=120) as r, part.open("wb") as f:
            shutil.copyfileobj(r, f, 1 << 20)
        part.rename(to)
    if not out:
        raise SystemExit(f"no NAIP photos for {year} here")
    return out


class Photo:
    """Colours by place, in local metres from the map's south-west corner. `shift` moves the photo onto the lidar."""

    def __init__(self, folder: Path):
        info = json.loads((folder / "photo.json").read_text())
        self.west, self.north, self.date = info["west"], info["north"], info["date"]
        self.a = np.load(folder / "photo.npy", mmap_mode="r")
        self.shift = (0.0, 0.0)

    def patch(self, x0: float, y1: float, w: float, h: float, step: float, order: int = 1) -> np.ndarray:
        """Bands x rows x columns, float32, at the centres of `step` metre pixels from the north-west corner x0, y1."""
        from scipy.ndimage import map_coordinates

        dx, dy = self.shift
        cols = (x0 - dx + (np.arange(int(round(w / step))) + 0.5) * step - self.west) / PX - 0.5
        rows = (self.north - (y1 - dy) + (np.arange(int(round(h / step))) + 0.5) * step) / PX - 0.5
        c0, r0 = max(0, int(cols[0]) - 3), max(0, int(rows[0]) - 3)
        a = self.a[r0 : int(rows[-1]) + 5, c0 : int(cols[-1]) + 5].astype(np.float32)
        at = np.meshgrid(rows - r0, cols - c0, indexing="ij")
        return np.stack([map_coordinates(a[..., b], at, order=order, mode="nearest") for b in range(4)])


def ndvi(p: np.ndarray) -> np.ndarray:
    """How green and alive, -1 to 1, from a patch."""
    return (p[3] - p[0]) / np.maximum(1, p[3] + p[0])


def build(folder: Path, files: list[Path], bbox, log) -> Photo:
    import tifffile

    mark = folder / "photo.json"
    want = {"bbox": list(bbox), "files": sorted(f.name for f in files)}
    if mark.exists() and all(json.loads(mark.read_text()).get(k) == v for k, v in want.items()):
        return Photo(folder)
    folder.mkdir(parents=True, exist_ok=True)
    # Every original sits on the same 0.6 m grid, so they join without blurring.
    west, north = (np.floor((bbox[0] - MARGIN_M) / PX) * PX, np.ceil((bbox[3] + MARGIN_M) / PX) * PX)
    n = int((bbox[2] - bbox[0] + 2 * MARGIN_M) / PX) + 2
    out = np.lib.format.open_memmap(folder / "photo.npy", "w+", np.uint8, (n, n, 4))
    have = np.zeros((n, n), bool)
    for f in sorted(files):
        with tifffile.TiffFile(f) as t:
            page = t.pages[0]
            tie = page.tags[33922].value
            c0, r0 = (tie[3] - west) / PX, (north - tie[4]) / PX
            if abs(c0 - round(c0)) > 0.02 or abs(r0 - round(r0)) > 0.02:
                raise SystemExit(f"{f.name} isn't on the shared 0.6 m grid")
            c0, r0 = int(round(c0)), int(round(r0))
            a = page.asarray()
        rs, cs, re, ce = max(0, -r0), max(0, -c0), min(a.shape[0], n - r0), min(a.shape[1], n - c0)
        if re <= rs or ce <= cs:
            continue
        for r in range(rs, re, 1000):
            q = a[r : min(re, r + 1000), cs:ce]
            at = (slice(r0 + r, r0 + r + q.shape[0]), slice(c0 + cs, c0 + ce))
            new = ~have[at] & (q.max(2) > 0)
            out[at][new] = q[new]
            have[at] |= new
        log(f"  {f.name}: {have.mean():.0%} covered")
    out.flush()
    gaps = int((~have).sum())
    if gaps:
        log(f"  {gaps} photo cells have no picture")
    date = files[0].stem.split("_")[-1]
    mark.write_text(json.dumps({**want, "west": west - bbox[0], "north": north - bbox[1], "gaps": gaps, "date": f"{date[:4]}-{date[4:6]}-{date[6:8]}"}))
    return Photo(folder)


class _Remote(io.RawIOBase):
    """Reads parts of a file on the web, so a picture's small versions can be had without its 450 MB of detail."""

    BLOCK = 1 << 18

    def __init__(self, url: str):
        self.url, self.at, self.have = url, 0, {}
        req = urllib.request.Request(url, method="HEAD")
        with urllib.request.urlopen(req, timeout=60) as r:
            self.size = int(r.headers["Content-Length"])

    def readable(self):
        return True

    def seekable(self):
        return True

    def seek(self, to, how=0):
        self.at = to if how == 0 else self.at + to if how == 1 else self.size + to
        return self.at

    def tell(self):
        return self.at

    def _block(self, k: int) -> bytes:
        if k not in self.have:
            a = k * self.BLOCK
            req = urllib.request.Request(self.url, headers={"Range": f"bytes={a}-{min(self.size, a + self.BLOCK) - 1}"})
            with urllib.request.urlopen(req, timeout=60) as r:
                self.have[k] = r.read()
        return self.have[k]

    def readinto(self, b):
        n = min(len(b), self.size - self.at)
        if n <= 0:
            return 0
        k, skip = divmod(self.at, self.BLOCK)
        part = self._block(k)[skip : skip + n]
        b[: len(part)] = part
        self.at += len(part)
        return len(part)


def overview(folder: Path, box, box_ll, year: int, px: int, log) -> np.ndarray:
    """A coarse colour picture of a big square, from the small versions stored inside each NAIP original."""
    import tifffile
    from scipy.ndimage import map_coordinates

    keep = folder / f"around-{year}-{px}-{int(box[0])}-{int(box[1])}-{int(box[2])}.npy"
    if keep.exists():
        return np.load(keep)
    found = _json(STAC, {"collections": ["naip"], "bbox": list(box_ll), "datetime": f"{year}-01-01/{year}-12-31", "limit": 250})
    urls = [f["assets"]["image"]["href"] for f in found["features"]]
    log(f"  coarse versions of {len(urls)} photos")
    token = _json(TOKEN)["token"]
    step = (box[2] - box[0]) / px
    out, have = np.zeros((px, px, 3), np.float32), np.zeros((px, px), bool)

    def small(url: str):
        with tifffile.TiffFile(io.BufferedReader(_Remote(f"{url}?{token}"), 1 << 16)) as t:
            first = t.pages[0]
            tie, scale = first.tags[33922].value, first.tags[33550].value[0]
            # The smallest stored version that is still finer than what's wanted.
            page = max((p for p in t.pages if first.shape[1] / p.shape[1] * scale <= step * 1.05), key=lambda p: first.shape[1] / p.shape[1])
            a = page.asarray()[..., :3].astype(np.float32)
            return a, tie, first.shape[1] / a.shape[1] * scale

    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(8) as pool:
        parts = list(pool.map(small, urls))
    for a, tie, k in parts:
        cols = (box[0] + (np.arange(px) + 0.5) * step - tie[3]) / k - 0.5
        rows = (tie[4] - box[3] + (np.arange(px) + 0.5) * step) / k - 0.5
        c, r = np.nonzero((cols >= 0) & (cols <= a.shape[1] - 1))[0], np.nonzero((rows >= 0) & (rows <= a.shape[0] - 1))[0]
        if not len(c) or not len(r):
            continue
        at = (slice(r[0], r[-1] + 1), slice(c[0], c[-1] + 1))
        grid = np.meshgrid(rows[r], cols[c], indexing="ij")
        q = np.stack([map_coordinates(a[..., b], grid, order=1) for b in range(3)], -1)
        new = ~have[at] & (q.max(-1) > 4)
        out[at][new] = q[new]
        have[at] |= new
    log(f"  {have.mean():.1%} of the surroundings covered")
    if not have.all():
        from scipy.ndimage import distance_transform_edt

        out = out[tuple(distance_transform_edt(~have, return_distances=False, return_indices=True))]
    rgb = np.clip(np.round(out), 0, 255).astype(np.uint8)
    np.save(keep, rgb)
    return rgb
