"""Quaking aspen trees, two of them, each near and mid-distance. Built 12 m tall with a 3 m crown, the middle of what the
lidar measured here, on the sprigs and bark from aspen_leaves.py."""
import math

import numpy as np

from kit import fresh
from plant import UP, Tree, export, finish, unit

H, R, FROM = 12.0, 3.0, 0.30
STRIP = (0.875 + 0.006, 1 - 0.002)
SIDE = 0.875 / 2
CELLS = [(0, 1 - SIDE), (SIDE, 1 - SIDE), (0, 1 - 2 * SIDE), (SIDE, 1 - 2 * SIDE)]


def reach(u):
    """How far the crown reaches at a height, 0 at its bottom and 1 at the top."""
    return R * max(0.1, math.sin(math.pi * (0.16 + 0.80 * u)) ** 0.75 * (1.06 - 0.35 * u))


def grow(seed):
    rng = np.random.default_rng(seed)
    n = 13
    lean = rng.normal(0, 0.012, 2)
    trunk = [np.array([0, 0, -0.35])]
    for k in range(1, n):
        z = H * 0.965 * k / (n - 1)
        trunk.append(np.array([lean[0] * z + 0.09 * math.sin(z * 0.9 + seed), lean[1] * z + 0.09 * math.sin(z * 0.7 + 2 * seed), z]))
    trunk = np.array(trunk)
    at = lambda z: np.array([np.interp(z, trunk[:, 2], trunk[:, k]) for k in range(3)])
    thick = lambda z: 0.125 * (1 - z / H) ** 0.8 + 0.012 + 0.07 * math.exp(-max(z, 0) / 0.28)
    limbs, tips = [], []

    def limb(start, way, long, r0, depth, rise):
        k, p, d, path = 6 if depth else 4, start.copy(), unit(way), [start.copy()]
        for _ in range(k):
            d = unit(d + rng.normal(0, 0.11, 3) + UP * rise)
            p = p + d * long / k
            path.append(p.copy())
        path = np.array(path)
        limbs.append((path, np.linspace(r0, max(0.006, r0 * 0.22), k + 1), depth))
        if depth:
            kids = max(2, int(round(long * 2.4)))
            for q in range(kids):
                t = 0.28 + 0.66 * (q + rng.random() * 0.7) / kids
                i = min(k - 1, int(t * k))
                spot, dd = path[i] + (path[i + 1] - path[i]) * (t * k - i), unit(path[i + 1] - path[i])
                side = unit(np.cross(dd, UP) + 1e-6) * (1 if q % 2 else -1)
                w = dd * 0.62 + side * rng.uniform(0.5, 1.0) + UP * rng.uniform(-0.25, 0.5)
                limb(spot, w, long * (0.52 - 0.22 * t) * rng.uniform(0.8, 1.2), r0 * 0.42, 0, 0.05)
        for q in range(max(1, int(round(long * (2.1 if depth else 3.6))))):
            t = 1 - 0.62 * q / max(1, long * (2.1 if depth else 3.6))
            i = min(k - 1, int(t * k * 0.999))
            tips.append((path[i] + (path[i + 1] - path[i]) * (t * k - i), unit(path[i + 1] - path[i]), q == 0))

    many = 34
    for k in range(many):
        u = (k + rng.random() * 0.8) / many
        z = H * (FROM + (0.95 - FROM) * u)
        a = k * 2.39996 + rng.normal(0, 0.35)
        steep = math.radians(74 - 46 * u + rng.normal(0, 7))
        way = np.array([math.cos(a) * math.sin(steep), math.sin(a) * math.sin(steep), math.cos(steep)])
        long = reach(u) * rng.uniform(0.72, 1.06) / max(0.6, math.sin(steep)) * 0.84
        limb(at(z), way, long, thick(z) * 0.36, 1, 0.07)
    tips.append((at(H * 0.93), UP, True))
    tips.append((at(H * 0.90), unit(UP + (0.3, 0.1, 0)), True))
    # A few bare stubs below the crown, where light no longer reaches.
    for _ in range(4):
        z, a = H * rng.uniform(0.17, FROM), rng.uniform(0, 6.28)
        limbs.append((np.array([at(z), at(z) + np.array([math.cos(a), math.sin(a), 0.25]) * rng.uniform(0.15, 0.6)]), np.array([0.016, 0.005]), 0))
    return rng, trunk, thick, limbs, tips


def dress(seed, near):
    rng, trunk, thick, limbs, tips = grow(seed)
    t = Tree()
    path = trunk if near else trunk[::2]
    t.wood(path, [thick(p[2]) for p in path], 9 if near else 5, STRIP, H)
    for path, r, depth in limbs:
        if near or depth:
            t.wood(path if near else path[::3], r if near else r[::3] * 1.3, 4 if near and depth else 3, STRIP, H, 0.8)
    rng = np.random.default_rng(seed + 9)
    if not near:
        # Fewer, bigger sprigs that fill the same crown.
        order = rng.permutation(len(tips))[: int(len(tips) * 0.24)]
        tips = [tips[i] for i in order]
    grid, grow_by = ((1, 2), 1.0) if near else ((1, 1), 1.72)
    for foot, d, last in tips:
        along = unit(d + rng.normal(0, 0.28, 3) + UP * -0.05)
        roll = unit(np.cross(along, unit(rng.normal(size=3))) + 0.45 * unit(np.cross(along, np.cross(UP, along) + 1e-6)))
        face = unit(roll - along * (roll @ along))
        size = rng.uniform(0.62, 1.12) * grow_by
        cell = CELLS[rng.integers(4)]
        t.card(foot - along * 0.10 * size, along, face, size, size, (*cell, SIDE, SIDE), (rng.uniform(0.05, 0.28), rng.uniform(-0.05, 0.16)), grid, rng.uniform(0.86, 1.12), rng.random() < 0.5)
    return t


if __name__ == "__main__":
    fresh()
    mid = np.array([0, 0, H * (FROM + 1) / 2 - 0.4])
    half = np.array([R, R, H * (1 - FROM) / 2])

    def light_by(v, n):
        crown = (v - mid) / half
        crown = crown + (0, 0, 0.25)
        face = n * np.sign((n * crown).sum(1, keepdims=True) + 1e-9)
        d = crown / np.maximum(np.linalg.norm(crown, axis=1, keepdims=True), 0.35) + 0.55 * face
        return d / np.linalg.norm(d, axis=1, keepdims=True)

    for k, seed in enumerate((3, 8)):
        near = dress(seed, True)
        for far, tree in ((0, near), (1, dress(seed, False))):
            finish(tree, f"aspen{k}-{'mid' if far else 'near'}", H, R, light_by, 0.62, near)
    export("aspen.glb")
