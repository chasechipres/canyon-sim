"""The aerial photo: USDA NAIP originals, 0.6 m, red, green, blue and near infrared (used by prep_data.py).

The files are public domain and come from Microsoft's Planetary Computer, which hosts USDA's originals for free. The
National Map's own picture service only gives a softened copy without infrared. Each square of the map reads its own part.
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
MARGIN_M = 12  # a little past the lidar's own margin


def _json(url: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body else None
    req = urllib.request.Request(url, data=data, headers={"User-Agent": "terrain-data-prep/0.2", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def find(folder: Path, box_ll, year: int) -> list[dict]:
    """Every original touching the box (west, south, east, north): its address and its own box in degrees."""
    folder.mkdir(parents=True, exist_ok=True)
    listing = folder / ("list-" + "-".join(f"{v:.4f}" for v in box_ll) + f"-{year}.json")
    if not listing.exists():
        found = _json(STAC, {"collections": ["naip"], "bbox": list(box_ll), "datetime": f"{year}-01-01/{year}-12-31", "limit": 100})
        if not found["features"]:
            raise SystemExit(f"no NAIP photos for {year} here")
        listing.write_text(json.dumps([{"url": f["assets"]["image"]["href"], "box": f["bbox"], "day": f["properties"]["datetime"][:10]} for f in found["features"]]))
    return json.loads(listing.read_text())


KEEP = 7  # originals kept on disk at once, about 450 MB each


def original(folder: Path, url: str, log) -> Path:
    """One original, downloaded if it isn't here. Makes room by dropping the one used longest ago."""
    to = folder / url.split("/")[-1]
    if to.exists():
        to.touch()
        return to
    old = sorted(folder.glob("m_*.tif"), key=lambda f: f.stat().st_mtime)
    for f in old[: max(0, len(old) - KEEP + 1)]:
        f.unlink()
    log(f"  fetching {to.name}")
    part = to.with_suffix(".part")
    with urllib.request.urlopen(f"{url}?{_json(TOKEN)['token']}", timeout=120) as r, part.open("wb") as f:
        shutil.copyfileobj(r, f, 1 << 20)
    part.rename(to)
    return to


class Photo:
    """Colours by place around one square, in the map's own metres."""

    def __init__(self, square, box, corner, folder: Path, year: int, to_ll, log):
        import tifffile

        # Every original sits on the same 0.6 m grid, so they join without blurring.
        box = (box[0] - MARGIN_M, box[1] - MARGIN_M, box[2] + MARGIN_M, box[3] + MARGIN_M)
        west, north = np.floor(box[0] / PX) * PX, np.ceil(box[3] / PX) * PX
        n = int((box[2] - box[0]) / PX) + 2
        self.a, have = np.zeros((n, n, 4), np.uint8), np.zeros((n, n), bool)
        self.days: dict[str, int] = {}
        for f in sorted(find(folder, to_ll.transform_bounds(*box), year), key=lambda f: f["url"]):
            if have.all():
                break
            with tifffile.TiffFile(original(folder, f["url"], log)) as t:
                page = t.pages[0]
                tie, tw, tl = page.tags[33922].value, page.tilewidth, page.tilelength
                c0, r0 = (tie[3] - west) / PX, (north - tie[4]) / PX
                if abs(c0 - round(c0)) > 0.02 or abs(r0 - round(r0)) > 0.02:
                    raise SystemExit(f"{f['url']} isn't on the shared 0.6 m grid")
                c0, r0 = int(round(c0)), int(round(r0))
                across = (page.imagewidth + tw - 1) // tw
                for ty in range(max(0, -r0 // tl), min((page.imagelength + tl - 1) // tl, (n - r0 + tl - 1) // tl)):
                    for tx in range(max(0, -c0 // tw), min(across, (n - c0 + tw - 1) // tw)):
                        k = ty * across + tx
                        y, x = r0 + ty * tl, c0 + tx * tw
                        rs, cs, re, ce = max(0, -y), max(0, -x), min(tl, n - y, page.imagelength - ty * tl), min(tw, n - x, page.imagewidth - tx * tw)
                        if re <= rs or ce <= cs:
                            continue
                        at = (slice(y + rs, y + re), slice(x + cs, x + ce))
                        if have[at].all():
                            continue
                        t.filehandle.seek(page.dataoffsets[k])
                        q = page.decode(t.filehandle.read(page.databytecounts[k]), k)[0].reshape(tl, tw, -1)[rs:re, cs:ce]
                        new = ~have[at] & (q.max(2) > 0)
                        self.a[at][new] = q[new]
                        have[at] |= new
                        self.days[f["day"]] = self.days.get(f["day"], 0) + int(new.sum())
        self.gaps = int((~have).sum())
        if self.gaps > 0.02 * have.size:
            raise SystemExit(f"square {square.name}: {self.gaps / have.size:.0%} of the photo is missing")
        self.west, self.north = west - corner[0], north - corner[1]

    def patch(self, x0: float, y1: float, w: float, h: float, step: float, order: int = 1) -> np.ndarray:
        """Bands x rows x columns, float32, at the centres of `step` metre pixels from the north-west corner x0, y1."""
        from scipy.ndimage import map_coordinates

        cols = (x0 + (np.arange(int(round(w / step))) + 0.5) * step - self.west) / PX - 0.5
        rows = (self.north - y1 + (np.arange(int(round(h / step))) + 0.5) * step) / PX - 0.5
        c0, r0 = max(0, int(cols[0]) - 3), max(0, int(rows[0]) - 3)
        a = self.a[r0 : int(rows[-1]) + 5, c0 : int(cols[-1]) + 5].astype(np.float32)
        at = np.meshgrid(rows - r0, cols - c0, indexing="ij")
        return np.stack([map_coordinates(a[..., b], at, order=order, mode="nearest") for b in range(4)])


def ndvi(p: np.ndarray) -> np.ndarray:
    """How green and alive, -1 to 1, from a patch."""
    return (p[3] - p[0]) / np.maximum(1, p[3] + p[0])


def piece(url: str, start: int, size: int) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"Range": f"bytes={start}-{start + size - 1}"}), timeout=60) as r:
        return r.read()


class Remote(io.RawIOBase):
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
            self.have[k] = piece(self.url, a, min(self.BLOCK, self.size - a))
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


def overview(folder: Path, box, box_ll, year: int, wide: int, tall: int, log) -> np.ndarray:
    """A coarse colour picture of a big area, from the small versions stored inside each NAIP original."""
    import tifffile
    from scipy.ndimage import map_coordinates

    keep = folder / f"around-{year}-{wide}-{tall}-{int(box[0])}-{int(box[1])}-{int(box[2])}.npy"
    if keep.exists():
        return np.load(keep)
    found = _json(STAC, {"collections": ["naip"], "bbox": list(box_ll), "datetime": f"{year}-01-01/{year}-12-31", "limit": 250})
    urls = [f["assets"]["image"]["href"] for f in found["features"]]
    log(f"  coarse versions of {len(urls)} photos")
    token = _json(TOKEN)["token"]
    step = (box[2] - box[0]) / wide
    out, have = np.zeros((tall, wide, 3), np.float32), np.zeros((tall, wide), bool)

    def small(url: str):
        with tifffile.TiffFile(io.BufferedReader(Remote(f"{url}?{token}"), 1 << 16)) as t:
            first = t.pages[0]
            tie, scale = first.tags[33922].value, first.tags[33550].value[0]
            # The smallest stored version that is about as fine as what's wanted, or finer: 2.4 m does for 2.2.
            page = max((p for p in t.pages if first.shape[1] / p.shape[1] * scale <= step * 1.1), key=lambda p: first.shape[1] / p.shape[1])
            a = page.asarray()[..., :3].astype(np.float32)
            return a, tie, first.shape[1] / a.shape[1] * scale

    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(8) as pool:
        parts = list(pool.map(small, urls))
    for a, tie, k in parts:
        cols = (box[0] + (np.arange(wide) + 0.5) * step - tie[3]) / k - 0.5
        rows = (tie[4] - box[3] + (np.arange(tall) + 0.5) * step) / k - 0.5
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
