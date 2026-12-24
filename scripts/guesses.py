#!/usr/bin/env python3
"""Better heights for the homes the 2020 lidar couldn't measure, most of them built since.

The map's outlines come with heights that Microsoft's software read off aerial pictures (through Overture Maps). They
follow the real ones, but they aren't the top of the roof: over the homes here that the lidar did measure, they are about
4 m under it, and near 0 for a home that was only a building site in the picture. So this learns, from the measured homes,
what a mapped height and a building's size say about the top of its roof, and then moves each guess by how far off that is
for the measured homes around it. The result is still a guess, and the app goes on saying so: only `height` changes, never
`ridge`, which marks a measured roof.

Usage: python3 scripts/guesses.py --features .cache/work/<region>/features.json [--out public/data] [--check]
  features.json is prep_data.py's list of buildings as they were mapped, before the lidar changed any height.
  --check only prints how far off the heights are, tried on squares of the map that were left out of the learning.
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np

NEAR_M, NEIGHBOURS, TRUST = 800, 15, 4  # estimates: the best of the few tried with --check
SMALLEST = 25  # m2: sheds and smaller keep the height they have
LOWEST, HIGHEST = 2.6, 25.0  # m


def sides(ring: list) -> float:
    """The short side of the tightest box around an outline, m."""
    from shapely import minimum_rotated_rectangle
    from shapely.geometry import Polygon

    box = np.array(minimum_rotated_rectangle(Polygon(ring)).exterior.coords)
    return float(np.hypot(*np.diff(box[:3], axis=0).T).min())


def mapped_height(b: dict) -> float:
    """The height a building was mapped with, or 0 if it had none (prep_data.py then fills in 4.5 or 7) or it can't be."""
    h = b["height"]
    return h if h > 1 and h not in (4.5, 7.0) else 0.0


def signs(mapped: np.ndarray, area: np.ndarray, wide: np.ndarray, known: bool) -> np.ndarray:
    one, size, w = np.ones(len(area)), np.sqrt(np.minimum(area, 600)), np.minimum(wide, 18)
    return np.column_stack([one, mapped, size, w] if known else [one, size, w, np.log(area)])


def fit(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Least absolute error, so a few towers and sheds don't pull it."""
    c = np.linalg.lstsq(x, y, rcond=None)[0]
    for _ in range(40):
        w = 1 / np.maximum(0.05, np.abs(y - x @ c))
        c = np.linalg.solve(x.T @ (x * w[:, None]), x.T @ (y * w))
    return c


class Heights:
    def __init__(self, place: np.ndarray, mapped: np.ndarray, area: np.ndarray, wide: np.ndarray, ridge: np.ndarray):
        self.rule = {}
        for known in (True, False):  # the second kind learns from every home: size is all it goes by
            use = mapped > 0 if known else np.ones(len(ridge), bool)
            self.rule[known] = fit(signs(mapped, area, wide, known)[use], ridge[use])
        self.place, self.off = place, ridge - self.plain(mapped, area, wide)

    def plain(self, mapped, area, wide) -> np.ndarray:
        return np.where(mapped > 0, signs(mapped, area, wide, True) @ self.rule[True], signs(mapped, area, wide, False) @ self.rule[False])

    def __call__(self, place, mapped, area, wide) -> np.ndarray:
        from scipy.spatial import cKDTree

        far, at = cKDTree(self.place).query(place, k=NEIGHBOURS, distance_upper_bound=NEAR_M)
        near = np.isfinite(far)
        off = np.where(near, self.off[np.where(near, at, 0)], np.nan)
        count = near.sum(1)
        middle = np.zeros(len(place))
        middle[count > 0] = np.nanmedian(off[count > 0], axis=1)
        return np.clip(self.plain(mapped, area, wide) + middle * count / (count + TRUST), LOWEST, HIGHEST)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--features", required=True)
    ap.add_argument("--out", default="public/data")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    mapped = {b["id"]: mapped_height(b) for b in json.loads(Path(args.features).read_text())["buildings"]}
    files = sorted(Path(args.out, "squares").glob("*.json"))
    squares = {f.stem: json.loads(f.read_text()) for f in files}
    every = []  # square, place in its list, measured?, x, y, mapped height, area, short side, ridge
    for name, s in squares.items():
        fitted = {r["b"] for r in json.loads(Path(args.out, "roofs", f"{name}.json").read_text()) if r.get("simple")}
        for k, b in enumerate(s["buildings"]):
            if b["area"] <= SMALLEST or k in fitted:  # a plain shape fitted under trees is no model to learn from
                continue
            every.append((name, k, "ridge" in b, *np.mean(b["ring"], 0), mapped.get(b["id"], 0.0), b["area"], sides(b["ring"]), b.get("ridge", math.nan)))
    names, places = np.array([e[0] for e in every]), [e[1] for e in every]
    a = np.array([e[2:] for e in every], float)
    seen = a[:, 0] == 1
    cols = lambda use: (a[use, 1:3], a[use, 3], a[use, 4], a[use, 5])

    if args.check:
        order = sorted(set(names))
        part = np.array([order.index(n) % 6 for n in names])
        for title, far in (("left-out squares", True), ("with measured homes nearby", False)):
            told = np.full(len(a), np.nan)
            for p in range(6):
                # Nearby: leave out every sixth home instead, so its neighbours still count.
                out = (part == p) if far else (np.arange(len(a)) % 6 == p)
                told[out & seen] = Heights(*cols(seen & ~out), a[seen & ~out, 6])(*cols(seen & out))
            off = np.abs(told - a[:, 6])[seen]
            print(f"{title}: {np.median(off):.2f} m off in the middle, {np.percentile(off, 90):.1f} m at worst for 9 in 10, {(off < 2).mean():.0%} within 2 m")
        raw = np.where(a[:, 3] > 0, a[:, 3], np.where(a[:, 4] < 60, 4.5, 7.0))
        off = np.abs(raw - a[:, 6])[seen]
        print(f"mapped heights as they are: {np.median(off):.2f} m off in the middle, {(off < 2).mean():.0%} within 2 m, over {seen.sum()} homes")
        return

    guess = ~seen
    told = Heights(*cols(seen), a[seen, 6])(*cols(guess))
    moved = 0
    for i, h in zip(np.flatnonzero(guess), told):
        b = squares[names[i]]["buildings"][places[i]]
        moved += abs(b["height"] - h) > 2
        b["height"] = round(float(h), 1)
    for f in files:
        f.write_text(json.dumps(squares[f.stem], separators=(",", ":")))
    print(f"{guess.sum()} guessed heights set, {moved} of them by more than 2 m")


if __name__ == "__main__":
    main()
