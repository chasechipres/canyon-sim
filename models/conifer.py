"""Douglas-fir trees, two of them, each near and mid-distance. Built 18 m tall with a 3.4 m crown, on the boughs and
bark from conifer_leaves.py."""
import math

import numpy as np

from kit import fresh
from plant import UP, Tree, export, finish, unit

H, R, FROM = 18.0, 3.4, 0.05
STRIP = (0.875 + 0.006, 1 - 0.002)
SIDE = 0.875 / 2
BOUGHS = [(0, 1 - SIDE), (SIDE, 1 - SIDE), (0, 1 - 2 * SIDE)]
TOP = (SIDE, 1 - 2 * SIDE)


def dress(seed, near):
    rng = np.random.default_rng(seed)
    t = Tree()
    n = 12 if near else 5
    trunk = np.array([[0.05 * math.sin(k * 1.1 + seed), 0.05 * math.cos(k * 0.9), H * 0.97 * k / (n - 1) - (0.4 if k == 0 else 0)] for k in range(n)])
    thick = lambda z: 0.23 * (1 - z / H) ** 0.85 + 0.015 + 0.10 * math.exp(-max(z, 0) / 0.4)
    t.wood(trunk, [thick(p[2]) for p in trunk], 9 if near else 5, STRIP, H, 0.9)
    whorls = 27 if near else 17
    lean = rng.uniform(0, 6.28)
    for w in range(whorls):
        u = (w + 0.35 * rng.random()) / whorls
        z0 = H * (FROM + (0.90 - FROM) * u ** 0.93)
        many = int(round((8.2 if near else 6) - 2.4 * u))
        spin = rng.uniform(0, 6.28)
        for k in range(many):
            a = spin + 6.283 * k / many + rng.normal(0, 0.22)
            z = z0 + rng.uniform(-0.30, 0.30) * (1 - 0.6 * u)
            out = np.array([math.cos(a), math.sin(a), 0])
            # Longest a little above the ground, uneven round the tree, as real ones are.
            long = R * min(1, 0.72 + u * 2.2) * (1 - u) ** 0.78 * rng.uniform(0.58, 1.06) * (1 + 0.10 * math.cos(a - lean)) + 0.32
            slope = math.radians(-16 + 58 * u ** 1.5 + rng.normal(0, 6))
            along = unit(out * math.cos(slope) + UP * math.sin(slope))
            foot = np.array([0, 0, z]) + out * thick(z) * 0.5
            side = np.cross(UP, out)
            tilt = rng.normal(0, 0.3)
            face = unit(np.cross(along, side) * -1)
            face = face if face[2] > 0 else -face
            face = unit(face + side * tilt)
            pick = BOUGHS[rng.integers(3)]
            lift = -rng.uniform(0.04, 0.14) if u < 0.6 else 0.02  # low boughs sag, then turn up at the tip
            shade = rng.uniform(0.84, 1.12)
            wide = long * rng.uniform(0.66, 0.86)
            if near:
                t.wood(np.array([foot, foot + along * long * 0.5]), [0.012 + 0.012 * long, 0.006], 3, STRIP, H, 0.6)
            t.card(foot - along * 0.05, along, face, wide if near else wide * 1.12, long * 1.05, (*pick, SIDE, SIDE), (lift, 0.10), (2, 3) if near else (2, 1), shade, rng.random() < 0.5)
            if near:
                # Side sprays above and below the main one give each bough depth.
                for q in range(2 + (long > 0.8) + (long > 1.4) + (long > 1.9) + (long > 2.5)):
                    s = 1 if q % 2 else -1
                    p = foot + along * long * (0.16 + 0.13 * q + rng.uniform(-0.05, 0.05)) + UP * rng.uniform(-0.10, 0.10)
                    d = unit(along + side * s * rng.uniform(0.45, 0.8) + UP * rng.uniform(-0.28, 0.10))
                    f2 = unit(np.cross(d, unit(np.cross(face, d))) * -1 + side * rng.normal(0, 0.4))
                    f2 = f2 if f2[2] > 0 else -f2
                    f2 = unit(f2 - d * (f2 @ d))
                    l2 = long * rng.uniform(0.36, 0.56)
                    t.card(p, d, f2, l2 * 0.85, l2, (*BOUGHS[rng.integers(3)], SIDE, SIDE), (rng.uniform(-0.05, 0.16), 0.12), (1, 2), shade * rng.uniform(0.85, 1.05), rng.random() < 0.5)
                if long > 0.8:
                    # What hangs under it.
                    f3 = unit(side * (1 if rng.random() < 0.5 else -1) + UP * 0.25)
                    f3 = unit(f3 - along * (f3 @ along))
                    t.card(foot + along * long * 0.12, along, f3, long * 0.52, long * 0.82, (*pick, SIDE, SIDE), (0.03, 0), (1, 1), shade * 0.85)
            elif k % 2 == 0:
                f3 = unit(side - along * (side @ along))
                t.card(foot, along, f3, long * 0.6, long * 0.9, (*pick, SIDE, SIDE), (0, 0), (1, 1), shade * 0.85)
    # The leader.
    for k in range(3 if near else 2):
        a = k * math.pi / (3 if near else 2) + 0.3
        t.card(np.array([0, 0, H * 0.865]), UP, np.array([math.cos(a), math.sin(a), 0]), 2.0, H * 0.135, (*TOP, SIDE, SIDE), (0, 0), (1, 1), 1.05)
    return t


if __name__ == "__main__":
    fresh()

    def light_by(v, n):
        up = np.clip(v[:, 2:3] / H, 0, 1)
        edge = R * (1 - up) + 0.4
        out = np.concatenate([v[:, :2] / edge, 0.45 + 0.3 * up], 1)
        d = out / np.linalg.norm(out, axis=1, keepdims=True) + 0.55 * n * np.sign(n[:, 2:3] + 0.2)
        return d / np.linalg.norm(d, axis=1, keepdims=True)

    for k, seed in enumerate((4, 12)):
        near = dress(seed, True)
        for far, tree in ((0, near), (1, dress(seed, False))):
            finish(tree, f"conifer{k}-{'mid' if far else 'near'}", H, R, light_by, 0.55, near, 0.26)
    export("conifer.glb")
