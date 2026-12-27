"""Sheet metal for car.py: skins given as functions, panels cut out of them with rounded edges, mouldings along them, and the plain
boxes, bars and turned pieces that go on. And a small .glb of whole numbers."""
import json
import math
import os
import struct

import bpy  # noqa: F401 (mathutils comes with it)
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

from kit import OUT

UNIT = 8192  # steps in a metre, in the file


class Heap:
    """Triangles, each corner with its own normal and what it's made of."""

    def __init__(self):
        self.p, self.n, self.k, self.f, self.size = [], [], [], [], 0

    def add(self, p, n, f, kind):
        p, n = np.asarray(p, float).reshape(-1, 3), np.asarray(n, float).reshape(-1, 3)
        self.p.append(p)
        self.n.append(n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9))
        self.k.append(np.full(len(p), kind))
        self.f.append(np.asarray(f, int).reshape(-1, 3) + self.size)
        self.size += len(p)

    def arrays(self):
        return np.concatenate(self.p), np.concatenate(self.n), np.concatenate(self.k), np.concatenate(self.f)


def soft(heap, p, faces, kind, sharp=35):
    """Faces of three or more corners, smooth where they meet at less than `sharp` degrees."""
    p = np.asarray(p, float)
    tri = np.array([(q[0], q[i], q[i + 1]) for q in faces for i in range(1, len(q) - 1)])
    n = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]])
    area = np.linalg.norm(n, axis=1)
    ok = area > 1e-10
    tri, n, area = tri[ok], n[ok], area[ok]
    unit, at = n / area[:, None], {}
    for t, c in enumerate(tri):
        for v in c:
            at.setdefault(v, []).append(t)
    out, ns, f, seen, close = [], [], [], {}, math.cos(math.radians(sharp))
    for t, c in enumerate(tri):
        for v in c:
            m = n[[u for u in at[v] if unit[u] @ unit[t] > close]].sum(0)
            m /= np.linalg.norm(m)
            key = (v, *np.round(m, 2))
            if key not in seen:
                seen[key] = len(out)
                out.append(p[v])
                ns.append(m)
            f.append(seen[key])
    heap.add(out, ns, f, kind)


def brick(heap, x, y, z, kind, r=0.0, bend=None):
    """A box between pairs of numbers, its edges rounded by `r`. `bend(p)` moves its corners."""
    lo, hi = np.array([(min(q), max(q)) for q in (x, y, z)]).T
    p, q, cuts = [], [], (lambda a: (lo[a], lo[a] + r, hi[a] - r, hi[a])) if r else (lambda a: (lo[a], hi[a]))
    for a in range(3):
        b, c = (a + 1) % 3, (a + 2) % 3
        for s in (0, 1):
            at, n = len(p), len(cuts(b))
            for u in cuts(b):
                for w in cuts(c):
                    v = np.zeros(3)
                    v[a], v[b], v[c] = (lo, hi)[s][a], u, w
                    core = np.clip(v, lo + r, hi - r)
                    p.append(core + (v - core) / max(np.linalg.norm(v - core), 1e-9) * r)
            for i in range(n - 1):
                for j in range(n - 1):
                    k = [at + n * i + j, at + n * i + n + j, at + n * i + n + 1 + j, at + n * i + 1 + j]
                    q.append(k if s else k[::-1])
    p = np.array(p)
    if r:  # one corner where faces meet, so that they're smooth across it
        _, first, back = np.unique(np.round(p, 5), axis=0, return_index=True, return_inverse=True)
        p, q = p[first], [list(dict.fromkeys(int(back.ravel()[i]) for i in f)) for f in q]
    soft(heap, bend(p) if bend else p, [f for f in q if len(f) > 2], kind, 50)


def tube(heap, path, r, kind, sides=8, shut=True):
    """A round bar along some points."""
    path = np.asarray(path, float)
    way = np.gradient(path, axis=0)
    way /= np.linalg.norm(way, axis=1, keepdims=True)
    up, p, q = np.array([0.0, 0, 1]) if abs(way[0][2]) < 0.9 else np.array([1.0, 0, 0]), [], []
    for k, (c, w) in enumerate(zip(path, way)):
        a = np.cross(w, up)
        a /= np.linalg.norm(a)
        p += [c + r * (math.cos(t) * a + math.sin(t) * np.cross(a, w)) for t in np.linspace(0, 2 * math.pi, sides, endpoint=False)]
        if k:
            q += [(sides * k - sides + (i + 1) % sides, sides * k + (i + 1) % sides, sides * k + i, sides * k - sides + i) for i in range(sides)]
    if shut:
        q += [tuple(range(sides - 1, -1, -1)), tuple(range(len(p) - sides, len(p)))]
    soft(heap, p, outward(p, q, lambda m: path[np.argmin(np.linalg.norm(path - m, axis=1))]), kind, 50)


def outward(p, faces, middle):
    """The same faces, turned over as a whole if most look at the middle."""
    p, votes = np.asarray(p), 0
    for f in faces:
        a, b, c = p[f[0]], p[f[1]], p[f[2]]
        m = (a + b + c) / 3
        votes += np.sign(np.cross(b - a, c - a) @ (m - middle(m)))
    return faces if votes > 0 else [f[::-1] for f in faces]


def lathe(heap, rows, kind, sides=36, middle=(0, 0, 0), sharp=35):
    """Turned about the y axis: `rows` of radius and y. What shows is on the left, going along them, as seen with r to the right and y up."""
    p, q = [], []
    for k, (r, y) in enumerate(rows):
        p += [(middle[0] + r * math.cos(a), middle[1] + y, middle[2] + r * math.sin(a)) for a in np.linspace(0, 2 * math.pi, sides, endpoint=False)]
        if k:
            q += [(sides * k - sides + i, sides * k - sides + (i + 1) % sides, sides * k + (i + 1) % sides, sides * k + i) for i in range(sides)]
    soft(heap, p, q, kind, sharp)


# ---------------------------------------------------------------- lines
def rounded(points, radii, steps=5, closed=True):
    """A line through corners, each rounded as far as there's room."""
    pts, n = [np.asarray(p, float) for p in points], len(points)
    radii, out = [radii] * n if np.isscalar(radii) else radii, []
    for k, b in enumerate(pts):
        if radii[k] <= 0 or not closed and k in (0, n - 1):
            out.append(b)
            continue
        a, c = pts[k - 1] - b, pts[(k + 1) % n] - b
        la, lc = np.linalg.norm(a), np.linalg.norm(c)
        half = math.acos(np.clip(a @ c / la / lc, -1, 1)) / 2
        cut = min(radii[k] / math.tan(half), 0.499 * la, 0.499 * lc)
        for t in np.linspace(0, 1, steps + 1):  # an arc, as a weighted curve of three points
            w = (1 - t) ** 2, 2 * t * (1 - t) * math.sin(half), t * t
            out.append((w[0] * (b + a / la * cut) + w[1] * b + w[2] * (b + c / lc * cut)) / sum(w))
    return np.array(out)


def bowed(x0, x1, y1, n=8):
    """From the car's middle outward, falling back a little on the way."""
    return [(x0 + (x1 - x0) * (k / n) ** 2, y1 * k / n) for k in range(n)]


def past(line, s, at):
    """A spot along a line that starts and ends at y = 0. Before its start and after its end it's the mirror image."""
    at, end = np.asarray(at, float), s[-1]
    over = (at < 0) | (at > end)
    t = np.where(at < 0, -at, np.where(at > end, 2 * end - at, at))
    return np.stack([np.interp(t, s, line[:, 0]), np.interp(t, s, line[:, 1]) * np.where(over, -1, 1)], -1)


def even(line, step):
    """The same line in steps of about that length, and how far along each point is."""
    line = np.asarray(line, float)
    far = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    t = np.linspace(0, far[-1], max(2, int(far[-1] / step) + 1))
    return np.stack([np.interp(t, far, line[:, k]) for k in range(line.shape[1])], 1), t


def blur(line, t, by, mirrored=False):
    """Take the last hardness out of a line. `mirrored`: it goes on past its ends as its own mirror image over y = 0."""
    n = int(3 * by / (t[1] - t[0]))
    w = np.exp(-0.5 * (np.arange(-n, n + 1) * (t[1] - t[0]) / by) ** 2)
    before, after = line[n:0:-1], line[-2:-n - 2:-1]
    before, after = (before * [1, -1], after * [1, -1]) if mirrored else (2 * line[0] - before, 2 * line[-1] - after)
    full = np.concatenate([before, line, after])
    return np.stack([np.convolve(full[:, k], w / w.sum(), "valid") for k in range(2)], 1)


# ---------------------------------------------------------------- skins
class Flat:
    """A skin over the ground: `at` takes x and y."""

    def __init__(self, height):
        self.height = height

    def at(self, q):
        q = np.asarray(q, float)
        return np.stack([q[..., 0], q[..., 1], self.height(q[..., 0], q[..., 1])], -1)


def normals(skin, q):
    """Which way a skin faces. Its two numbers go round it like x and y seen from outside."""
    q, e = np.asarray(q, float), 0.003
    n = np.cross(skin.at(q + [e, 0]) - skin.at(q - [e, 0]), skin.at(q + [0, e]) - skin.at(q - [0, e]))
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def inside(p, loop):
    x, y, a, b = p[:, 0:1], p[:, 1:2], loop, np.roll(loop, -1, 0)
    return (((a[:, 1] > y) != (b[:, 1] > y)) & (x < (b[:, 0] - a[:, 0]) * (y - a[:, 1]) / (b[:, 1] - a[:, 1] + 1e-15) + a[:, 0])).sum(1) % 2 == 1


def panel(heap, skin, outline, kind, holes=(), lift=0.0, roll=0.004, deep=0.014, grid=0.11, middle=(), columns=()):
    """A piece of a skin with rounded edges that go in by `deep`. Edges on a line in `middle`, (which number, its value), stay open: that's
    the car's middle, and the other half goes on there. `columns` are places on the first number where the skin bends hard."""
    loops = []
    for loop, way in [(outline, 1)] + [(h, -1) for h in holes]:
        loop = np.asarray(loop, float)
        nxt = np.roll(loop, -1, 0)
        if np.sum(loop[:, 0] * nxt[:, 1] - nxt[:, 0] * loop[:, 1]) * way < 0:
            loop = loop[::-1]
        fine = [a + (b - a) * k / n for a, b in zip(loop, np.roll(loop, -1, 0)) for n in [max(1, int(np.ceil(np.linalg.norm(b - a) / grid)))] for k in range(n)]
        cuts = [[u for c in columns for u in [(c - a[0]) / (b[0] - a[0] + 1e-15)] if 0 < u < 1] for a, b in zip(fine, np.roll(fine, -1, 0))]
        fine = np.array([a + (b - a) * u for a, b, us in zip(fine, np.roll(fine, -1, 0), cuts) for u in [0, *sorted(us)]])
        loops.append(fine[np.linalg.norm(fine - np.roll(fine, 1, 0), axis=1) > 1e-5])
    lo, hi = loops[0].min(0), loops[0].max(0)
    n = np.maximum(1, np.ceil((hi - lo) / grid)).astype(int)
    pts = np.array([(lo[0] + (hi[0] - lo[0]) * (i + 0.5 * (j % 2)) / n[0], lo[1] + (hi[1] - lo[1]) * j / n[1]) for i in range(n[0] + 1) for j in range(n[1] + 1)])
    rim = np.concatenate(loops)
    if len(columns):  # a ladder of points there, in place of the loose ones
        pts = np.concatenate([pts[np.abs(pts[:, :1] - np.asarray(columns)[None]).min(1) > 0.5 * grid], [(c, lo[1] + (hi[1] - lo[1]) * j / n[1]) for c in columns for j in range(n[1] + 1)]])

    def within(p):
        ok = inside(p, loops[0])
        for h in loops[1:]:
            ok &= ~inside(p, h)
        return ok

    pts = pts[within(pts) & (np.linalg.norm(pts[:, None] - rim[None], axis=2).min(1) > (0.15 if len(columns) else 0.45) * grid)]
    edges, at = [], 0
    for l in loops:
        edges += [(at + i, at + (i + 1) % len(l)) for i in range(len(l))]
        at += len(l)
    v, _, f, *_ = delaunay_2d_cdt([Vector(p) for p in np.concatenate([rim, pts])], edges, [], 0, 1e-7)
    v, f = np.array([tuple(p) for p in v]), np.array([tuple(t) for t in f])
    f = f[within(v[f].mean(1))]
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    over = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) < (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    f[over] = f[over][:, ::-1]
    n = normals(skin, v)
    heap.add(skin.at(v) + n * lift, n, f, kind)
    if roll <= 0:
        return
    for l in loops:
        d = np.roll(l, -1, 0) - l
        shut = np.array([any(abs(p[c] - m) < 1e-6 and abs(q[c] - m) < 1e-6 for c, m in middle) for p, q in zip(l, l + d)])
        side = np.stack([d[:, 1], -d[:, 0]], 1) / np.linalg.norm(d, axis=1, keepdims=True)
        side[shut] = 0
        out = side + np.roll(side, 1, 0)
        out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-6)
        n0, p0, m = normals(skin, l), skin.at(l), len(l)
        e = skin.at(l + out * 0.004) - p0
        e /= np.maximum(np.linalg.norm(e, axis=1, keepdims=True), 1e-9)
        p0 = p0 + n0 * lift
        rows = [(p0, n0), (p0 + e * roll * 0.7 - n0 * roll * 0.3, n0 + e), (p0 + e * roll - n0 * roll, e), (p0 + e * roll - n0 * deep, e)]
        tri = [t for r in range(3) for i in range(m) if not shut[i] for a, b, c, g in [(r * m + i, r * m + (i + 1) % m, (r + 1) * m + (i + 1) % m, (r + 1) * m + i)] for t in ((a, c, b), (a, g, c))]
        heap.add(np.concatenate([p for p, _ in rows]), np.concatenate([n for _, n in rows]), tri, kind)


def along(skin, line, sections, facing):
    """Corners beside a line on a skin, for each (to the right, out) in `sections`, and which way round makes them face out."""
    line = np.asarray(line, float)
    d = np.gradient(line, axis=0)
    d = np.stack([d[:, 1], -d[:, 0]], 1) / np.linalg.norm(d, axis=1, keepdims=True)
    n, base, m = normals(skin, line), skin.at(line), len(sections)
    e = skin.at(line + d * 0.004) - base
    e /= np.linalg.norm(e, axis=1, keepdims=True)
    p = np.concatenate([[base[k] + e[k] * a + n[k] * b for a, b in sections] for k in range(len(line))])
    i = facing
    turned = np.cross(p[i + 1] - p[i], p[m + i] - p[i]) @ n[0] < 0
    return p, n, turned


def ribbon(heap, skin, line, wide, kind, lift=0.0015, step=0.08):
    """A thin strip on a skin."""
    line, _ = even(line, step)
    p, n, turned = along(skin, line, [(-wide / 2, lift), (wide / 2, lift)], 0)
    f = np.array([t for i in range(0, len(p) - 2, 2) for t in ((i, i + 1, i + 3), (i, i + 3, i + 2))])
    heap.add(p, np.repeat(n, 2, 0), f[:, ::-1] if turned else f, kind)


def swept(heap, skin, line, section, kind, sharp=40):
    """A moulding along a line on a skin: `section` is how far to the line's right, and how far out."""
    m = len(section)
    p, _, turned = along(skin, line, section, max(range(m - 1), key=lambda i: section[i][1] + section[i + 1][1]))
    q = [(k * m + i, k * m + i + 1, k * m + m + i + 1, k * m + m + i) for k in range(len(line) - 1) for i in range(m - 1)]
    q += [tuple(range(m - 1, -1, -1)), tuple(range(len(p) - m, len(p)))]
    soft(heap, p, [f[::-1] for f in q] if turned else q, kind, sharp)


# ---------------------------------------------------------------- finishing
def clipped(p, n, k, f):
    """Only what's on the left: the app adds the mirror image."""
    out, seen, tri = [], {}, []

    def corner(key, make):
        if key not in seen:
            seen[key] = len(out)
            out.append(make())
        return seen[key]

    for t in f:
        poly = []
        for a, b in zip(t, np.roll(t, -1)):
            ya, yb = p[a][1], p[b][1]
            if ya >= -1e-6:
                poly.append(corner((a,), lambda: (p[a], n[a], k[a])))
            if ya > 1e-6 and yb < -1e-6 or ya < -1e-6 and yb > 1e-6:
                u = ya / (ya - yb)
                poly.append(corner((min(a, b), max(a, b)), lambda: (p[a] + (p[b] - p[a]) * u, n[a] + (n[b] - n[a]) * u, k[a])))
        tri += [(poly[0], poly[i], poly[i + 1]) for i in range(1, len(poly) - 1)]
    p, n, k = (np.array(x) for x in zip(*out))
    tri = np.array(tri)
    big = np.linalg.norm(np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]]), axis=1) > 1e-9
    return p, n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9), k, tri[big & (np.abs(p[tri][:, :, 1]).max(1) > 1e-6)]


def solid(p, f):
    """Something to cast rays at."""
    return BVHTree.FromPolygons(p.tolist(), f.tolist())


def open_air(p, n, scene, rays=48, far=0.9):
    """How much of its surroundings each corner sees, 0 to 1."""
    turns = [(i * 2.399963, math.sqrt((i + 0.5) / rays)) for i in range(rays)]  # spread evenly, more of them straight out
    u, out = np.array([(r * math.cos(a), r * math.sin(a), math.sqrt(1 - r * r)) for a, r in turns]), np.empty(len(p))
    for i, (c, m) in enumerate(zip(p, n)):
        side = np.cross(m, (0, 0, 1) if abs(m[2]) < 0.9 else (1.0, 0, 0))
        side /= np.linalg.norm(side)
        start, got = Vector(c + m * 0.004), 0.0
        for w in u @ np.array([side, np.cross(m, side), m]):
            hit = scene.ray_cast(start, Vector(w), far)
            got += 1.0 if hit[0] is None else 0.8 * (hit[3] / far) ** 1.2
        out[i] = got / rays
    return out


def write(name, shapes):
    """Positions in steps of 1/8192 m and normals in a byte a number. Blender's own export writes only long ones: three times the size."""
    blob, views, accs, meshes = b"", [], [], []

    def put(data, what, count, kind, target, **more):
        nonlocal blob
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=data.nbytes, target=target, **({"byteStride": data.strides[0]} if target == 34962 else {})))
        accs.append(dict(bufferView=len(views) - 1, componentType=what, count=count, type=kind, **more))
        blob += data.tobytes() + b"\0" * (-data.nbytes % 4)
        return len(accs) - 1

    for label, (p, n, k, air, f) in shapes.items():
        turn = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)  # y up and z to the right, as in the app
        q, m, look = np.zeros((len(p), 4), np.int16), np.zeros((len(p), 4), np.int8), np.zeros((len(p), 4), np.uint8)
        q[:, :3], m[:, :3] = np.round(turn(p) * UNIT), np.round(turn(n) * 127)
        look[:, 0], look[:, 1] = k, np.round(air * 255)
        # The same corner twice is one corner.
        _, first, back = np.unique(np.concatenate([q, m, look], 1), axis=0, return_index=True, return_inverse=True)
        q, m, look, f = q[first], m[first], look[first], back.ravel()[f]
        f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
        at = dict(POSITION=put(q, 5122, len(q), "VEC3", 34962, min=q[:, :3].min(0).tolist(), max=q[:, :3].max(0).tolist()),
                  NORMAL=put(m, 5120, len(q), "VEC3", 34962, normalized=True), _LOOK=put(look, 5121, len(q), "VEC4", 34962))
        meshes.append(dict(name=label, primitives=[dict(attributes=at, indices=put(f.astype(np.uint16).ravel(), 5123, f.size, "SCALAR", 34963))]))
        print(f"{label}: {len(q)} corners, {len(f)} triangles")
    n = len(meshes)
    head = json.dumps(dict(asset=dict(version="2.0"), extensionsUsed=["KHR_mesh_quantization"], extensionsRequired=["KHR_mesh_quantization"], scene=0, scenes=[dict(nodes=list(range(n)))],
                           nodes=[dict(name=m["name"], mesh=i) for i, m in enumerate(meshes)], meshes=meshes, accessors=accs, bufferViews=views, buffers=[dict(byteLength=len(blob))]), separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    size = 28 + len(head) + len(blob)
    with open(os.path.join(OUT, name), "wb") as file:
        file.write(struct.pack("<4sIII4s", b"glTF", 2, size, len(head), b"JSON") + head + struct.pack("<I4s", len(blob), b"BIN\0") + blob)
    print(f"{name}: {size / 1024:.0f} KB")
