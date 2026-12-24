"""Gambel oak and bigtooth maple, two of each, near and mid-distance, on the sprigs and bark from broadleaf_leaves.py.
Oak grows here as clumps of crooked stems leafy to the ground, 4 m tall with a 2.1 m crown; maple as a few straighter
stems under a round crown, 7.5 m by 2.5 m. Both are the middle of what the lidar measured."""
import math
import sys

import numpy as np

from aspen import CELLS, SIDE, STRIP
from kit import fresh
from plant import UP, Tree, export, finish, unit

KINDS = {
    "oak": dict(high=4.0, wide=2.1, start=0.03, stems=7, spread=0.62, crook=0.20, limbs=9, card=(0.62, 0.95), many=2.6, belly=0.42, seeds=(5, 17), mid=(0.23, 1.8), thin=0.5),
    "maple": dict(high=7.5, wide=2.5, start=0.14, stems=4, spread=0.42, crook=0.09, limbs=13, card=(0.70, 1.10), many=2.2, belly=0.52, seeds=(6, 23), mid=(0.23, 1.75), thin=0.55),
}


def grow(k, seed):
    """Stems from one root, limbs off each, twigs off those; and where every sprig goes."""
    rng = np.random.default_rng(seed)
    H, R = k["high"], k["wide"]
    lumps = rng.uniform(0, 6.28, 3)

    def reach(z, a):
        """The crown's radius at a height and direction: a lumpy dome, widest at `belly`."""
        u = np.clip((z / H - k["start"]) / (1 - k["start"]), 0, 1)
        body = math.sqrt(max(0.0, 1 - ((u - k["belly"]) / (k["belly"] * 1.12 if u < k["belly"] else 1.02 - k["belly"])) ** 2))
        return R * body * (1 + 0.13 * math.sin(2 * a + lumps[0]) + 0.10 * math.sin(3 * a + 4 * u + lumps[1]) + 0.07 * math.sin(9 * u + lumps[2]))

    wood, tips = [], []

    def twig(start, way, long, r0, depth):
        n = 5 if depth else 3
        p, d, path = start.copy(), unit(way), [start.copy()]
        for _ in range(n):
            d = unit(d + rng.normal(0, 0.10 + k["crook"], 3) * 0.7 + UP * 0.06)
            p = p + d * long / n
            path.append(p.copy())
        path = np.array(path)
        wood.append((path, np.linspace(r0, max(0.005, r0 * 0.25), n + 1), depth))
        if depth:
            kids = max(2, int(round(long * 3.2)))
            for q in range(kids):
                t = 0.3 + 0.65 * (q + rng.random() * 0.7) / kids
                i = min(n - 1, int(t * n))
                spot, dd = path[i] + (path[i + 1] - path[i]) * (t * n - i), unit(path[i + 1] - path[i])
                side = unit(np.cross(dd, UP) + 1e-6) * (1 if q % 2 else -1)
                twig(spot, dd * 0.6 + side * rng.uniform(0.5, 1.0) + UP * rng.uniform(-0.35, 0.5), long * (0.55 - 0.2 * t) * rng.uniform(0.8, 1.2), r0 * 0.45, 0)
        for q in range(max(1, int(round(long * k["many"] * (1 if depth else 1.5))))):
            t = 1 - 0.65 * q / max(1, long * k["many"] * (1 if depth else 1.5))
            i = min(n - 1, int(t * n * 0.999))
            tips.append((path[i] + (path[i + 1] - path[i]) * (t * n - i), unit(path[i + 1] - path[i])))

    for s in range(k["stems"]):
        a = 6.283 * s / k["stems"] + rng.normal(0, 0.35)
        out = np.array([math.cos(a), math.sin(a), 0]) * (0.15 if s == 0 else 1)
        tall = H * rng.uniform(0.80, 0.97) * (1 if s < 2 else rng.uniform(0.72, 1))
        n, r0 = 9, (0.030 + 0.012 * H) * rng.uniform(0.7, 1.1)
        foot = out * R * rng.uniform(0.06, 0.16)
        path = [foot - UP * 0.3]
        d = unit(UP + out * k["spread"] * rng.uniform(0.6, 1.3))
        p = foot.copy()
        for _ in range(n):
            path.append(p.copy())
            d = unit(d + rng.normal(0, k["crook"], 3) + UP * 0.12)
            p = p + d * (tall / n) / max(0.5, d[2])
            far, edge = math.hypot(p[0], p[1]), 0.72 * reach(min(p[2], H * 0.97), math.atan2(p[1], p[0]))
            if far > edge > 0:
                p[:2] *= edge / far
        path = np.array(path)
        wood.append((path, np.linspace(r0, r0 * 0.2, len(path)), 2))
        tips.append((path[-1], UP))
        for q in range(k["limbs"]):
            t = 0.06 + 0.92 * (q + rng.random() * 0.8) / k["limbs"]
            z = H * (k["start"] + (0.94 - k["start"]) * t)
            i = int(np.clip(np.searchsorted(path[:, 2], z), 1, len(path) - 1))
            lo, hi = path[i - 1], path[i]
            at = lo + (hi - lo) * np.clip((z - lo[2]) / max(1e-6, hi[2] - lo[2]), 0, 1)
            b = a + q * 2.39996 + rng.normal(0, 0.4)
            # Mostly outward from the clump, so stems share the crown between them.
            w = np.array([math.cos(b), math.sin(b), 0]) + unit(at * (1, 1, 0) + 1e-6) * 0.9
            w = unit(w + UP * rng.uniform(-0.1, 0.55 + 0.4 * t))
            edge = reach(at[2] + 0.2, math.atan2(at[1] + w[1], at[0] + w[0]))
            long = np.clip(edge - math.hypot(at[0], at[1]), 0.3, R) * rng.uniform(0.62, 0.95)
            twig(at, w, long, r0 * (1 - 0.75 * t) * 0.5 + 0.004, 1)
    return rng, wood, tips, reach


def dress(k, seed, near):
    _, wood, tips, reach = grow(k, seed)
    t, H = Tree(), k["high"]
    for path, r, depth in wood:
        if near and (depth or len(path) > 3 and r[0] > 0.012):
            t.wood(path, r, (3, 4, 7)[depth], STRIP, H, 0.85)
        elif not near and depth == 2:
            t.wood(path[::3], r[::3], 4, STRIP, H, 0.85)
    rng = np.random.default_rng(seed + 9)
    order = rng.permutation(len(tips))[: int(len(tips) * (k["thin"] if near else k["mid"][0] * k["thin"] * 1.25))]
    grid, by = ((1, 2), 1.0) if near else ((1, 1), k["mid"][1])
    for i in order:
        foot, d = tips[i]
        along = unit(d + rng.normal(0, 0.32, 3) + UP * 0.05)
        roll = unit(np.cross(along, unit(rng.normal(size=3))) + 0.5 * unit(np.cross(along, np.cross(UP, along) + 1e-6)))
        face = unit(roll - along * (roll @ along))
        size = rng.uniform(*k["card"]) * by
        foot = foot - along * 0.22 * size
        # Nothing pokes far out of the crown, or into the ground.
        end = foot + along * size
        over = math.hypot(end[0], end[1]) / max(0.35, reach(end[2], math.atan2(end[1], end[0])))
        if over > 1.12 or end[2] > H * 1.02 or min(foot[2], end[2]) < 0.02 * H:
            foot = foot - along * size * 0.45
            if min(foot[2], foot[2] + along[2] * size) < 0:
                foot[2] += 0.25 * size
        t.card(foot, along, face, size, size, (*CELLS[rng.integers(4)], SIDE, SIDE), (rng.uniform(0.05, 0.25), rng.uniform(-0.05, 0.16)), grid, rng.uniform(0.86, 1.12), rng.random() < 0.5)
    return t


def build(name):
    fresh()
    k = KINDS[name]
    H, R = k["high"], k["wide"]
    mid, half = np.array([0, 0, H * (k["start"] + k["belly"] * 0.8)]), np.array([R, R, H * 0.52])

    def light_by(v, n):
        crown = (v - mid) / half + (0, 0, 0.25)
        face = n * np.sign((n * crown).sum(1, keepdims=True) + 1e-9)
        d = crown / np.maximum(np.linalg.norm(crown, axis=1, keepdims=True), 0.35) + 0.6 * face
        return d / np.linalg.norm(d, axis=1, keepdims=True)

    for q, seed in enumerate(k["seeds"]):
        near = dress(k, seed, True)
        for far, tree in ((0, near), (1, dress(k, seed, False))):
            finish(tree, f"{name}{q}-{'mid' if far else 'near'}", light_by, 0.6, near)
    export(f"{name}.glb")


if __name__ == "__main__":
    for name in sys.argv[1:] or KINDS:
        build(name)
