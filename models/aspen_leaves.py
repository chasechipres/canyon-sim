"""Quaking aspen: four leafy sprigs modelled leaf by leaf and photographed flat, and a whole trunk of bark.

The picture's channels: on leaves, red is how light it is, green is 1 for leaf and 0 for twig, blue is a number of the
leaf's own for a little colour change. On the bark strip (the right eighth) red, green and blue are the real colour."""
import math
import sys

import numpy as np

from kit import Mesh, bleed, facing, fresh, glow, noise, save, shaded, shoot, slopes, tube

PX = 2048
CARD = 1.12  # metres across one sprig's square


def leaf(rng):
    """One aspen leaf, 1 long: nearly round with a short tip, small teeth, folded a little along the middle."""
    n = 18
    pts, mid = [], []
    for k in range(n + 1):
        a = math.pi * k / n
        y = 0.5 - 0.5 * math.cos(a)
        x = 0.52 * math.sin(a) ** 0.8 * (1 - 0.32 * y) * (1 + 0.05 * (k % 2))
        if k >= n - 1:
            y += 0.05 * (k - n + 2)
        pts.append((x, y))
        mid.append((0, y))
    fold, cup = rng.uniform(0.08, 0.35), rng.uniform(-0.25, 0.2)
    v = [(x, y, abs(x) * fold + cup * (y - 0.5) ** 2) for x, y in pts] + [(0, y, cup * (y - 0.5) ** 2) for _, y in mid] + [(-x, y, abs(x) * fold + cup * (y - 0.5) ** 2) for x, y in pts]
    f, m = [], n + 1
    for k in range(n):
        f += [(k, k + 1, m + k + 1), (k, m + k + 1, m + k), (2 * m + k, m + k + 1, 2 * m + k + 1), (2 * m + k, m + k, m + k + 1)]
    vein = np.array([0.0] * m + [1.0] * m + [0.0] * m)
    return np.array(v), np.array(f), vein


def basis(along, up):
    z = up - along * (up @ along)
    z /= np.linalg.norm(z)
    return np.stack([np.cross(along, z), along, z])


def sprig(o, seed, x0, y0, count):
    rng = np.random.default_rng(seed)
    unit = lambda v: v / np.linalg.norm(v)

    def grow(start, way, long, thick, depth):
        n = 8
        p, path, d = np.array(start, float), [np.array(start, float)], np.array(way, float)
        for _ in range(n):
            d = unit(d + rng.normal(0, 0.06, 3) * (1, 1, 0.6) + (-0.05 * d[0] if depth == 2 else 0, 0.03, 0))
            p = p + d * long / n
            path.append(p.copy())
        path = np.array(path)
        v, f, _, _ = tube(path, np.linspace(thick, thick * 0.35, n + 1), 5)
        o.add(v, f, col=(0.36 + 0.1 * rng.random(), 0.0, 0.5))
        if depth:
            kids = 11 if depth == 2 else 4
            for k in range(kids):
                t = 0.14 + 0.82 * (k + rng.random() * 0.6) / kids
                at = path[min(n, int(t * n))]
                side = 1 if k % 2 else -1
                a = side * rng.uniform(0.65, 1.15)
                w = np.array([d0 := math.sin(a), math.cos(a), rng.uniform(-0.35, 0.4)])
                grow(at, unit(w + 0.3 * way * abs(d0)), long * (0.62 if depth == 2 else 0.5) * (1.12 - 0.72 * t) * rng.uniform(0.8, 1.2), thick * 0.55, depth - 1)
        # Leaves sit in loose bunches on long flat stalks, so each hangs its own way.
        spots = {2: 9, 1: 8, 0: 6}[depth]
        for k in range(spots):
            t = 0.25 + 0.75 * (k + rng.random()) / spots
            at = path[min(n, int(round(t * n)))]
            for _ in range(rng.integers(1, 3)):
                a = rng.uniform(0, 2 * math.pi)
                stalk = unit(np.array([math.cos(a), math.sin(a) + 0.15, rng.uniform(-0.2, 0.7)])) * rng.uniform(0.022, 0.05)
                foot = at + stalk
                v, f, _, _ = tube(np.array([at, at + stalk * 0.6 + (0, 0, 0.004), foot]), [0.0009] * 3, 3)
                o.add(v, f, col=(0.62, 0.7, 0.5))
                big = rng.uniform(0.036, 0.062)
                along = unit(stalk + rng.normal(0, 0.016, 3))
                up = unit(np.array([rng.normal(0, 0.55), rng.normal(0, 0.55), 1.0]))
                v, f, vein = leaf(rng)
                B = basis(along, up)
                light = rng.uniform(0.5, 0.92)
                col = np.stack([light * (1 + 0.16 * vein), np.ones(len(v)), np.full(len(v), rng.random())], 1)
                o.add(v * big @ B + foot, f, col=np.clip(col, 0, 1))

    grow((x0, y0 - 0.54, 0), np.array([rng.uniform(-0.05, 0.05), 1.0, 0]), 0.90, 0.007, 2)


def bark(h=PX, w=256):
    """A whole trunk, foot at the bottom: dark and furrowed low down, then cream with black eyes where branches fell."""
    rng = np.random.default_rng(5)
    y = (np.arange(h)[::-1, None] + 0.5) / h  # 0 at the foot
    big, fine = noise((h, w), (20, 3), 1, 5), noise((h, w), (300, 14), 2, 3)
    streak = noise((h, w), (420, 5), 3, 2)
    base = np.stack([0.70 + 0.09 * big, 0.68 + 0.085 * big, 0.585 + 0.10 * big], -1) + 0.05 * fine[..., None]
    base += np.stack([-0.025 * np.ones_like(big), 0.0 * np.ones_like(big), -0.045 * np.ones_like(big)], -1) * (noise((h, w), (9, 2), 4) > 0)[..., None]
    lump = 0.15 * big + 0.05 * fine
    # Thin level lines round the trunk.
    lines = np.clip((streak - 0.34) * 5, 0, 1) * np.clip(noise((h, w), (60, 8), 6, 2) * 3 + 0.4, 0, 1)
    base *= 1 - 0.42 * lines[..., None]
    lump -= 0.25 * lines
    yy, xx = np.mgrid[0:h, 0:w]
    for _ in range(46):
        cy, cx = h * (1 - rng.uniform(0.1, 0.98)), rng.uniform(0, w)
        s = rng.uniform(5, 15)
        dx, dy = (xx - cx + w / 2) % w - w / 2, yy - cy
        eye = np.exp(-(((dx / (s * 1.35)) ** 2 + (dy / (s * 0.72)) ** 2) ** 1.6))
        brow = np.exp(-(((dy + s * 0.95 - (np.abs(dx) ** 1.35) * 0.10) / (s * 0.24)) ** 2)) * np.exp(-((dx / (s * 2.6)) ** 4))
        mark = np.clip(eye * (1.05 + 0.5 * big) + 0.85 * brow * (0.8 + 0.6 * fine), 0, 1)
        base = base * (1 - mark[..., None]) + np.array([0.06, 0.055, 0.05]) * mark[..., None]
        lump += 0.6 * eye - 0.5 * np.exp(-(((dx / (s * 0.7)) ** 2 + (dy / (s * 0.35)) ** 2)))
    ridge = 1 - np.abs(noise((h, w), (34, 12), 8, 4)) * 2.6
    low = np.clip((0.15 + 0.07 * noise((h, w), (12, 4), 9) - y) / 0.09, 0, 1)
    rough = np.stack([0.20 + 0.15 * ridge, 0.18 + 0.14 * ridge, 0.15 + 0.12 * ridge], -1)
    base = base * (1 - low[..., None]) + rough * low[..., None]
    lump = lump * (1 - low) + 1.6 * ridge * low
    return np.clip(base, 0.02, 1), slopes(lump, 1.6)


if __name__ == "__main__":
    fresh()
    o = Mesh(col=3)
    for k in range(4):
        sprig(o, 100 + k, (k % 2 - 0.5) * CARD, (0.5 - k // 2) * CARD, 1)
    ob = o.object("sprigs")
    print("triangles modelled", len(ob.data.polygons))
    side = PX * 7 // 8
    glow(ob, shaded("col", 0.14, 0.75))
    tone = shoot(side, side, 2 * CARD, 40)
    glow(ob, facing)
    way = shoot(side, side, 2 * CARD, 12)
    b, bn = bark()
    img, nor = np.zeros((PX, PX, 4)), np.zeros((PX, PX, 4))
    nor[...] = (0.5, 0.5, 1, 1)
    img[:side, :side], nor[:side, :side] = tone, way
    img = bleed(img)
    nor = bleed(nor)
    img[:, side:, :3], img[:, side:, 3] = b, 1
    nor[:, side:, :3], nor[:, side:, 3] = bn, 1
    save(img, "aspen.webp", 86)
    save(nor, "aspen-facing.webp", 80, alpha=False)
