"""Gambel oak and bigtooth maple: four leafy sprigs each, modelled leaf by leaf and photographed flat, and a trunk of
bark. Same layout and channels as aspen_leaves.py: on leaves red is light, green is 1 for leaf and 0 for twig, blue is
the leaf's own number; the bark strip on the right eighth is real colour."""
import math
import sys

import numpy as np

from aspen_leaves import PX, basis
from kit import Mesh, bleed, facing, fresh, glow, noise, save, shaded, shoot, slopes, tube

unit = lambda v: v / np.linalg.norm(v)


def oak_leaf(rng):
    """1 long, widest past the middle, three or four round lobes a side with gaps halfway to the middle."""
    n, lobes, half = 30, rng.integers(3, 5), rng.uniform(0.29, 0.36)
    t = np.linspace(0, 1, n + 1)
    body = half * np.clip(np.sin(math.pi * np.clip(t, 0, 1) ** 1.35) ** 0.62, 0, 1) * (0.55 + 0.45 * np.clip(t * 1.7, 0, 1))
    body[-1] = 0
    sides = []
    for s in (1, -1):
        shift = rng.uniform(-0.05, 0.05)
        wave = 0.5 + 0.5 * np.cos(2 * math.pi * (t * lobes + 0.35 + shift))
        x = np.maximum(body * (0.40 + 0.64 * wave ** 0.42), 0.012 * (t < 1))
        y = t + 0.10 * wave * (1 - t)  # lobes lean toward the tip
        sides.append(np.stack([s * x, y], 1))
    fold, cup = rng.uniform(0.05, 0.4), rng.uniform(-0.3, 0.3)
    z = lambda p: np.abs(p[:, 0]) * fold + cup * (p[:, 1] - 0.5) ** 2
    mid = np.stack([np.zeros(n + 1), t], 1)
    v = np.concatenate([np.concatenate([p, z(p)[:, None]], 1) for p in (sides[0], mid, sides[1])])
    m, f = n + 1, []
    for k in range(n):
        f += [(k, k + 1, m + k + 1), (k, m + k + 1, m + k), (2 * m + k, m + k + 1, 2 * m + k + 1), (2 * m + k, m + k, m + k + 1)]
    return v, np.array(f), np.array([0.0] * m + [1.0] * m + [0.0] * m)


def maple_leaf(rng):
    """1 long, as wide as long: three big blunt lobes and two small ones, spreading from the stalk."""
    n = 56
    a = np.linspace(-2.45, 2.45, n + 1)
    lobes = [(0, 1.0, 0.45), (0.95, 0.9, 0.44), (-0.95, 0.9, 0.44), (1.9, 0.58, 0.45), (-1.9, 0.58, 0.45)]
    r = np.maximum(np.max([l * np.exp(-np.abs((a - c) / w) ** 2.6) for c, l, w in lobes], 0), 0.52)
    r *= 1 + 0.07 * np.cos(a * 13 + rng.uniform(0, 6)) * (r > 0.5)
    fold, cup = rng.uniform(0.02, 0.3), rng.uniform(-0.3, 0.2)
    ring = lambda k: np.stack([k * r * np.sin(a), k * r * np.cos(a)], 1)
    pts = np.concatenate([[(0, 0)], ring(0.5), ring(1.0)])
    d = np.hypot(pts[:, 0], pts[:, 1])
    z = np.abs(pts[:, 0]) * fold + cup * d ** 2
    m, f = n + 1, []
    for k in range(n):
        f += [(0, 1 + k + 1, 1 + k), (1 + k, 1 + k + 1, 1 + m + k + 1), (1 + k, 1 + m + k + 1, 1 + m + k)]
    vein = np.concatenate([[1.0], (r > 0.75) * 0.8, np.zeros(m)])
    return np.column_stack([pts, z]), np.array(f), vein


KINDS = {
    # card: metres across a sprig's square. kids: side twigs at each level. ends: how tightly leaves gather at the tips.
    "oak": dict(leaf=oak_leaf, card=0.86, size=(0.075, 0.125), stalk=(0.004, 0.012), kids=(8, 3), spots=(10, 8, 7), ends=0.55, spread=(0.55, 1.05), wander=0.13, light=(0.42, 0.86), opposite=False, reach=0.62),
    "maple": dict(leaf=maple_leaf, card=0.95, size=(0.06, 0.10), stalk=(0.03, 0.065), kids=(10, 4), spots=(5, 5, 4), ends=0.45, spread=(0.75, 1.25), wander=0.06, light=(0.5, 0.92), opposite=True, reach=0.60),
}


def sprig(o, seed, x0, y0, k):
    rng = np.random.default_rng(seed)
    big = k["card"] / 1.12

    def grow(start, way, long, thick, depth):
        n = 8
        p, d, path = np.array(start, float), np.array(way, float), [np.array(start, float)]
        for _ in range(n):
            d = unit(d + rng.normal(0, k["wander"], 3) * (1, 1, 0.6) + (-0.05 * d[0] if depth == 2 else 0, 0.03, 0))
            p = p + d * long / n
            path.append(p.copy())
        path = np.array(path)
        v, f, _, _ = tube(path, np.linspace(thick, thick * 0.4, n + 1), 5)
        o.add(v, f, col=(0.34 + 0.1 * rng.random(), 0.0, 0.5))
        if depth:
            kids = k["kids"][2 - depth]
            for q in range(kids):
                t = 0.16 + 0.80 * ((q // 2 * 2 if k["opposite"] else q) + rng.random() * 0.5) / kids
                a = (1 if q % 2 else -1) * rng.uniform(*k["spread"])
                w = np.array([math.sin(a), math.cos(a), rng.uniform(-0.35, 0.4)])
                grow(path[min(n, int(t * n))], unit(w + 0.3 * way * abs(math.sin(a))), long * (k["reach"] if depth == 2 else 0.5) * (1.12 - 0.72 * t) * rng.uniform(0.8, 1.2), thick * 0.55, depth - 1)
        spots = k["spots"][2 - depth]
        for q in range(spots):
            t = 1 - (1 - 0.22) * (rng.random() ** (1 / (1 - k["ends"])) if rng.random() < 0.7 else rng.random())
            at = path[min(n, int(round(t * n)))]
            a = rng.uniform(0, 2 * math.pi)
            for turn in ((0, math.pi) if k["opposite"] else (0,)):
                b = a + turn
                stalk = unit(np.array([math.cos(b), math.sin(b) + 0.35, rng.uniform(-0.2, 0.6)])) * rng.uniform(*k["stalk"])
                foot = at + stalk
                v, f, _, _ = tube(np.array([at, at + stalk * 0.6 + (0, 0, 0.002), foot]), [0.0011] * 3, 3)
                o.add(v, f, col=(0.6, 0.7, 0.5))
                size = rng.uniform(*k["size"])
                up = unit(np.array([rng.normal(0, 0.5), rng.normal(0, 0.5), 1.0]))
                v, f, vein = k["leaf"](rng)
                light = rng.uniform(*k["light"])
                col = np.stack([light * (1 + 0.2 * vein), np.ones(len(v)), np.full(len(v), rng.random())], 1)
                o.add(v * size @ basis(unit(stalk + rng.normal(0, 0.012, 3)), up) + foot, f, col=np.clip(col, 0, 1))

    grow((x0, y0 - 0.485 * k["card"], 0), np.array([rng.uniform(-0.05, 0.05), 1.0, 0]), 0.92 * big, 0.007, 2)


def bark(seed, dark, pale, bumps, h=PX, w=256):
    """Long rough ridges with dark gaps, broken across here and there."""
    big, fine = noise((h, w), (16, 3), seed, 4), noise((h, w), (240, 20), seed + 1, 3)
    # Furrows run up the trunk, fork and close again; plates between them crack across.
    furrow = np.clip(np.abs(noise((h, w), (15, bumps), seed + 2, 3, 0.35)) * 4.0, 0, 1)
    crack = np.clip(np.abs(noise((h, w), (70, bumps * 2), seed + 4, 2)) * 7, 0, 1)
    ridge = furrow ** 0.8 * (0.72 + 0.28 * crack)
    c = np.array(dark) * (1 - ridge[..., None]) + np.array(pale) * ridge[..., None]
    c = c * (1 + 0.22 * big + 0.30 * fine)[..., None]
    return np.clip(c, 0.02, 1), slopes(1.3 * ridge + 0.25 * fine, 1.6)


def atlas(name, seed, strip):
    fresh()
    k, o = KINDS[name], Mesh(col=3)
    for q in range(4):
        sprig(o, seed + q, (q % 2 - 0.5) * k["card"], (0.5 - q // 2) * k["card"], k)
    ob = o.object("sprigs")
    print(name, "triangles modelled", len(ob.data.polygons))
    side = PX * 7 // 8
    glow(ob, shaded("col", 0.12, 0.75))
    tone = shoot(side, side, 2 * k["card"], 24)
    glow(ob, facing)
    way = shoot(side, side, 2 * k["card"], 8)
    img, nor = np.zeros((PX, PX, 4)), np.zeros((PX, PX, 4))
    nor[...] = (0.5, 0.5, 1, 1)
    img[:side, :side], nor[:side, :side] = tone, way
    img, nor = bleed(img), bleed(nor)
    img[:, side:, :3], img[:, side:, 3] = strip[0], 1
    nor[:, side:, :3], nor[:, side:, 3] = strip[1], 1
    save(img, f"{name}.webp", 84)
    save(nor, f"{name}-facing.webp", 78, alpha=False)


if __name__ == "__main__":
    for name in sys.argv[1:] or KINDS:
        atlas(name, *((200, bark(21, (0.20, 0.175, 0.15), (0.47, 0.44, 0.40), 10)) if name == "oak" else (300, bark(41, (0.26, 0.225, 0.19), (0.50, 0.455, 0.40), 8))))
