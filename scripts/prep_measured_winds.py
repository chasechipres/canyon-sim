#!/usr/bin/env python3
"""Winds corrected by weather stations for a replay: writes replays/<id>/winds-measured.json, in the shape of winds.json.

From NOAA's URMA, hourly and 2.5 km, on AWS open data: free, no key. Run scripts/prep_replay.py first.

Usage: pip install numpy eccodes rasterio
       python3 scripts/prep_measured_winds.py <id>
"""
import datetime as dt
import json
import math
import struct
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import eccodes as ec
import numpy as np
from rasterio.warp import transform

BUCKET = "https://noaa-urma-pds.s3.amazonaws.com"
CRS = "+proj=lcc +lat_1=25 +lat_2=25 +lat_0=25 +lon_0=-95 +R=6371200 +units=m"
WANT = {(2, 2): "u", (2, 3): "v", (2, 22): "gust"}  # GRIB2 category and number


def part(key: str, start: int, length: int) -> bytes:
    for k in range(5):
        try:
            ask = urllib.request.Request(f"{BUCKET}/{key}", headers={"Range": f"bytes={start}-{start + length - 1}"})
            return urllib.request.urlopen(ask, timeout=60).read()
        except OSError:
            if k == 4:
                raise
            time.sleep(1 + k)
    raise AssertionError


def messages(key: str) -> dict[str, tuple[int, int]]:
    """Where each wanted field sits in the file, from reading only the headers."""
    ask = urllib.request.Request(f"{BUCKET}/{key}", method="HEAD")
    size, at, out = int(urllib.request.urlopen(ask, timeout=30).headers["content-length"]), 0, {}
    while at < size:
        head = part(key, at, 600)
        assert head[:4] == b"GRIB"
        length, p = struct.unpack(">Q", head[8:16])[0], 16
        while p + 11 < len(head):
            n, section = struct.unpack(">IB", head[p:p + 5])
            if section == 4:
                kind = WANT.get((head[p + 9], head[p + 10]))
                if kind:
                    out[kind] = (at, length)
                break
            p += n
        at += length
    return out


def grid(key: str, at: int, length: int):
    """One field, row 0 in the south, and where its first point and spacing are."""
    g = ec.codes_new_from_message(part(key, at, length))
    get = lambda k: ec.codes_get(g, k)
    v = ec.codes_get_values(g).reshape(get("Ny"), get("Nx"))
    if get("alternativeRowScanning"):
        v[1::2] = v[1::2, ::-1].copy()
    lon = get("longitudeOfFirstGridPointInDegrees")
    x, y = transform("EPSG:4326", CRS, [lon - 360 if lon > 180 else lon], [get("latitudeOfFirstGridPointInDegrees")])
    first = x[0], y[0], get("DxInMetres")
    ec.codes_release(g)
    return v, first


def main(name: str) -> None:
    folder = Path(__file__).resolve().parent.parent / "replays" / name
    s, f = json.loads((folder / "source.json").read_text()), json.loads((folder / "fire.json").read_text())
    when = lambda t: dt.datetime.fromisoformat(t.rstrip("Z"))
    start = when(s["ignitions"][0]["t"]).replace(minute=0)
    end = next(when(p["t"]) for p in f["growth"] if p["share"] >= 0.95)
    hours = [start + dt.timedelta(hours=k) for k in range(int((end - start).total_seconds() // 3600) + 3)]
    west, south, size = s["west"], s["south"], s["size_m"]
    corners = {"nw": (west, south + size), "ne": (west + size, south + size), "sw": (west, south), "se": (west + size, south)}
    turn = math.radians(math.sin(math.radians(25)) * (f["center"]["lon"] + 95))  # the grid's north to true north

    def hour(t: dt.datetime):
        key = f"urma2p5.{t:%Y%m%d}/urma2p5.t{t:%H}z.2dvaranl_ndfd.grb2_wexp"
        try:
            where = messages(key)
        except OSError:
            return None  # a few hours are missing from the archive
        fields = {k: grid(key, *w) for k, w in where.items()}
        x0, y0, step = fields["u"][1]
        spot = {}
        for c, (x, y) in corners.items():
            a, b = transform(s["epsg"], CRS, [x], [y])
            spot[c] = ((a[0] - x0) / step, (b[0] - y0) / step)
        c0, c1 = math.floor(min(p[0] for p in spot.values())), math.ceil(max(p[0] for p in spot.values()))
        r0, r1 = math.floor(min(p[1] for p in spot.values())), math.ceil(max(p[1] for p in spot.values()))
        u, v, gust = (fields[k][0][r0:r1 + 1, c0:c1 + 1].ravel() for k in ("u", "v", "gust"))
        east, north = u * math.cos(turn) + v * math.sin(turn), v * math.cos(turn) - u * math.sin(turn)
        speed = np.hypot(east, north)
        return {
            "time": f"{t:%Y-%m-%dT%H:%M}", "cols": c1 - c0 + 1, "rows": r1 - r0 + 1,
            "corners": {c: [round(p[0] - c0, 4), round(p[1] - r0, 4)] for c, p in spot.items()},
            "speed": [round(float(x), 1) for x in speed], "gust": [round(float(x), 1) for x in np.maximum(gust, speed)],
            "from": [round(float(x)) for x in np.degrees(np.arctan2(-east, -north)) % 360],
        }

    with ThreadPoolExecutor(3) as pool:
        got = [h for h in pool.map(hour, hours) if h]
    out = {k: got[0][k] for k in ("cols", "rows", "corners")} | {k: [h[k] for h in got] for k in ("time", "speed", "gust", "from")}
    (folder / "winds-measured.json").write_text(json.dumps(out, separators=(",", ":")))
    print(f"{name}: {len(got)} of {len(hours)} hours")


main(sys.argv[1])
