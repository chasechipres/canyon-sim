#!/usr/bin/env python3
"""Looks for radio masts and other tall, narrow things standing alone in Utah's 2020 lidar. The map leaves them out: lidar.py
drops them from the trees, and no building has them.

The ones the app draws are listed in data/masts.json, by hand from what this prints, the photo and the licences docs/SOURCES.md
names. This says how tall the lidar has each of those, and lists what else looks like one: mostly power poles and lone evergreens, so look at
the photo before believing any.

Usage: python3 scripts/masts.py [--squares 6-0,5-0]    a square downloads about 400 MB, kept in .cache/ like prep_data.py's
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from scipy import ndimage as nd

from surface import PX

ROOT = Path(__file__).resolve().parent.parent
# All by eye, set so that Lewis Peak's towers come out and its trees don't.
TALL_M = 20  # shorter ones can't be told from a lone tree or a power pole here
WIDE_M = 13  # nothing at half its height reaches further across
ROOM_M = (9, 22)  # how far off the ground around it has to be open
CROWD = 0.2  # share of that ground that may have something over 3 m on it


def find(above: np.ndarray, west: float, north: float) -> list[dict]:
    """Every one in a grid of heights above ground, 0.5 m a cell, row 0 in the north: where its middle is at half its height, how tall
    it is, and how wide at a quarter, half and nine tenths of that."""
    out = []
    near = nd.binary_dilation(above > TALL_M, iterations=4)  # the parts of one mast don't always touch
    marks, _ = nd.label(near)
    reach = int(ROOM_M[1] / PX)
    yy, xx = np.mgrid[-reach : reach + 1, -reach : reach + 1] * PX
    ring = (np.hypot(xx, yy) > ROOM_M[0]) & (np.hypot(xx, yy) < ROOM_M[1])
    for k, box in enumerate(nd.find_objects(marks), 1):
        if max(s.stop - s.start for s in box) * PX > WIDE_M + 4:
            continue  # woods
        a = np.where(marks[box] == k, above[box], 0)
        top = float(a.max())
        r, c = np.nonzero(a > top / 2)
        if len(r) < 4:
            continue  # a bird, or a wire
        y, x = int(round(r.mean())) + box[0].start, int(round(c.mean())) + box[1].start
        if not (reach <= y < above.shape[0] - reach and reach <= x < above.shape[1] - reach):
            continue
        around = above[y - reach : y + reach + 1, x - reach : x + reach + 1]
        wide = []
        for part in (0.25, 0.5, 0.9):
            r_, c_ = np.nonzero(a > top * part)
            wide.append(round(float(max(np.ptp(r_), np.ptp(c_))) * PX + PX, 1))
        if wide[1] > WIDE_M or (around[ring] > 3).mean() > CROWD:
            continue
        out.append({"at": [round(float(west + (c.mean() + box[1].start + 0.5) * PX), 1), round(float(north - (r.mean() + box[0].start + 0.5) * PX), 1)], "top": round(top, 1), "wide": wide})
    return out


def main() -> None:
    from prep_data import lidar_file
    from region import Region
    from surface import MARGIN, Surface

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--squares", help="like 6-0,5-0; all of them if left out")
    want = ap.parse_args().squares
    region = Region(ROOT / "data" / "region.json")
    drawn = json.loads((ROOT / "data" / "masts.json").read_text())["masts"]
    for q in region.squares():
        if want and q.name not in want.split(","):
            continue
        S = Surface(q, region.square_utm(q, MARGIN * PX), lidar_file)
        for m in drawn:
            x, y = m["at"]
            if q.holds(x, y):
                r, c = S.row(y), S.col(x)
                print(f"drawn    {x:9.1f} {y:9.1f}  {m['top']} m here, {S.above(r - 8, r + 9, c - 8, c + 9).max():.1f} m in the lidar")
        for f in find(S.above(-MARGIN, S.n + MARGIN, -MARGIN, S.n + MARGIN), q.west - MARGIN * PX, q.north + MARGIN * PX):
            x, y = f["at"]
            if q.holds(x, y) and not any(np.hypot(x - m["at"][0], y - m["at"][1]) < 8 for m in drawn):
                print(f"another  {x:9.1f} {y:9.1f}  {f['top']} m tall, {f['wide']} m wide at a quarter, half and nine tenths of that")


if __name__ == "__main__":
    main()
