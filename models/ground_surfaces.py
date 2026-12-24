"""What lies on the ground, 2 m square each and repeating at the edges: dry grass, green grass, bare dirt, gravel, rock,
leaf litter, asphalt and stony slope. Modelled piece by piece, blade by blade and stone by stone, then photographed from
straight above.

Saved as one tall picture, a square for each. Red is how light it is, averaging a half so the aerial photo keeps its own
colour when multiplied by it; green and blue are which way it leans, right and up. The app decides what goes where."""
import math

import bpy
import numpy as np

from kit import Mesh, facing, fresh, glow, noise, save, shaded, shoot

PX, ACROSS = 512, 2.0
LAYERS = ("dry", "green", "dirt", "gravel", "rock", "litter", "asphalt", "stony")


def spin(rng, n, tilt):
    """Random turns about the upright axis, then tipped over by about `tilt` radians."""
    a, b, c = rng.uniform(0, 2 * math.pi, n), rng.normal(0, 1, n) * tilt, rng.uniform(0, 2 * math.pi, n)
    z = np.zeros(n)
    turn = lambda t: np.stack([np.stack([np.cos(t), -np.sin(t), z], 1), np.stack([np.sin(t), np.cos(t), z], 1), np.stack([z, z, z + 1], 1)], 1)
    tip = np.stack([np.stack([z + 1, z, z], 1), np.stack([z, np.cos(b), -np.sin(b)], 1), np.stack([z, np.sin(b), np.cos(b)], 1)], 1)
    return turn(a) @ tip @ turn(c)


def scatter(o, shapes, rng, at, size, turns, light):
    """Copies of `shapes` (corners, triangles) at many spots, and again past each edge so the tile repeats."""
    n = len(at)
    which = rng.integers(len(shapes), size=n)
    for s, (v, f) in enumerate(shapes):
        k = np.where(which == s)[0]
        reach = np.abs(v).max() * size[k].max(axis=1)
        for dx in (-ACROSS, 0, ACROSS):
            for dy in (-ACROSS, 0, ACROSS):
                p = at[k] + (dx, dy, 0)
                near = (np.abs(p[:, :2]) < ACROSS / 2 + reach[:, None]).all(1)
                if not near.any():
                    continue
                i = k[near]
                w = np.einsum("nij,nvj->nvi", turns[i], v[None] * size[i][:, None]) + p[near][:, None]
                m, c = len(v), np.ones((len(i), len(v), 3))
                c[..., 0] = light[i][:, None]
                o.add(w.reshape(-1, 3), (f[None] + np.arange(len(i))[:, None, None] * m).reshape(-1, 3), col=np.clip(c.reshape(-1, 3), 0, 1))


def spots(rng, n, z=0.0):
    return np.column_stack([rng.uniform(-ACROSS / 2, ACROSS / 2, (n, 2)), np.broadcast_to(z, n)])


def stones(rng, many=6, rough=0.22, round_=1):
    """Lumps from a rounded box with its corners pushed about."""
    out = []
    for _ in range(many):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=round_ + 1, radius=1)
        ob = bpy.context.object
        v = np.array([tuple(p.co) for p in ob.data.vertices])
        f = np.array([tuple(p.vertices) for p in ob.data.polygons])
        bpy.data.objects.remove(ob)
        for _ in range(7):  # knock flat faces off it, as crushed stone has
            d = rng.normal(size=3)
            d /= np.linalg.norm(d)
            h = v @ d
            cut = rng.uniform(0.55, 0.85)
            v = v - d * np.maximum(0, h - cut)[:, None]
        v *= 1 + rng.normal(0, rough * 0.25, len(v))[:, None]
        out.append((v * (1, rng.uniform(0.65, 0.95), rng.uniform(0.5, 0.8)), f))
    return out


def blades(rng, many=8, wide=0.05, curl=0.5):
    """Strips 1 long, lying along y, bent a little sideways and up."""
    out = []
    for _ in range(many):
        t, side, up = np.linspace(0, 1, 6), rng.normal(0, 0.18), rng.uniform(0, curl)
        x, y, z = side * t * t, t - 0.5, up * t * t * 0.3
        w = wide * np.array([0.8, 1, 0.95, 0.8, 0.5, 0.08]) / 2
        v = np.concatenate([np.stack([x - w, y, z], 1), np.stack([x + w, y, z + wide * 0.3], 1)])
        out.append((v, np.array([q for k in range(5) for q in ((k, 6 + k, 7 + k), (k, 7 + k, k + 1))])))
    return out


def leaves(rng, many=6):
    """Fallen leaves: ovals and lobed ones, curled as they dry."""
    out = []
    for k in range(many):
        a = np.linspace(0, 2 * math.pi, 23)[:-1]
        r = 0.5 * (1 + (0.22 * np.cos(5 * a) if k % 2 else 0)) * np.where(np.cos(a) > 0, 1, 0.9)
        ring = np.stack([r * 0.72 * np.sin(a), r * np.cos(a)], 1)
        pts = np.concatenate([[(0, 0)], ring * 0.55, ring])
        cup, fold = rng.uniform(-0.6, 0.9), rng.uniform(0.0, 0.5)
        z = cup * (pts ** 2).sum(1) + fold * np.abs(pts[:, 0])
        n = len(a)
        f = [(0, 1 + (q + 1) % n, 1 + q) for q in range(n)] + [t for q in range(n) for t in ((1 + q, 1 + (q + 1) % n, 1 + n + (q + 1) % n), (1 + q, 1 + n + (q + 1) % n, 1 + n + q))]
        out.append((np.column_stack([pts, z]), np.array(f)))
    return out


def bed(o, h, light, grid=256):
    """The soil itself: a height for each point of a square that repeats, and how light it is."""
    n = grid
    step = h.shape[0] // n
    h, light = h[::step, ::step], np.broadcast_to(light, h.shape)[::step, ::step]
    h, light = np.pad(h, (0, 1), mode="wrap"), np.pad(light, (0, 1), mode="wrap")
    y, x = np.mgrid[0:n + 1, 0:n + 1] / n * ACROSS - ACROSS / 2
    i = (np.arange(n)[:, None] * (n + 1) + np.arange(n)[None]).ravel()
    f = np.concatenate([np.stack([i, i + 1, i + n + 2], 1), np.stack([i, i + n + 2, i + n + 1], 1)])
    c = np.ones(((n + 1) ** 2, 3))
    c[:, 0] = np.clip(light, 0, 1).ravel()
    o.add(np.stack([x.ravel(), y.ravel(), h.ravel()], 1), f, col=c)


N = (512, 512)
soil = lambda seed, high: high * (0.6 * noise(N, (4, 4), seed, 5, 0.55) + 0.4 * noise(N, (26, 26), seed + 1, 4, 0.6))


def dry(o, rng):
    h = soil(1, 0.03)
    bed(o, h, 0.34 + 0.12 * noise(N, (30, 30), 2, 4))
    clump = noise(N, (5, 5), 3, 3)  # thatch lies thicker in some places
    p = spots(rng, 15000)
    ij = ((p[:, :2] / ACROSS + 0.5) * 512).astype(int) % 512
    keep = rng.random(len(p)) < 0.55 + 1.3 * clump[ij[:, 1], ij[:, 0]]
    p, ij = p[keep], ij[keep]
    p[:, 2] = h[ij[:, 1], ij[:, 0]] + rng.uniform(0.0, 0.022, len(p))
    size = rng.uniform(0.05, 0.19, len(p))
    scatter(o, blades(rng, 10, 0.034), rng, p, np.stack([size * 0.9 + 0.02, size, size], 1), spin(rng, len(p), 0.16), rng.uniform(0.42, 0.98, len(p)))


def green(o, rng):
    h = soil(11, 0.03)
    bed(o, h, 0.18)
    p = spots(rng, 26000)
    p[:, 2] = rng.uniform(0.0, 0.05, len(p)) + 0.02 * noise(N, (6, 6), 12, 3)[((p[:, 1] / ACROSS + 0.5) * 512).astype(int) % 512, ((p[:, 0] / ACROSS + 0.5) * 512).astype(int) % 512]
    size = rng.uniform(0.05, 0.12, len(p))
    scatter(o, blades(rng, 10, 0.055, 1.2), rng, p, np.stack([size, size, size], 1), spin(rng, len(p), 0.75), rng.uniform(0.35, 0.95, len(p)))


def dirt(o, rng, many=5200, big=0.017):
    # Dry crumbly soil: clods between shallow dips, with grit and pebbles in it.
    clod = 1 - np.abs(noise(N, (16, 16), 23, 4, 0.55)) * 2
    h = soil(21, 0.05) + 0.022 * clod * np.clip(0.6 + noise(N, (4, 4), 24, 2) * 2, 0, 1) + 0.006 * noise(N, (90, 90), 27, 2)
    bed(o, h, 0.6 + 0.12 * noise(N, (7, 7), 25, 5) + 0.10 * noise(N, (90, 90), 26, 2), 512)
    p = spots(rng, many)
    p[:, 2] = h[((p[:, 1] / ACROSS + 0.5) * 512).astype(int) % 512, ((p[:, 0] / ACROSS + 0.5) * 512).astype(int) % 512]
    s = 0.003 + big * rng.random(many) ** 4.5
    scatter(o, stones(rng), rng, p, np.stack([s, s, s], 1), spin(rng, many, 0.3), rng.uniform(0.5, 0.85, many))


def gravel(o, rng):
    bed(o, soil(31, 0.012) - 0.012, 0.42 + 0.12 * noise(N, (60, 60), 32, 3), 256)
    n = 19000
    p, s = spots(rng, n), 0.0045 + 0.015 * rng.random(n) ** 2.6
    p[:, 2] = rng.uniform(-0.006, 0.010, n)
    scatter(o, stones(rng, 8), rng, p, np.stack([s, s, s], 1), spin(rng, n, 0.6), np.clip(rng.normal(0.62, 0.14, n), 0.25, 0.95))


def rock(o, rng):
    # Bedrock broken along two rough directions, worn at the edges, some cracks wide and some closed.
    n = 512
    y, x = np.mgrid[0:n, 0:n] / n
    x, y = x + 0.05 * noise(N, (4, 4), 41, 6, 0.6), y + 0.05 * noise(N, (4, 4), 42, 6, 0.6)
    pts, first, second, own = rng.random((17, 2)), np.full(N, 9.0), np.full(N, 9.0), np.zeros(N, int)
    for k, (px, py) in enumerate(pts):
        dx, dy = (x - px + 0.5) % 1 - 0.5, (y - py + 0.5) % 1 - 0.5
        d = np.maximum(np.abs(dx * 0.62 + dy * 0.28), np.abs(dy - dx * 0.35)) + 0.35 * np.hypot(dx, dy)
        second = np.where(d < first, first, np.minimum(second, d))
        own = np.where(d < first, k, own)
        first = np.minimum(first, d)
    wide = 0.010 + 0.022 * np.clip(noise(N, (3, 3), 47, 3) + 0.4, 0, 1)
    gap = np.clip((second - first) / wide, 0, 1)
    step = rng.uniform(0, 0.10, 17)[own]
    rough = 0.05 * noise(N, (6, 6), 43, 7, 0.62)
    h = step * gap ** 0.4 + rough - 0.022 * (1 - gap) ** 2
    lichen = np.clip((noise(N, (12, 12), 44, 5, 0.6) - 0.2) * 5, 0, 1)
    grain = 0.12 * noise(N, (3, 3), 45, 5) + 0.12 * noise(N, (50, 50), 46, 3) + 0.9 * rough
    bed(o, h, (0.6 + 1.3 * grain) * (0.74 + 0.26 * gap) + 0.10 * lichen * gap, 512)


def litter(o, rng):
    h = soil(51, 0.03)
    bed(o, h, 0.22 + 0.08 * noise(N, (40, 40), 52, 3))
    n = 3600
    p, s = spots(rng, n), rng.uniform(0.022, 0.055, n)
    p[:, 2] = 0.012 + rng.uniform(0, 0.022, n)
    scatter(o, leaves(rng, 10), rng, p, np.stack([s, s, s], 1), spin(rng, n, 0.35), np.clip(rng.normal(0.58, 0.2, n), 0.2, 0.98))
    n = 900
    p, s = spots(rng, n), rng.uniform(0.04, 0.2, n)
    p[:, 2] = rng.uniform(0.015, 0.045, n)
    scatter(o, blades(rng, 8, 0.03, 0.3), rng, p, np.stack([0.006 / 0.03 * np.ones(n), s, s], 1), spin(rng, n, 0.1), rng.uniform(0.2, 0.5, n))


def asphalt(o, rng):
    bed(o, 0.002 * noise(N, (3, 3), 63, 3) - 0.004, 0.36 + 0.07 * noise(N, (4, 4), 64, 5), 256)
    n = 42000
    p, s = spots(rng, n), rng.uniform(0.003, 0.0068, n)
    p[:, 2] = -0.001
    scatter(o, [(v * (1, 1, 0.5), f) for v, f in stones(rng, 5, round_=0)], rng, p, np.stack([s, s, s], 1), spin(rng, n, 0.2), np.clip(rng.normal(0.5, 0.15, n) + 0.08 * noise(N, (3, 3), 65, 3)[((p[:, 1] / ACROSS + 0.5) * 512).astype(int) % 512, ((p[:, 0] / ACROSS + 0.5) * 512).astype(int) % 512], 0.2, 0.95))


def stony(o, rng):
    dirt(o, rng, 6000, 0.03)
    n = 190
    p, s = spots(rng, n), 0.018 + 0.075 * rng.random(n) ** 2.2
    p[:, 2] = rng.uniform(-0.3, 0.15, n) * s
    scatter(o, stones(rng, 9, 0.3, 2), rng, p, np.stack([s, s, s * 0.8], 1), spin(rng, n, 0.3), rng.uniform(0.55, 0.95, n))


#        reach and depth of the shade between pieces, and how strongly light and dark differ
SHADE = {"dry": (0.05, 0.85, 0.85), "green": (0.06, 0.9, 0.85), "dirt": (0.04, 0.9, 1.4), "gravel": (0.02, 0.9, 0.85), "rock": (0.08, 0.85, 0.95), "litter": (0.05, 0.85, 0.6), "asphalt": (0.01, 0.8, 0.8), "stony": (0.08, 0.9, 1.15)}

def layer(k):
    name = LAYERS[k]
    fresh()
    o = Mesh(col=3)
    globals()[name](o, np.random.default_rng(70 + k))
    ob = o.object(name)
    reach, deep, loud = SHADE[name]
    glow(ob, shaded("col", reach, deep))
    tone = shoot(2 * PX, 2 * PX, ACROSS, 12)[..., 0].reshape(PX, 2, PX, 2).mean((1, 3))
    glow(ob, facing)
    way = shoot(2 * PX, 2 * PX, ACROSS, 4)[..., :2].reshape(PX, 2, PX, 2, 2).mean((1, 3))
    tone = np.clip(0.5 * (1 + loud * (tone / tone.mean() - 1)), 0.03, 0.97)
    way = way - way.mean((0, 1)) + 0.5
    print(name, "triangles", len(ob.data.polygons), "spread", tone.std().round(3), flush=True)
    return np.concatenate([tone[..., None], np.clip(way, 0, 1)], -1)


if __name__ == "__main__":
    save(np.concatenate([layer(k) for k in range(len(LAYERS))], 0), "ground.webp", 80, alpha=False)
