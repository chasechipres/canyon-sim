#!/usr/bin/env python3
"""Better heights for the homes the 2020 lidar couldn't measure, most of them built since (used by prep_data.py).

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


class Homes:
    """Every building of a finished map that's worth learning from or guessing at."""

    def __init__(self, out: Path, mapped_buildings: list[dict]):
        mapped = {b["id"]: mapped_height(b) for b in mapped_buildings}
        self.files = sorted(Path(out, "squares").glob("*.json"))
        self.squares = {f.stem: json.loads(f.read_text()) for f in self.files}
        rows, self.where = [], []
        for name, s in self.squares.items():
            fitted = {r["b"] for r in json.loads(Path(out, "roofs", f"{name}.json").read_text()) if r.get("simple")}
            for k, b in enumerate(s["buildings"]):
                if b["area"] <= SMALLEST or k in fitted:  # a plain shape fitted under trees is no model to learn from
                    continue
                self.where.append((name, k))
                rows.append((*np.mean(b["ring"], 0), mapped.get(b["id"], 0.0), b["area"], sides(b["ring"]), b.get("ridge", math.nan)))
        a = np.array(rows, float)
        self.place, self.mapped, self.area, self.wide, self.ridge = a[:, :2], a[:, 2], a[:, 3], a[:, 4], a[:, 5]
        self.seen = np.isfinite(self.ridge)

    def of(self, use: np.ndarray) -> tuple:
        return self.place[use], self.mapped[use], self.area[use], self.wide[use]

    def told(self, learn: np.ndarray, use: np.ndarray) -> np.ndarray:
        return Heights(*self.of(learn), self.ridge[learn])(*self.of(use))


def improve(out: Path, mapped_buildings: list[dict]) -> str:
    """Set the height of every guess on a finished map. Doing it again changes nothing."""
    h = Homes(out, mapped_buildings)
    guess = np.flatnonzero(~h.seen)
    if not len(guess) or h.seen.sum() < 100:
        return "guessed heights left as they were: too few measured homes to learn from"
    moved = 0
    for i, v in zip(guess, h.told(h.seen, ~h.seen)):
        b = h.squares[h.where[i][0]]["buildings"][h.where[i][1]]
        moved += abs(b["height"] - v) > 2
        b["height"] = round(float(v), 1)
    for f in h.files:
        f.write_text(json.dumps(h.squares[f.stem], separators=(",", ":")))
    return f"{len(guess)} guessed heights set, {moved} of them by more than 2 m"


def check(out: Path, mapped_buildings: list[dict]) -> None:
    h = Homes(out, mapped_buildings)
    names = np.array([w[0] for w in h.where])
    order = sorted(set(names))
    part = np.array([order.index(n) % 6 for n in names])
    for title, groups in (("left-out squares", part), ("with measured homes nearby", np.arange(len(names)) % 6)):
        told = np.full(len(names), np.nan)
        for p in range(6):
            told[(groups == p) & h.seen] = h.told(h.seen & (groups != p), h.seen & (groups == p))
        off = np.abs(told - h.ridge)[h.seen]
        print(f"{title}: {np.median(off):.2f} m off in the middle, {np.percentile(off, 90):.1f} m at worst for 9 in 10, {(off < 2).mean():.0%} within 2 m")
    raw = np.where(h.mapped > 0, h.mapped, np.where(h.area < 60, 4.5, 7.0))
    off = np.abs(raw - h.ridge)[h.seen]
    print(f"mapped heights as they are: {np.median(off):.2f} m off in the middle, {(off < 2).mean():.0%} within 2 m, over {h.seen.sum()} homes")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--features", required=True)
    ap.add_argument("--out", type=Path, default=Path("public/data"))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    mapped = json.loads(Path(args.features).read_text())["buildings"]
    if args.check:
        check(args.out, mapped)
    else:
        print(improve(args.out, mapped))


if __name__ == "__main__":
    main()
