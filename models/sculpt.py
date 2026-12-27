"""Clay for the animals. A body is a list of pieces, each with a smooth distance to its skin, melted together: long ones that follow a line
(a trunk, a neck, a leg) and round ones (a muscle, an eye). From that come the skin, thinned to few triangles, and two flat pictures of what
thinning lost: the coat's colour, and which way it leans, hair by hair. One side is made; the app mirrors it. Runs inside Blender's Python (bpy)."""
import math

import bpy
import numpy as np
from scipy.ndimage import distance_transform_edt, map_coordinates
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from skimage.measure import marching_cubes

unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def curve(rows, steps=14):
    """A smooth line through rows of numbers (Catmull-Rom)."""
    r = np.asarray(rows, float)
    p = np.vstack([2 * r[0] - r[1], r, 2 * r[-1] - r[-2]])
    out = []
    for k in range(1, len(p) - 2):
        a, b, c, d = p[k - 1 : k + 3]
        for t in np.arange(steps) / steps:
            out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - 3 * c + d - a) * t ** 3))
    return np.array(out + [r[-1]])


class Long:
    """A piece along a line. Rows: x, z, y, then how far it reaches ahead of the line (over it, where the line runs forward), behind it, and
    to the side. `turn` puts it somewhere else: a 3 x 3 turn and a place."""

    def __init__(self, rows, part, melt=0.03, cut=False, turn=None, square=2.0):
        r = curve(rows)
        r[:, 3:6] = np.maximum(r[:, 3:6], 0.0015)
        self.r, self.part, self.melt, self.cut, self.turn, self.square = r, part, melt, cut, turn, square
        big = r[:, 3:6].max() + 0.002
        lo, hi = r[:, [0, 2, 1]].min(0) - big, r[:, [0, 2, 1]].max(0) + big
        if turn:
            box = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]) @ np.asarray(turn[0]).T + turn[1]
            lo, hi = box.min(0), box.max(0)
        self.lo, self.hi = lo, hi

    def local(self, p):
        return (p - self.turn[1]) @ np.asarray(self.turn[0]) if self.turn else p

    def along(self, x, z):
        """The nearest place on the line: which row, as a fraction."""
        c = self.r[:, :2]
        a, d = c[:-1], np.diff(c, axis=0)
        n = np.maximum((d * d).sum(1), 1e-12)
        best, at = np.full(x.shape, np.inf, np.float32), np.zeros(x.shape, np.float32)
        for k in range(len(a)):
            t = np.clip(((x - a[k, 0]) * d[k, 0] + (z - a[k, 1]) * d[k, 1]) / n[k], 0, 1)
            q = (x - a[k, 0] - t * d[k, 0]) ** 2 + (z - a[k, 1] - t * d[k, 1]) ** 2
            near = q < best
            best[near], at[near] = q[near], (k + t)[near]
        return at

    def off(self, x, y, z, at):
        i = np.minimum(at.astype(int), len(self.r) - 2)
        t = (at - i)[..., None]
        r = self.r[i] * (1 - t) + self.r[i + 1] * t
        d = unit(np.gradient(self.r[:, :2], axis=0))
        d = unit(d[i] * (1 - t) + d[i + 1] * t)
        dx, dz = x - r[..., 0], z - r[..., 1]
        ahead, on = -dx * d[..., 1] + dz * d[..., 0], dx * d[..., 0] + dz * d[..., 1]
        up = np.where(ahead > 0, r[..., 3], r[..., 4])
        side = np.abs(y - r[..., 2])
        w = r[..., 5]
        thin = np.minimum(np.minimum(up, w), 0.05 + 0 * w)
        a, b, c = np.abs(ahead) / up, side / w, on / np.maximum(thin, np.minimum(up, w) * 0.8)
        if self.square != 2:
            k0 = (a ** self.square + b ** self.square) ** (1 / self.square)
            k0 = np.sqrt(k0 * k0 + c * c)
        else:
            k0 = np.sqrt(a * a + b * b + c * c)
        k1 = np.sqrt((a / up) ** 2 + (b / w) ** 2 + (c / np.maximum(np.minimum(up, w) * 0.8, 1e-4)) ** 2)
        return np.where(k0 < 0.05, -np.minimum(up, w), k0 * (k0 - 1) / np.maximum(k1, 1e-6))

    def at(self, p):
        q = self.local(p)
        return self.off(q[..., 0], q[..., 1], q[..., 2], self.along(q[..., 0], q[..., 2]))

    def way(self, p):
        """Which way its line runs there, from first row to last."""
        q = self.local(p)
        d = unit(np.gradient(self.r[:, [0, 2, 1]], axis=0))[np.minimum((self.along(q[..., 0], q[..., 2]) + 0.5).astype(int), len(self.r) - 1)]
        return d @ np.asarray(self.turn[0]).T if self.turn else d


class Round:
    """A ball, stretched: middle, reach along each of its own axes, and how it's turned about y and then z, in degrees."""

    def __init__(self, at, reach, part, melt=0.03, cut=False, pitch=0, yaw=0):
        a, b = math.radians(pitch), math.radians(yaw)
        ry = np.array([[math.cos(a), 0, -math.sin(a)], [0, 1, 0], [math.sin(a), 0, math.cos(a)]])
        rz = np.array([[math.cos(b), -math.sin(b), 0], [math.sin(b), math.cos(b), 0], [0, 0, 1]])
        self.m, self.c, self.reach, self.part, self.melt, self.cut = rz @ ry, np.array(at, float), np.array(reach, float), part, melt, cut
        self.lo, self.hi = self.c - self.reach.max(), self.c + self.reach.max()

    def at(self, p):
        q = (p - self.c) @ self.m
        k0, k1 = np.linalg.norm(q / self.reach, axis=-1), np.linalg.norm(q / self.reach ** 2, axis=-1)
        return np.where(k0 < 0.05, -self.reach.min(), k0 * (k0 - 1) / np.maximum(k1, 1e-6))


class Branch:
    """A bare line through the air, round all along: antlers and toes. Rows: x, y, z, thickness."""

    def __init__(self, rows, part, melt=0.012, steps=6):
        self.r, self.part, self.melt, self.cut = curve(rows, steps), part, melt, False
        self.r[:, 3] = np.maximum(self.r[:, 3], 0.002)
        big = self.r[:, 3].max()
        self.lo, self.hi = self.r[:, :3].min(0) - big, self.r[:, :3].max(0) + big

    def near(self, p):
        """How far off its skin, and how far along, 0 to 1."""
        best, at = np.full(p.shape[:-1], np.inf), np.zeros(p.shape[:-1])
        for k in range(len(self.r) - 1):
            a, d = self.r[k], self.r[k + 1] - self.r[k]
            t = np.clip((p - a[:3]) @ d[:3] / max(d[:3] @ d[:3], 1e-12), 0, 1)
            q = np.linalg.norm(p - a[:3] - t[..., None] * d[:3], axis=-1) - a[3] - t * d[3]
            on = q < best
            best[on], at[on] = q[on], ((k + t) / (len(self.r) - 1))[on]
        return best, at

    def at(self, p):
        return self.near(p)[0]


def melt(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k / 4


FAR = 0.5


class Clay:
    def __init__(self, pieces):
        self.pieces = pieces
        self.lo = np.min([p.lo for p in pieces if not p.cut], 0)
        self.hi = np.max([p.hi for p in pieces if not p.cut], 0)

    def put(self, d, own, p):
        if p.cut:
            return -melt(-d, own, p.melt)
        return melt(d, own, p.melt)

    def at(self, q):
        """How far points are from the skin, m: less than nothing inside."""
        d = np.full(q.shape[:-1], FAR, np.float32)
        for p in self.pieces:
            m = p.melt + 0.03
            near = np.all((q > p.lo - m) & (q < p.hi + m), -1)
            if near.any():
                d[near] = self.put(d[near], p.at(q[near]), p)
        return d

    def grid(self, cell):
        lo, hi = self.lo - 3 * cell, self.hi + 3 * cell
        lo[1] = 0
        axes = [np.arange(lo[k], hi[k] + cell, cell, dtype=np.float32) for k in range(3)]
        d = np.full([len(a) for a in axes], FAR, np.float32)
        for p in self.pieces:
            m = p.melt + 0.03 + cell
            s = [slice(*np.searchsorted(axes[k], (p.lo[k] - m, p.hi[k] + m))) for k in range(3)]
            if any(q.stop <= q.start for q in s):
                continue
            x, y, z = (axes[k][s[k]] for k in range(3))
            if isinstance(p, Long) and not p.turn:
                # Its line lies flat in x and z, so the nearest place on it needs finding once for every y.
                gx, gz = np.meshgrid(x, z, indexing="ij")
                t = p.along(gx, gz)[:, None, :]
                own = p.off(gx[:, None, :], y[None, :, None], gz[:, None, :], np.broadcast_to(t, (len(x), len(y), len(z))))
            else:
                own = p.at(np.stack(np.meshgrid(x, y, z, indexing="ij"), -1))
            d[tuple(s)] = self.put(d[tuple(s)], own, p)
        self.d, self.low, self.cell = d, np.array([a[0] for a in axes]), cell
        return d

    def rough(self, q):
        """The same from the grid: quick, and good to about half a cell. The other side is this one's mirror."""
        q = np.stack([q[..., 0], np.abs(q[..., 1]), q[..., 2]], -1)
        return map_coordinates(self.d, np.moveaxis((q - self.low) / self.cell, -1, 0), order=1, mode="nearest")

    def lean(self, q, e=0.0015):
        """Straight out from the skin."""
        k = np.array([[1, -1, -1], [-1, -1, 1], [-1, 1, -1], [1, 1, 1]], np.float32)
        return unit(sum(s * self.at(q + s * e)[..., None] for s in k))

    def shares(self, q, soft=0.02):
        """How much each part has to do with a spot. By part's name."""
        near = np.full((len(q), 0), 0.0)
        names = []
        for name in dict.fromkeys(p.part for p in self.pieces if not p.cut):
            d = np.min([p.at(q) for p in self.pieces if p.part == name and not p.cut], 0)
            near = np.hstack([near, np.maximum(d, -0.03)[:, None]])
            names.append(name)
        w = np.exp(-(near - near.min(1, keepdims=True)) / soft)
        w /= w.sum(1, keepdims=True)
        return {n: w[:, k] for k, n in enumerate(names)}

    def hollow(self, q, n):
        """How open the sky is from a spot: 1 out in the open, less in folds and between legs."""
        rng, out = np.random.default_rng(3), np.zeros(len(q))
        way = unit(rng.normal(size=(24, 3)))
        for w in way:
            d = np.where((n @ w)[:, None] > 0, w, -w)
            open_ = np.ones(len(q))
            for reach in (0.02, 0.05, 0.11, 0.2, 0.32):
                open_ = np.minimum(open_, np.clip(self.rough(q + n * 0.004 + d * reach) / (0.45 * reach), 0, 1))
            out += open_ * np.abs(n @ w) * 2
        return out / len(way)


# ---------------------------------------------------------------- skin, thinned and laid flat
def skin(clay, cell):
    """The whole half skin, as corners and triangles, open where it meets the other half."""
    d = clay.grid(cell)
    v, f, _, _ = marching_cubes(d, 0)
    v = v * cell + clay.low
    # Only the biggest piece: eyes and such may leave crumbs inside.
    e = np.vstack([f[:, :2], f[:, 1:]])
    _, which = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(v), len(v))), directed=False)
    keep = which == np.bincount(which).argmax()
    new = np.cumsum(keep) - 1
    return mesh("half", v[keep], new[f[keep[f[:, 0]]]])


def mesh(name, v, f, uv=None):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(v))
    me.vertices.foreach_set("co", np.asarray(v, np.float32).ravel())
    me.loops.add(3 * len(f))
    me.loops.foreach_set("vertex_index", np.asarray(f, np.int32).ravel())
    me.polygons.add(len(f))
    me.polygons.foreach_set("loop_start", np.arange(0, 3 * len(f), 3, dtype=np.int32))
    me.update(calc_edges=True)
    if uv is not None:
        me.uv_layers.new(name="UVMap").uv.foreach_set("vector", np.asarray(uv, np.float32).ravel())
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def arrays(ob, deps=True):
    me = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh() if deps else ob.data
    me.calc_loop_triangles()
    get = lambda many, what, kind, wide: (a := np.zeros(len(many) * wide, kind), many.foreach_get(what, a))[0].reshape(-1, wide)
    v = get(me.vertices, "co", np.float32, 3).astype(float)
    f, l = get(me.loop_triangles, "vertices", np.int32, 3), get(me.loop_triangles, "loops", np.int32, 3)
    uv = None
    if me.uv_layers:
        uv = np.zeros(2 * len(me.loops), np.float32)
        me.uv_layers[0].uv.foreach_get("vector", uv)
        uv = uv.reshape(-1, 2)[l]
    return v, f, uv


def thin(ob, most, heavy=None, much=3.0):
    """Fewer triangles, more of them where `heavy` (0 to 1 for each corner) says."""
    have = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    m = ob.modifiers.new("thin", "DECIMATE")
    m.ratio = most / have
    if heavy is not None:
        g = ob.vertex_groups.new(name="light")
        light = np.round((1 - 0.8 * np.asarray(heavy)) * 20).astype(int)
        for w in range(1, 21):
            g.add(np.flatnonzero(light == w).tolist(), w / 20, "REPLACE")
        m.vertex_group, m.vertex_group_factor = "light", much
    v, f, uv = arrays(ob)
    v[np.abs(v[:, 1]) < 0.004, 1] = 0
    ob.modifiers.remove(m)
    return mesh("thin", v, f, uv)


def flatten(ob, group, sharp, margin=0.005, limit=60, low=0.0):
    """Lay it flat in the unit square, over `low`. Corners with another `group` go in another piece; `sharp` says how many times finer each
    corner's surroundings should be."""
    for o in bpy.context.scene.objects:
        o.select_set(False)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    me = ob.data
    for k in np.unique(group):
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="DESELECT")
        bpy.ops.object.mode_set(mode="OBJECT")
        for p in me.polygons:
            p.select = bool(np.median(group[list(p.vertices)]) == k)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_mode(type="FACE")
        bpy.ops.uv.smart_project(angle_limit=math.radians(limit), island_margin=margin, area_weight=0.6)
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    # Pieces of the picture: triangles that share an edge there. Each kind of place gets its own sharpness.
    uv = np.zeros(2 * len(me.loops), np.float32)
    me.uv_layers[0].uv.foreach_get("vector", uv)
    uv = uv.reshape(-1, 2)
    corner = np.array([l.vertex_index for l in me.loops])
    area = np.array([p.area for p in me.polygons])
    key, own = {}, list(range(len(me.polygons)))

    def root(i):
        while own[i] != i:
            own[i] = own[own[i]]
            i = own[i]
        return i

    kind = [np.median(group[list(p.vertices)]) for p in me.polygons]
    for p in me.polygons:
        for l in p.loop_indices:
            k = (kind[p.index], corner[l], *np.round(uv[l] * 1e5).astype(int))
            own[root(p.index)] = root(key.setdefault(k, p.index))
    piece = np.array([root(p.index) for p in me.polygons])
    for n, g in enumerate(np.unique(piece)):
        mine = np.flatnonzero(piece == g)
        ls = np.concatenate([list(me.polygons[i].loop_indices) for i in mine])
        t = uv[ls].reshape(-1, 3, 2)
        flat = np.abs(np.cross(np.c_[t[:, 1] - t[:, 0], np.zeros(len(t))], np.c_[t[:, 2] - t[:, 0], np.zeros(len(t))])[:, 2]).sum() / 2
        k = math.sqrt(area[mine].sum() / max(flat, 1e-9)) * np.median(sharp[corner[ls]])
        uv[ls] = (uv[ls] - uv[ls].min(0)) * k + (n * 10, 0)  # apart, so the packer sees them as separate
    me.uv_layers[0].uv.foreach_set("vector", uv.ravel())
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    me.uv_layers[0].uv.foreach_get("vector", (uv := np.zeros(2 * len(me.loops), np.float32)))
    uv = uv.reshape(-1, 2)
    uv = (uv - uv.min(0)) / (uv.max(0) - uv.min(0)).max() * (1 - low - 2 * margin)
    me.uv_layers[0].uv.foreach_set("vector", (uv + (margin, low + margin)).ravel().astype(np.float32))


class Flat:
    """The picture's points: which triangle each lies on, and where."""

    def __init__(self, v, f, uv, size):
        self.v, self.f, self.uv, self.size = v, f, uv, size
        tri, bary = np.full((size, size), -1), np.zeros((size, size, 3), np.float32)
        for k, t in enumerate(uv * size - 0.5):
            lo, hi = np.maximum(np.floor(t.min(0)).astype(int), 0), np.minimum(np.ceil(t.max(0)).astype(int) + 1, size)
            if (hi <= lo).any():
                continue
            gx, gy = np.meshgrid(np.arange(lo[0], hi[0]), np.arange(lo[1], hi[1]))
            (ax, ay), (bx, by), (cx, cy) = t
            det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
            if abs(det) < 1e-9:
                continue
            b = ((gx - ax) * (cy - ay) - (cx - ax) * (gy - ay)) / det
            c = ((bx - ax) * (gy - ay) - (gx - ax) * (by - ay)) / det
            a = 1 - b - c
            on = (a > -1e-4) & (b > -1e-4) & (c > -1e-4)
            tri[gy[on], gx[on]] = k
            bary[gy[on], gx[on]] = np.stack([a, b, c], -1)[on]
        self.on = tri >= 0
        self.tri, self.bary = tri[self.on], bary[self.on]
        self.p = (v[f[self.tri]] * self.bary[..., None]).sum(1)

    def frame(self, n):
        """The three directions a leaning is told in, as three.js works them out from the picture's own lie."""
        q, t = self.v[self.f[self.tri]], self.uv[self.tri]
        nn = unit((n[self.f[self.tri]] * self.bary[..., None]).sum(1))
        q0, q1, s0, s1 = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0], t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
        a, b = np.cross(q1, nn), np.cross(nn, q0)
        tt, bb = a * s0[:, :1] + b * s1[:, :1], a * s0[:, 1:] + b * s1[:, 1:]
        s = 1 / np.sqrt(np.maximum(np.maximum((tt * tt).sum(1), (bb * bb).sum(1)), 1e-20))[:, None]
        return tt * s, bb * s, nn

    def picture(self, values):
        """Values at the points, spread into the empty places so edges don't bleed."""
        out = np.zeros((self.size, self.size, values.shape[1]), np.float32)
        out[self.on] = values
        return self.spread(out, self.on)

    @staticmethod
    def spread(img, on):
        i = distance_transform_edt(~on, return_distances=False, return_indices=True)
        return img[tuple(i)]


# ---------------------------------------------------------------- hair
class Hair:
    """Short strokes that lie along a direction: noise, smeared along the way it's combed."""

    def __init__(self, seed=1, n=64):
        r = np.random.default_rng(seed)
        self.n, self.g = n, r.random((n, n, n)).astype(np.float32)

    def noise(self, p):
        return map_coordinates(self.g, np.moveaxis(p, -1, 0) % self.n, order=1, mode="grid-wrap")

    def at(self, p, way, fine, long, steps=7):
        """`fine` is how thick a tuft is and `long` how far it runs, m. 0 to 1, a half on the whole."""
        out = np.zeros(len(p), np.float32)
        for s in np.linspace(-0.5, 0.5, 2 * steps + 1):
            out += self.noise((p + way * s * long) / fine) * (1 - abs(s) * 1.2)
        out /= sum(1 - abs(s) * 1.2 for s in np.linspace(-0.5, 0.5, 2 * steps + 1))
        return np.clip(0.5 + (out - 0.5) * math.sqrt(2 * steps + 1) * 0.55, 0, 1)
