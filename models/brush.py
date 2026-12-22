"""What grows between the trees: big sagebrush, a leafy shrub like snowberry or knee-high oak, and bunchgrass. Two of each
shrub and grass, near and mid-distance, and one picture they all share, in the same channels as the tree pictures: red is
light, green is 1 for leaf and 0 for stem, blue is a number for a little colour change.

The picture is 4 by 4 squares. From the top: three sprigs of sage and a whole plant; three sprigs of the leafy shrub and a
whole plant; three tufts of grass and another sage; two thin tufts, another leafy shrub, and a patch of bark."""
import math

import numpy as np

from aspen_leaves import basis
from kit import Mesh, bleed, facing, fresh, glow, noise, save, shaded, shoot, tube
from plant import UP, Tree, export, extent, finish, unit

PX, CELL = 2048, 0.25
box = lambda k: (CELL * (k % 4), 1 - CELL * (k // 4 + 1), CELL, CELL)
SAGE, LEAFY = dict(high=0.95, wide=0.58, sprig=0.34), dict(high=0.95, wide=0.62, sprig=0.40)


def blade(o, foot, along, face, long, wide, col, curl=0.0, tip=0.0):
    """A small leaf: four triangles down a fold, blunt at the tip if asked."""
    B = basis(unit(along), unit(face))
    v = np.array([(0, 0, 0), (-0.5, 0.55, 0.12), (0, 0.55, 0), (0.5, 0.55, 0.12), (-0.5 * tip, 1, 0.1 + curl), (0, 1 + 0.1 * tip, curl), (0.5 * tip, 1, 0.1 + curl)]) * (wide, long, wide)
    o.add(v @ B + foot, [(0, 2, 1), (0, 3, 2), (1, 2, 4), (2, 5, 4), (2, 3, 5), (3, 6, 5)], col=col)


def sage_sprig(rng):
    """An upright spray: thin grey twigs crowded with little wedge leaves, bunched toward the ends."""
    o, L = Mesh(col=3), SAGE["sprig"]
    def twig(p, d, long, r, depth):
        n, path = 6, [p]
        for _ in range(n):
            d = unit(d + rng.normal(0, 0.10, 3) + (0, 0.05, 0))
            path.append(path[-1] + d * long / n)
        path = np.array(path)
        v, f, _, _ = tube(path, np.linspace(r, r * 0.4, n + 1), 4)
        o.add(v, f, col=(rng.uniform(0.4, 0.55), 0, 0.5))
        for q in range((9, 6)[1 - depth] if depth else 0):
            t = 0.12 + 0.8 * (q + rng.random()) / 9
            a = (1 if q % 2 else -1) * rng.uniform(0.35, 0.8)
            twig(path[int(t * n)], unit(np.array([math.sin(a), math.cos(a), rng.uniform(-0.45, 0.45)])), long * (0.62 - 0.3 * t) * rng.uniform(0.8, 1.2), r * 0.5, depth - 1)
        for q in range(int(long / L * 95)):
            t = rng.random() ** 0.6
            i = min(n - 1, int(t * n))
            at = path[i] + (path[i + 1] - path[i]) * (t * n - i)
            a = rng.uniform(0, 6.28)
            out = unit(np.array([math.cos(a), 0.8 + 0.5 * rng.random(), math.sin(a)]))
            c = (rng.uniform(0.5, 0.98), 1, rng.random())
            blade(o, at, out, rng.normal(0, 0.5, 3) + (0, 0, 1), rng.uniform(0.018, 0.032), rng.uniform(0.006, 0.010), c, rng.uniform(-0.2, 0.3), 0.9)
    twig(np.zeros(3), np.array([0, 1.0, 0]), L * 0.88, 0.0032, 1)
    return o.arrays()


def leafy_sprig(rng):
    """An arching spray of oval leaves in pairs."""
    o, L = Mesh(col=3), LEAFY["sprig"]
    def twig(p, d, long, r, depth):
        n, path = 6, [p]
        for _ in range(n):
            d = unit(d + rng.normal(0, 0.09, 3) + (0, 0.02, 0))
            path.append(path[-1] + d * long / n)
        path = np.array(path)
        v, f, _, _ = tube(path, np.linspace(r, r * 0.4, n + 1), 4)
        o.add(v, f, col=(rng.uniform(0.3, 0.42), 0, 0.5))
        for q in range(8 if depth else 0):
            t = 0.15 + 0.78 * (q + rng.random() * 0.6) / 8
            a = (1 if q % 2 else -1) * rng.uniform(0.6, 1.05)
            twig(path[int(t * n)], unit(np.array([math.sin(a), math.cos(a), rng.uniform(-0.4, 0.4)])), long * (0.62 - 0.35 * t) * rng.uniform(0.85, 1.2), r * 0.55, depth - 1)
        for q in range(9 if depth else 6):
            t = 0.2 + 0.8 * (q + 0.5 * rng.random()) / (9 if depth else 6)
            i = min(n - 1, int(t * n))
            a = rng.uniform(0, 3.14)
            for s in (0, math.pi):
                out = unit(np.array([math.cos(a + s), 0.45, 0.5 * math.sin(a + s)]))
                B, long, wide = basis(out, unit(rng.normal(0, 0.45, 3) + (0, 0, 1))), rng.uniform(0.028, 0.046), rng.uniform(0.55, 0.72)
                k = np.linspace(0, math.pi, 8)
                y, x, up = 0.5 - 0.5 * np.cos(k), 0.5 * wide * np.sin(k), rng.uniform(0.05, 0.4)
                v = np.concatenate([np.stack([g * x, y, x * up], 1) for g in (1, 0, -1)]) * long
                f = [t3 for j in range(7) for t3 in ((j, j + 1, 9 + j), (j, 9 + j, 8 + j), (16 + j, 9 + j, 17 + j), (16 + j, 8 + j, 9 + j))]
                c, light = np.ones((24, 3)), rng.uniform(0.45, 0.9)
                c[:, 0], c[:, 2] = light, rng.random()
                c[8:16, 0] = min(1, light * 1.18)
                o.add(v @ B + path[i + 1] + out * 0.006, f, col=c)
    twig(np.zeros(3), np.array([0, 1.0, 0]), L * 0.9, 0.0034, 1)
    return o.arrays()


def tuft(rng, many, tall, heads):
    """Bunchgrass from the side: blades from one foot, bending over with length, a few seed stalks above."""
    o = Mesh(col=3)
    for q in range(many + heads):
        head = q >= many
        a, lean = rng.uniform(0, 6.28), abs(rng.normal(0, 0.30)) * (0.6 if head else 1)
        long = tall * (rng.uniform(0.92, 1.02) if head else rng.uniform(0.4, 0.86))
        foot, out = np.array([rng.normal(0, 0.035), 0, rng.normal(0, 0.03)]), np.array([math.cos(a), 0, math.sin(a)])
        n, droop = 7, rng.uniform(0.1, 1.0) * (0.35 if head else 1)
        p, pts = foot.copy(), [foot.copy()]
        for j in range(n):
            b = lean + droop * ((j + 1) / n) ** 2
            p = p + (out * math.sin(b) + np.array([0, math.cos(b), 0])) * long / n
            pts.append(p.copy())
        pts = np.array(pts)
        light, own, w = rng.uniform(0.45, 0.95), rng.random(), 0.0022 if head else rng.uniform(0.0028, 0.0048)
        side = unit(np.cross(out, (0, 1, 0)) * rng.uniform(0.5, 1) + out * rng.uniform(-0.8, 0.8))
        ws = w * np.append(np.linspace(1, 0.45, n), 0.05)
        v = np.concatenate([pts - side * ws[:, None], pts + side * ws[:, None]])
        c = np.ones((len(v), 3))
        c[:, 0], c[:, 2] = np.tile(light * np.linspace(0.62, 1.05, n + 1), 2), own
        o.add(v, [t for j in range(n) for t in ((j, n + 1 + j, n + 2 + j), (j, n + 2 + j, j + 1))], col=np.clip(c, 0, 1))
        if head:
            for g in range(16):
                t = 0.72 + 0.28 * g / 16
                i = min(n - 1, int(t * n))
                at = pts[i] + (pts[i + 1] - pts[i]) * (t * n - i)
                blade(o, at, unit(pts[i + 1] - pts[i]) + side * (0.35 if g % 2 else -0.35), (0, 0, 1), 0.021, 0.0042, (rng.uniform(0.6, 1), 1, 0.9))
    return o.arrays()


def shrub(k, seed, near):
    """Stems from the root, and a sprig for every tip: (paths, sprigs as foot, direction, facing, size, which)."""
    rng, H, R = np.random.default_rng(seed), k["high"], k["wide"]
    stems, sprigs = [], []
    for s in range(9):
        a = 2.39996 * s + rng.normal(0, 0.3)
        out = np.array([math.cos(a), math.sin(a), 0]) * (0.25 + 0.75 * (s / 8) ** 0.6)
        tall = H * rng.uniform(0.62, 0.8) * (1 - 0.28 * (s / 8))
        path = [np.array([0, 0, -0.05]) + out * 0.03]
        for j in range(1, 5):
            t = j / 4
            path.append(np.array([0, 0, tall * t ** 0.9]) + out * R * 0.78 * t ** 0.8 + rng.normal(0, 0.02, 3))
        path = np.array(path)
        stems.append(path)
        many = 6
        for q in range(many):
            t = 0.14 + 0.86 * q / (many - 1)
            i = min(3, int(t * 4))
            at = path[i] + (path[i + 1] - path[i]) * (t * 4 - i)
            b = a + rng.normal(0, 1.1)
            d = unit(np.array([math.cos(b), math.sin(b), 0]) * rng.uniform(0.35, 1.0) + UP * rng.uniform(0.5, 1.2))
            face = unit(np.cross(d, unit(rng.normal(size=3))) + 0.3 * out)
            sprigs.append((at - d * 0.05, d, unit(face - d * (face @ d)), k["sprig"] * rng.uniform(0.85, 1.2), int(rng.integers(3))))
    return stems, sprigs


def whole(k, seed, made):
    """The plant from the side with every leaf in place, for the picture seen from further off. Height runs along y."""
    stems, sprigs = shrub(k, seed, True)
    o = Mesh(col=3)
    for path in stems:
        v, f, _, _ = tube(path, np.linspace(0.008, 0.003, len(path)), 5)
        o.add(v, f, col=(0.4, 0, 0.5))
    for foot, d, face, size, which in sprigs:
        v, f, x = made[which]
        o.add(v * (size / k["sprig"]) @ basis(d, face) + foot, f, col=x["col"])
    v, f, x = o.arrays()
    v[:, 2] = np.maximum(v[:, 2], 0)
    low = np.clip(0.55 + 0.5 * v[:, 2] / k["high"], 0.4, 1)  # darker underneath
    return v[:, [0, 2, 1]] * (1, 1, -1), f, {"col": x["col"] * np.stack([low, np.ones(len(v)), np.ones(len(v))], 1)}


def tufts():
    return [tuft(np.random.default_rng(50 + k), m, t, h) for k, (m, t, h) in enumerate(((190, 0.62, 9), (150, 0.55, 5), (220, 0.58, 14), (70, 0.60, 8), (55, 0.45, 3)))]


def picture():
    rng = np.random.default_rng(7)
    sages, leafys = [sage_sprig(rng) for _ in range(3)], [leafy_sprig(rng) for _ in range(3)]
    grass = tufts()
    # What goes in each square, and how many metres across the square is.
    put = {k: (sages[k], SAGE["sprig"] * 1.04) for k in range(3)} | {4 + k: (leafys[k], LEAFY["sprig"] * 1.04) for k in range(3)}
    put |= {8 + k: (grass[k], 0.66) for k in range(3)} | {12: (grass[3], 0.66), 13: (grass[4], 0.66)}
    put |= {3: (whole(SAGE, 1, sages), 2.3 * SAGE["wide"]), 11: (whole(SAGE, 2, sages), 2.3 * SAGE["wide"]), 7: (whole(LEAFY, 3, leafys), 2.3 * LEAFY["wide"]), 14: (whole(LEAFY, 4, leafys), 2.3 * LEAFY["wide"])}
    o = Mesh(col=3)
    for k, ((v, f, x), across) in put.items():
        o.add(v / across + (k % 4 - 1.5, 1.5 - k // 4 - 0.49, 0), f, col=x["col"])
    ob = o.object("brush")
    print("triangles modelled", len(ob.data.polygons))
    glow(ob, shaded("col", 0.10, 0.7))
    img = shoot(PX, PX, 4, 24)
    glow(ob, facing)
    nor = shoot(PX, PX, 4, 8)
    # Nothing may reach into the square next door.
    edge = np.ones(PX // 4)
    edge[:4] = edge[-4:] = 0
    edge = np.tile(edge, 4)
    img[..., 3] *= edge[None] * edge[:, None]
    img, nor = bleed(img), bleed(nor)
    s, r = slice(3 * PX // 4, PX), noise((PX // 4, PX // 4), (6, 24), 3)
    img[s, s] = np.stack([0.55 + 0.3 * r, np.zeros_like(r), np.full_like(r, 0.5), np.ones_like(r)], -1)
    nor[s, s] = (0.5, 0.5, 1, 1)
    save(img, "brush.webp", 84)
    save(nor, "brush-facing.webp", 78, alpha=False)


def near_shrub(k, seed, first):
    t, (stems, sprigs) = Tree(), shrub(k, seed, True)
    x, y, w, _ = box(15)
    for path in stems:
        t.wood(path, np.linspace(0.008, 0.003, len(path)), 3, (x + 0.02, x + w - 0.02), k["high"], 0.9)
        t.uv[-1][:, 1] = y + 0.02 + 0.2 * t.uv[-1][:, 1]
    rng = np.random.default_rng(seed)
    for foot, d, face, size, which in sprigs:
        t.card(foot, d, face, size, size, box(first + which), (rng.uniform(0, 0.2), rng.uniform(0, 0.15)), (1, 1), rng.uniform(0.85, 1.1), rng.random() < 0.5)
    return t


def crossed(wide, tall, cells, cards, lean, seed):
    """Upright pictures crossing at the foot."""
    t, rng = Tree(), np.random.default_rng(seed)
    for q in range(cards):
        a = math.pi * q / cards + rng.normal(0, 0.12)
        side, tip = np.array([math.cos(a), math.sin(a), 0]), rng.uniform(-lean, lean)
        out = np.array([-side[1], side[0], 0])
        d = unit(UP + out * tip)
        t.card(out * rng.uniform(-0.05, 0.05) * wide, d, np.cross(side, d), wide / 0.93, tall / 0.98, box(cells[q % len(cells)]), (0.0, 0.0), (1, 1), 1.0, rng.random() < 0.5)
    return t


if __name__ == "__main__":
    fresh()
    picture()
    fresh()
    by = lambda H, R: lambda v, n: unit_rows(np.concatenate([v[:, :2] / R * 0.8, 0.55 + 0.5 * v[:, 2:3] / H], 1) + 0.35 * n * np.sign(n[:, 2:3] + 0.1))
    unit_rows = lambda d: d / np.linalg.norm(d, axis=1, keepdims=True)
    for name, k, first, wholes, seeds in (("sage", SAGE, 0, (3, 11), (1, 2)), ("leafy", LEAFY, 4, (7, 14), (3, 4))):
        for q, seed in enumerate(seeds):
            H, R, near = k["high"], k["wide"], near_shrub(k, seed, first)
            size = extent(near)
            finish(near, f"{name}{q}-near", by(H, R), 0.55, None, 0.4, size)
            across = 2.3 * R
            finish(crossed(across, across, (wholes[q],), 3, 0.08, seed), f"{name}{q}-mid", by(H, R), 0.8, None, 0.75, size)
    for q, cells in enumerate(((8, 9, 10, 12), (12, 13, 9))):
        H, R = 0.62, 0.30
        finish(crossed(0.66, 0.66, cells, 6, 0.35, 30 + q), f"grass{q}-near", by(H, R), 0.8, None, 0.7, (H, R))
        finish(crossed(0.66, 0.66, cells[:2], 2, 0.1, 40 + q), f"grass{q}-mid", by(H, R), 0.8, None, 0.7, (H, R))
    export("brush.glb")
