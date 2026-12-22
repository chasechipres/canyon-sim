"""Douglas-fir: three boughs and a treetop modelled needle by needle and photographed flat, and a trunk of bark.
Channels as in aspen_leaves.py."""
import math

import numpy as np

from kit import Mesh, bleed, facing, fresh, glow, noise, save, shaded, shoot, slopes, tube

PX = 2048
CARD = 2.0  # metres across one bough's square
unit = lambda v: v / np.linalg.norm(v)


def needles(o, path, rng, light, young, dense=800, long=0.033, thin=0.0025):
    """Needles all round a twig, sweeping forward, lighter where they're this year's."""
    path = np.asarray(path)
    seg = np.diff(path, axis=0)
    ln = np.linalg.norm(seg, axis=1)
    n = int(ln.sum() * dense)
    if n < 2:
        return
    s = np.sort(rng.random(n)) * ln.sum()
    i = np.clip(np.searchsorted(np.cumsum(ln), s), 0, len(ln) - 1)
    t = (s - np.concatenate([[0], np.cumsum(ln)])[i]) / ln[i]
    at, d = path[i] + seg[i] * t[:, None], seg[i] / ln[i][:, None]
    a = rng.random(n) * 2 * math.pi
    side = np.cross(d, (0, 0, 1.0))
    side /= np.linalg.norm(side, axis=1, keepdims=True) + 1e-9
    other = np.cross(side, d)
    out = side * np.cos(a)[:, None] + other * (np.sin(a) * 0.75 + 0.2)[:, None]
    way = out * 0.82 + d * rng.uniform(0.35, 0.85, n)[:, None]
    way /= np.linalg.norm(way, axis=1, keepdims=True)
    size = long * rng.uniform(0.7, 1.1, n)[:, None]
    flat = np.cross(way, (0, 0, 1.0))
    flat /= np.linalg.norm(flat, axis=1, keepdims=True) + 1e-9
    w = flat * thin / 2
    v = np.stack([at - w, at + w, at + way * size * 0.8 + w, at + way * size * 0.8 - w, at + way * size], 1).reshape(-1, 3)
    k = np.arange(n)[:, None] * 5
    f = np.concatenate([k + (0, 1, 2), k + (0, 2, 3), k + (3, 2, 4)])
    tone = light * rng.uniform(0.75, 1.15, n) * (0.8 + 0.35 * (out[:, 2] > 0)) * (1 + young * (s / ln.sum()) ** 2)
    col = np.stack([tone, np.ones(n), np.clip(0.25 + 0.6 * young * (s / ln.sum()) + rng.normal(0, 0.12, n), 0, 1)], 1)
    o.add(v, f, col=np.clip(np.repeat(col, 5, 0), 0, 1))


def twig(o, start, way, long, thick, rng, light, wander=0.05, droop=0.0, steps=6, young=0.5):
    p, d, path = np.array(start, float), unit(np.array(way, float)), [np.array(start, float)]
    for _ in range(steps):
        d = unit(d + rng.normal(0, wander, 3) * (1, 1, 0.5) - (0, 0, droop))
        p = p + d * long / steps
        path.append(p.copy())
    path = np.array(path)
    v, f, _, _ = tube(path, np.linspace(thick, max(0.0012, thick * 0.3), steps + 1), 4)
    o.add(v, f, col=(0.42, 0, 0.5))
    needles(o, path, rng, light, young)
    return path


def bough(o, seed, x0, y0, full):
    rng = np.random.default_rng(seed)
    long = 1.86
    main = twig(o, (x0, y0 - 0.95, 0), (rng.uniform(-0.04, 0.04), 1, 0), long, 0.013, rng, 0.42, 0.025, steps=14)
    n = int(18 * full)
    for k in range(n):
        t = 0.07 + 0.90 * (k + 0.5 * rng.random()) / n
        i = min(13, int(t * 14))
        at, d = main[i] + (main[i + 1] - main[i]) * (t * 14 - i), unit(main[i + 1] - main[i])
        s = 1 if k % 2 else -1
        a = s * math.radians(rng.uniform(44, 66) - 12 * t)
        w = np.array([d[0] * math.cos(a) + d[1] * math.sin(a), d[1] * math.cos(a) - d[0] * math.sin(a), rng.uniform(-0.12, 0.06)])
        reach = 0.80 * min(1, 0.45 + t * 2.6) * (1 - t) ** 0.72 * rng.uniform(0.5, 1.2) + 0.06
        light = rng.uniform(0.42, 0.62)
        sub = twig(o, at, w, reach, 0.0055, rng, light, 0.06, 0.012, 8)
        m = int(reach * 25)
        for q in range(m):
            u = 0.14 + 0.80 * (q + 0.6 * rng.random()) / max(1, m)
            j = min(7, int(u * 8))
            at2, d2 = sub[j] + (sub[j + 1] - sub[j]) * (u * 8 - j), unit(sub[j + 1] - sub[j])
            b = (1 if q % 2 else -1) * math.radians(rng.uniform(38, 62))
            w2 = np.array([d2[0] * math.cos(b) + d2[1] * math.sin(b), d2[1] * math.cos(b) - d2[0] * math.sin(b), rng.uniform(-0.3, 0.15)])
            twig(o, at2, w2, (0.045 + 0.13 * reach * (1 - u) ** 0.6) * rng.uniform(0.7, 1.3), 0.0022, rng, light * rng.uniform(0.85, 1.25), 0.08, 0.0, 3, 0.8)


def top(o, seed, x0, y0):
    """The leader seen from the side: short whorls angled up."""
    rng = np.random.default_rng(seed)
    main = twig(o, (x0, y0 - 0.95, 0), (0, 1, 0), 1.86, 0.016, rng, 0.5, 0.012, steps=14)
    for k in range(8):
        t = 0.02 + 0.115 * k
        for q in range(7):
            at = main[0] + (main[-1] - main[0]) * (t + rng.uniform(-0.015, 0.015))
            g = rng.uniform(0, 2 * math.pi)
            way = np.array([math.cos(g), 0.35 + 0.8 * t, math.sin(g)])
            long = (0.80 * (1 - t) ** 1.1 + 0.05) * rng.uniform(0.7, 1.05)
            light = rng.uniform(0.45, 0.65)
            sub = twig(o, at, way, long, 0.005, rng, light, 0.05, 0, 6, 0.7)
            for r in range(int(long * 20)):
                u = 0.2 + 0.75 * r / max(1, long * 20)
                j = min(5, int(u * 6))
                w = unit(sub[j + 1] - sub[j]) + rng.normal(0, 0.6, 3)
                twig(o, sub[j], w, 0.05 + 0.2 * long * (1 - u), 0.002, rng, light * rng.uniform(0.9, 1.2), 0.08, 0, 3, 0.8)


def bark(h=PX, w=256):
    rng = np.random.default_rng(5)
    warp = (noise((h, w), (26, 3), 1, 3) * 11).astype(int)
    ridge = noise((h, w), (52, 18), 2, 4)
    ridge = np.take_along_axis(ridge, (np.arange(w)[None] + warp) % w, 1)
    plate = np.clip(1 - np.abs(ridge) * 5.5, 0, 1)  # the cracks
    fine, big = noise((h, w), (260, 60), 3, 3), noise((h, w), (16, 3), 4, 3)
    crack = np.clip(plate * 1.25 - 0.1, 0, 1)
    top_ = np.stack([0.44 + 0.08 * big, 0.405 + 0.075 * big, 0.365 + 0.065 * big], -1) + 0.11 * fine[..., None]
    out = top_ * (1 - crack[..., None]) + np.array([0.13, 0.108, 0.093]) * crack[..., None]
    y = (np.arange(h)[::-1, None] + 0.5) / h
    grey = np.clip((y - 0.45) / 0.3, 0, 1)[..., None]  # smoother and greyer up high
    out = out * (1 - 0.5 * grey) + np.array([0.36, 0.34, 0.31]) * 0.5 * grey
    return np.clip(out, 0.02, 1), slopes((1 - crack) * 1.6 + 0.35 * fine, 1.4)


if __name__ == "__main__":
    fresh()
    o = Mesh(col=3)
    for k, full in enumerate((1.0, 1.12, 0.8)):
        bough(o, 200 + k, (k % 2 - 0.5) * CARD, (0.5 - k // 2) * CARD, full)
    top(o, 210, 0.5 * CARD, -0.5 * CARD)
    ob = o.object("boughs")
    print("triangles modelled", len(ob.data.polygons))
    side = PX * 7 // 8
    glow(ob, shaded("col", 0.10, 0.8))
    tone = shoot(side, side, 2 * CARD, 48)
    glow(ob, facing)
    way = shoot(side, side, 2 * CARD, 16)
    b, bn = bark()
    img, nor = np.zeros((PX, PX, 4)), np.zeros((PX, PX, 4))
    nor[...] = (0.5, 0.5, 1, 1)
    img[:side, :side], nor[:side, :side] = tone, way
    img, nor = bleed(img), bleed(nor)
    img[:, side:, :3], img[:, side:, 3] = b, 1
    nor[:, side:, :3], nor[:, side:, 3] = bn, 1
    save(img, "conifer.webp", 84)
    save(nor, "conifer-facing.webp", 76, alpha=False)
