"""Siding, roofing and stone for any wall or roof: each modelled board by board, photographed flat, and made to repeat
every 2 m. Six squares in one strip: lap siding, logs, board and batten, shingles, metal roofing, stone. Red is how
light it is (half is average, the app supplies the colour); green and blue are which way the surface leans."""
import math

import numpy as np

from kit import Mesh, facing, fresh, glow, noise, save, shaded, shoot

PX, L = 512, 2.0


def box(o, x0, x1, y0, y1, z0, z1, tone, tip=(0, 0), bevel=0.004, twist=0.0):
    """A block seen from above, edges softened. `tip` raises its top along x and y."""
    b = min(bevel, (x1 - x0) / 3, (y1 - y0) / 3)
    xs, ys = np.array([x0, x0 + b, x1 - b, x1]), np.array([y0, y0 + b, y1 - b, y1])
    v = []
    for j, y in enumerate(ys):
        for i, x in enumerate(xs):
            edge = i in (0, 3) or j in (0, 3)
            top = z1 + tip[0] * ((x - x0) / (x1 - x0) - 0.5) + tip[1] * ((y - y0) / (y1 - y0) - 0.5)
            v.append((x, y, top - (b * 0.8 if edge else 0)))
    for y, x in ((y0, x0), (y0, x1), (y1, x1), (y1, x0)):
        v.append((x, y, z0))
    f = []
    for j in range(3):
        for i in range(3):
            a = j * 4 + i
            f += [(a, a + 1, a + 5), (a, a + 5, a + 4)]
    for a, b_, c, d in ((0, 3, 17, 16), (3, 15, 18, 17), (15, 12, 19, 18), (12, 0, 16, 19)):
        f += [(a, c, b_), (a, d, c)]
    o.add(v, f, col=(tone, tone, tone))


def everywhere(f):
    """Draw a thing and its copies one repeat over, so the square joins up with itself."""
    for dx in (-L, 0, L):
        for dy in (-L, 0, L):
            f(dx, dy)


def lap(o, rng):
    n = 11
    for k in range(n):
        cuts, h = np.sort(rng.uniform(0, L, 1)), L / n
        tone = 0.5 + rng.uniform(-0.05, 0.05)
        everywhere(lambda dx, dy: box(o, cuts[0] + dx - L / 2, cuts[0] + dx + L / 2 - 0.002, k * h + dy - L / 2, (k + 1) * h + dy - L / 2 + 0.01, 0, 0.012 + 0.0, tone, (0, -0.016), 0.002))


def logs(o, rng):
    n = 8
    r = L / n / 2
    for k in range(n):
        tone, y = 0.5 + rng.uniform(-0.08, 0.08), (k + 0.5) * 2 * r - L / 2
        for dy in (-L, 0, L):
            v, f, m = [], [], 11
            for i, x in enumerate((-1.5 * L, 1.5 * L)):
                for q in range(m):
                    a = math.pi * q / (m - 1)
                    v.append((x, y + dy + math.cos(a) * r * 0.985, math.sin(a) * r * 0.9))
            for q in range(m - 1):
                f += [(q, m + q, q + 1), (q + 1, m + q, m + q + 1)]
            o.add(v, [t[::-1] for t in f], col=(tone,) * 3)
    box(o, -2 * L, 2 * L, -2 * L, 2 * L, -0.1, 0.03, 0.62)


def batten(o, rng):
    n = 7
    for k in range(n):
        w, tone = L / n, 0.5 + rng.uniform(-0.05, 0.05)
        everywhere(lambda dx, dy: (box(o, k * w + dx - L / 2, (k + 1) * w + dx - L / 2, dy - L / 2, dy + L / 2, 0, 0.0, tone, bevel=0), box(o, k * w + dx - L / 2 - 0.025, k * w + dx - L / 2 + 0.025, dy - L / 2, dy + L / 2, 0, 0.022, tone * 1.05, bevel=0.003)) if dy == 0 or True else None)


def shingles(o, rng):
    n = 14
    h = L / n
    for k in range(n):
        x = rng.uniform(0, 0.3)
        end, row = x + L, []
        while x < end - 0.12:
            w = min(rng.uniform(0.16, 0.36), end - x)
            if end - x - w < 0.12:
                w = end - x
            row.append((x, w, 0.5 * rng.choice([0.72, 0.86, 1.0, 1.0, 1.12, 1.25]), rng.choice([0, 0, 0.006]), rng.uniform(-0.004, 0.004)))
            x += w
        for x, w, tone, up, jag in row:
            # The lower edge is the thick one: it lies on the row below.
            everywhere(lambda dx, dy: box(o, x + dx - L / 2 + 0.002, x + w + dx - L / 2 - 0.002, k * h + dy - L / 2 + jag, (k + 1.2) * h + dy - L / 2, -0.01, 0.010 + up, tone, (0, -0.020), 0.002))


def metal(o, rng):
    n = 5
    w = L / n
    for k in range(n):
        tone = 0.5 + rng.uniform(-0.02, 0.02)
        everywhere(lambda dx, dy: (box(o, k * w + dx - L / 2, (k + 1) * w + dx - L / 2, dy - L / 2, dy + L / 2, -0.01, 0, tone, bevel=0), box(o, k * w + dx - L / 2 - 0.011, k * w + dx - L / 2 + 0.011, dy - L / 2, dy + L / 2, 0, 0.034, tone * 1.1, bevel=0.006), box(o, (k + 0.5) * w + dx - L / 2 - 0.02, (k + 0.5) * w + dx - L / 2 + 0.02, dy - L / 2, dy + L / 2, 0, 0.003, tone, bevel=0.003)))


def stone(o, rng):
    y, rows = 0.0, []
    while y < L - 0.07:
        h = min(rng.uniform(0.10, 0.26), L - y)
        if L - y - h < 0.09:
            h = L - y
        rows.append((y, h))
        y += h
    for y, h in rows:
        x = rng.uniform(0, 0.4)
        end = x + L
        while x < end - 0.1:
            w = min(h * rng.uniform(0.9, 2.6), end - x)
            if end - x - w < 0.12:
                w = end - x
            parts = [(y, h)] if h < 0.19 or rng.random() < 0.5 else [(y, h * 0.45), (y + h * 0.45, h * 0.55)]
            for yy, hh in parts:
                tone, z, tip = 0.5 * rng.uniform(0.62, 1.4), rng.uniform(0.02, 0.06), rng.uniform(-0.02, 0.02, 2)
                everywhere(lambda dx, dy: box(o, x + dx - L / 2 + 0.007, x + w + dx - L / 2 - 0.007, yy + dy - L / 2 + 0.007, yy + hh + dy - L / 2 - 0.007, -0.02, z, tone, tip, 0.018))
            x += w
    box(o, -2 * L, 2 * L, -2 * L, 2 * L, -0.1, 0.0, 0.42)


#        build     shade reach, grain (down, across, strength), grain lean
KINDS = [(lap, 0.05, (60, 5, 0.10)), (logs, 0.16, (70, 4, 0.16)), (batten, 0.04, (5, 70, 0.11)), (shingles, 0.03, (150, 150, 0.16)), (metal, 0.04, (4, 6, 0.04)), (stone, 0.05, (40, 40, 0.18))]

if __name__ == "__main__":
    strip = []
    for k, (build, reach, (gy, gx, much)) in enumerate(KINDS):
        fresh()
        o = Mesh(col=3)
        build(o, np.random.default_rng(40 + k))
        ob = o.object("wall")
        glow(ob, shaded("col", reach, 0.85, (1, 1, 1)))
        tone = shoot(PX, PX, L, 40)[..., 0]
        glow(ob, facing)
        way = shoot(PX, PX, L, 16)
        grain = noise((PX, PX), (gy, gx), 70 + k, 4, 0.6)
        tone = np.clip(tone * (1 + much * 1.6 * grain), 0, 1)
        dx, dy = (np.roll(grain, -1, 1) - np.roll(grain, 1, 1)) * much, (np.roll(grain, -1, 0) - np.roll(grain, 1, 0)) * much
        strip.append(np.stack([tone, np.clip(way[..., 0] - dx, 0, 1), np.clip(way[..., 1] + dy, 0, 1)], -1))
        print(build.__name__, "average", round(float(tone.mean()), 3))
    save(np.concatenate(strip), "surfaces.webp", 90, alpha=False)
