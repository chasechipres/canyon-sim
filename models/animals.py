"""Mule deer, elk and moose for the canyon. Each is built from tapered pieces, melted into one skin, then thinned out: a shape for
close by and a plainer one for further off, with a bull's or buck's antlers apart. Real size for a grown cow or doe, in metres:
shoulder heights are the middle of what the National Park Service gives for each (see README.md). x runs forward, y to the left,
z up. Nothing is animated here. `_RIG` says how each corner moves, and the app's shader moves it (src/explore/beasts.ts): which leg (1 to 4: front left,
front right, back left, back right), how far it goes along with that leg, with the neck, and with the head."""
import math

import bpy
import numpy as np
from mathutils.kdtree import KDTree

from kit import fresh, noise, tube
from plant import export

SIDES = 14


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def curve(rows, steps=5):
    """A smooth line through rows of numbers (Catmull-Rom)."""
    r = np.asarray(rows, float)
    p = np.vstack([2 * r[0] - r[1], r, 2 * r[-1] - r[-2]])
    out = []
    for k in range(1, len(p) - 2):
        a, b, c, d = p[k - 1 : k + 3]
        for t in np.arange(steps) / steps:
            out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - 3 * c + d - a) * t ** 3))
    return np.array(out + [r[-1]])


def piece(rows, steps=5):
    """A closed skin round a line. Each row: x, y, z, half its height, half its width."""
    r = curve(rows, steps)
    r[:, 3:] = np.maximum(r[:, 3:], 0.006)
    c, t = r[:, :3], np.gradient(r[:, :3], axis=0)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    # Round ends.
    first, last = r[0].copy(), r[-1].copy()
    ends = lambda q, d: [np.concatenate([q[:3] + d * q[3:].min() * s, q[3:] * math.sqrt(1 - s * s)]) for s in (0.55, 0.9)]
    r = np.vstack([ends(first, -t[0])[::-1], r, ends(last, t[-1])])
    t = np.vstack([t[:1], t[:1], t, t[-1:], t[-1:]])
    g = np.linspace(0, 2 * math.pi, SIDES, endpoint=False)
    v, f = [], []
    for q, d in zip(r, t):
        side = np.cross([0, 0, 1.0], d) if abs(d[2]) < 0.93 else np.array([0, 1.0, 0]) - d * d[1]
        side /= np.linalg.norm(side)
        up = np.cross(d, side)
        v += [q[:3] + side * math.cos(a) * q[4] + up * math.sin(a) * q[3] for a in g]
    n = SIDES
    for k in range(len(r) - 1):
        f += [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for i in range(n)]
    f += [tuple(range(n))[::-1], tuple(range((len(r) - 1) * n, len(r) * n))]
    return np.array(v), f


def mirror(rows):
    return [(x, -y, *rest) for x, y, *rest in rows]


class Beast:
    """`parts` by name, as rows for piece(). Legs are front, back; the app needs where they turn: hip and knee, x and z."""

    def __init__(self, name, parts, colour, eye, turns, voxel, near, far):
        self.name, self.parts, self.colour, self.eye, self.turns, self.voxel, self.near, self.far = name, parts, colour, eye, turns, voxel, near, far

    def skin(self):
        v, f = [], []
        for name, rows in self.parts.items():
            for r in ([rows, mirror(rows)] if name in ("front", "back", "ear") else [rows]):
                a, b = piece(r)
                f += [tuple(i + sum(map(len, v)) for i in q) for q in b]
                v.append(a)
        me = bpy.data.meshes.new("raw")
        me.from_pydata(np.concatenate(v).tolist(), [], f)
        ob = bpy.data.objects.new("raw", me)
        bpy.context.scene.collection.objects.link(ob)
        m = ob.modifiers.new("melt", "REMESH")
        m.mode, m.voxel_size = "VOXEL", self.voxel
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(ob)
        ob = bpy.data.objects.new("skin", me)
        bpy.context.scene.collection.objects.link(ob)
        # Where the pieces meet, muscle runs from one to the next; thin legs and ears keep their shape.
        names, tree = self.labels()
        knee = max(k[1][1] for k in self.turns)
        thick = ob.vertex_groups.new(name="thick")
        for p in me.vertices:
            part = names[tree.find(p.co)[1]]
            up = 1.0 if part in ("torso", "neck") else float(smooth(knee + 0.1, knee + 0.45 * (self.turns[0][0][1] - knee), p.co.z)) if part in ("front", "back") else 0.0
            if up:
                thick.add([p.index], up, "REPLACE")
        m = ob.modifiers.new("muscle", "SMOOTH")
        m.factor, m.iterations, m.vertex_group = 0.5, 60, "thick"
        m = ob.modifiers.new("soft", "SMOOTH")
        m.factor, m.iterations = 0.5, 4
        return ob

    def thin(self, ob, most):
        """The skin with about `most` triangles."""
        dep = bpy.context.evaluated_depsgraph_get()
        have = sum(len(p.vertices) - 2 for p in ob.evaluated_get(dep).data.polygons)
        m = ob.modifiers.new("thin", "DECIMATE")
        m.ratio, m.use_symmetry, m.symmetry_axis = most / have, True, "Y"
        dep = bpy.context.evaluated_depsgraph_get()
        me = ob.evaluated_get(dep).to_mesh()
        me.calc_loop_triangles()
        v = np.array([p.co[:] for p in me.vertices])
        f = np.array([t.vertices[:] for t in me.loop_triangles])
        ob.evaluated_get(dep).to_mesh_clear()
        ob.modifiers.remove(m)
        return v, f

    def rig(self, v):
        """Leg, share of it, of the neck and of the head for each corner, from where it is."""
        out = np.zeros((len(v), 4), np.float32)
        legs = [self.parts["front"], mirror(self.parts["front"]), self.parts["back"], mirror(self.parts["back"])]
        best = np.zeros(len(v))
        for k, rows in enumerate(legs):
            c = curve(rows, 8)
            d = np.linalg.norm(v[:, None, :3] - c[None, :, :3], axis=2) / np.maximum(c[None, :, 3], 0.03)
            hip = self.turns[k // 2][0][1]
            knee = self.turns[k // 2][1][1]
            w = (1 - smooth(1.05, 1.6, d.min(1))) * (1 - smooth(knee + 0.35 * (hip - knee), hip, v[:, 2]))
            w = np.maximum(w, (v[:, 2] < knee) * (np.sign(rows[-1][1]) == np.sign(v[:, 1])) * (abs(v[:, 0] - rows[-1][0]) < 0.25 * hip))
            take = w > best
            out[take, 0], out[take, 1], best[take] = k + 1, w[take], w[take]
        n = curve(self.parts["neck"], 8)[:, :3]
        a, b = n[0], n[-1]
        along = (v[:, :3] - a) @ (b - a) / ((b - a) @ (b - a))
        out[:, 2] = smooth(0.05, 0.6, along) * (v[:, 0] > a[0] - 0.05)
        out[:, 3] = smooth(0.82, 1.0, along)
        return out

    def make(self):
        ob = self.skin()
        for name, most in ((self.name, self.near), (self.name + "-far", self.far)):
            v, f = self.thin(ob, most)
            tree = self.labels()
            part = [tree[0][tree[1].find(p)[1]] for p in v]
            col = self.colour(v, np.array(part))
            rig = self.rig(v)
            if most == self.near:
                # Eyes, as beads.
                for s in (1, -1):
                    e = np.array(self.eye) * (1, s, 1)
                    g = np.linspace(0, 2 * math.pi, 6, endpoint=False)
                    r = self.eye_size
                    ball = np.array([e + r * np.array([math.cos(a), 0.25 * s, math.sin(a)]) for a in g] + [e + (0, 0.75 * r * s, 0)])
                    i = len(v)
                    f = np.vstack([f, [(i + k, i + (k + 1) % 6, i + 6) if s < 0 else (i + (k + 1) % 6, i + k, i + 6) for k in range(6)]])
                    v, col = np.vstack([v, ball]), np.vstack([col, np.full((7, 3), 0.006)])
                    rig = np.vstack([rig, np.tile([0, 0, 1, 1], (7, 1))])
            put(name, v, f, col, rig)
        bpy.data.objects.remove(ob)
        print(f"  {self.name} turns: hips and knees {self.turns}, neck {self.parts['neck'][0][:3]}, head {self.parts['neck'][-1][:3]}")

    eye_size = 0.016

    def labels(self):
        names, pts = [], []
        for name, rows in self.parts.items():
            for r in ([rows, mirror(rows)] if name in ("front", "back", "ear") else [rows]):
                p, _ = piece(r)
                names += [name] * len(p)
                pts += list(p)
        t = KDTree(len(pts))
        for i, p in enumerate(pts):
            t.insert(p, i)
        t.balance()
        return names, t


def put(name, v, f, col, rig):
    me = bpy.data.meshes.new(name)
    me.from_pydata(np.asarray(v).tolist(), [], np.asarray(f).tolist())
    me.color_attributes.new("COLOR", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.hstack([np.clip(col, 0, 1), np.ones((len(v), 1))]).astype(np.float32).ravel())
    me.attributes.new("_RIG", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.asarray(rig, np.float32).ravel())
    for p in me.polygons:
        p.use_smooth = True
    me.validate()
    bpy.context.scene.collection.objects.link(bpy.data.objects.new(name, me))
    print(f"{name}: {len(v)} corners, {len(f)} triangles")


def paint(v, seed):
    """Coats aren't one flat colour: a little lighter and darker in patches."""
    n = noise((64, 64), (5, 5), seed)
    return 1 + 0.16 * n[(np.abs(v[:, 0]) * 40).astype(int) % 64, (np.abs(v[:, 2] + 0.4 * v[:, 1]) * 40).astype(int) % 64][:, None]


def over(col, share, new):
    return col * (1 - share[:, None]) + np.asarray(new) * share[:, None]


is_ = lambda part, *names: np.isin(part, names).astype(float)

# ---------------------------------------------------------------- mule deer: big ears, white rump, thin tail with a black tip
DEER = dict(
    torso=[(-0.585, 0, 0.85, 0.10, 0.075), (-0.52, 0, 0.83, 0.16, 0.125), (-0.36, 0, 0.805, 0.20, 0.16), (-0.10, 0, 0.775, 0.195, 0.17), (0.15, 0, 0.765, 0.205, 0.165), (0.34, 0, 0.785, 0.215, 0.145), (0.47, 0, 0.80, 0.165, 0.11), (0.54, 0, 0.81, 0.09, 0.07)],
    neck=[(0.26, 0, 0.84, 0.12, 0.08), (0.38, 0, 0.90, 0.135, 0.085), (0.50, 0, 1.00, 0.108, 0.07), (0.60, 0, 1.14, 0.083, 0.058), (0.67, 0, 1.27, 0.07, 0.052)],
    head=[(0.65, 0, 1.315, 0.06, 0.055), (0.72, 0, 1.325, 0.082, 0.068), (0.81, 0, 1.29, 0.066, 0.053), (0.90, 0, 1.25, 0.044, 0.036), (0.965, 0, 1.225, 0.032, 0.029)],
    ear=[(0.665, 0.045, 1.365, 0.022, 0.018), (0.645, 0.115, 1.43, 0.05, 0.017), (0.62, 0.185, 1.495, 0.046, 0.013), (0.60, 0.235, 1.54, 0.014, 0.008)],
    tail=[(-0.61, 0, 0.86, 0.022, 0.028), (-0.655, 0, 0.78, 0.02, 0.026), (-0.665, 0, 0.68, 0.02, 0.024)],
    front=[(0.32, 0.085, 0.80, 0.11, 0.055), (0.335, 0.098, 0.63, 0.062, 0.042), (0.335, 0.098, 0.46, 0.033, 0.029), (0.345, 0.098, 0.405, 0.034, 0.029), (0.333, 0.098, 0.25, 0.018, 0.0165), (0.335, 0.098, 0.12, 0.021, 0.018), (0.355, 0.098, 0.055, 0.02, 0.018), (0.372, 0.098, 0.018, 0.028, 0.021)],
    back=[(-0.38, 0.09, 0.82, 0.15, 0.065), (-0.38, 0.105, 0.68, 0.125, 0.06), (-0.41, 0.105, 0.56, 0.082, 0.045), (-0.46, 0.104, 0.485, 0.05, 0.032), (-0.505, 0.102, 0.43, 0.034, 0.024), (-0.495, 0.10, 0.31, 0.022, 0.0185), (-0.465, 0.10, 0.13, 0.021, 0.018), (-0.45, 0.10, 0.055, 0.02, 0.018), (-0.432, 0.10, 0.018, 0.028, 0.021)],
)


def deer_coat(v, part):
    x, y, z = v.T
    c = np.tile([0.215, 0.135, 0.078], (len(v), 1)) * paint(v, 3)
    c = over(c, is_(part, "torso") * (1 - smooth(0.58, 0.68, z)) * (abs(y) < 0.13), (0.42, 0.36, 0.28))  # belly
    c = over(c, is_(part, "torso", "back") * smooth(0.10, 0.17, np.maximum(0, -x - 0.41) + 0.02 * (abs(y) < 0.1)) * smooth(0.62, 0.72, z), (0.58, 0.54, 0.46))  # rump
    c = over(c, is_(part, "tail"), (0.50, 0.46, 0.38))
    c = over(c, is_(part, "tail") * (z < 0.72), (0.02, 0.017, 0.015))
    c = over(c, is_(part, "neck") * smooth(0.02, 0.06, 1.0 + 1.25 * (x - 0.5) - z) * 0.7, (0.40, 0.34, 0.26))  # throat
    c = over(c, is_(part, "head") * smooth(0.80, 0.90, x), (0.45, 0.40, 0.33))  # muzzle
    c = over(c, is_(part, "head") * smooth(1.33, 1.38, z), (0.07, 0.048, 0.035))  # forehead
    c = over(c, is_(part, "head") * smooth(0.945, 0.965, x) * (z > 1.215), (0.012, 0.011, 0.011))
    c = over(c, is_(part, "ear") * 0.35, (0.10, 0.075, 0.055))
    c = over(c, is_(part, "front", "back") * (1 - smooth(0.3, 0.6, z)) * 0.4, (0.30, 0.22, 0.14))
    return over(c, is_(part, "front", "back") * (z < 0.04), (0.02, 0.017, 0.015))


# ---------------------------------------------------------------- elk: heavy dark neck, tan body, pale rump
ELK = dict(
    torso=[(-0.84, 0, 1.16, 0.15, 0.11), (-0.75, 0, 1.13, 0.23, 0.175), (-0.52, 0, 1.095, 0.285, 0.225), (-0.12, 0, 1.055, 0.285, 0.24), (0.22, 0, 1.05, 0.30, 0.235), (0.50, 0, 1.085, 0.315, 0.205), (0.68, 0, 1.12, 0.235, 0.15), (0.78, 0, 1.13, 0.12, 0.09)],
    neck=[(0.36, 0, 1.14, 0.18, 0.13), (0.54, 0, 1.23, 0.205, 0.135), (0.74, 0, 1.38, 0.18, 0.115), (0.90, 0, 1.56, 0.14, 0.09), (1.00, 0, 1.73, 0.105, 0.078)],
    head=[(0.96, 0, 1.79, 0.085, 0.078), (1.05, 0, 1.80, 0.112, 0.093), (1.18, 0, 1.755, 0.092, 0.072), (1.32, 0, 1.695, 0.062, 0.052), (1.425, 0, 1.655, 0.05, 0.045)],
    ear=[(0.975, 0.06, 1.86, 0.026, 0.02), (0.94, 0.135, 1.91, 0.048, 0.018), (0.905, 0.20, 1.955, 0.04, 0.014), (0.88, 0.245, 1.985, 0.012, 0.008)],
    tail=[(-0.88, 0, 1.17, 0.03, 0.035), (-0.92, 0, 1.08, 0.022, 0.028), (-0.925, 0, 1.03, 0.012, 0.015)],
    front=[(0.45, 0.12, 1.08, 0.16, 0.08), (0.47, 0.138, 0.85, 0.09, 0.062), (0.47, 0.138, 0.62, 0.05, 0.044), (0.485, 0.138, 0.545, 0.052, 0.044), (0.465, 0.138, 0.34, 0.028, 0.025), (0.47, 0.138, 0.16, 0.034, 0.029), (0.50, 0.138, 0.075, 0.032, 0.029), (0.525, 0.138, 0.025, 0.045, 0.036)],
    back=[(-0.54, 0.125, 1.12, 0.215, 0.095), (-0.54, 0.145, 0.93, 0.18, 0.088), (-0.575, 0.145, 0.77, 0.12, 0.066), (-0.645, 0.144, 0.665, 0.074, 0.048), (-0.71, 0.142, 0.585, 0.05, 0.036), (-0.70, 0.14, 0.42, 0.033, 0.028), (-0.655, 0.14, 0.18, 0.033, 0.029), (-0.635, 0.14, 0.075, 0.032, 0.029), (-0.61, 0.14, 0.025, 0.045, 0.036)],
)


def elk_coat(v, part):
    x, y, z = v.T
    c = np.tile([0.30, 0.195, 0.108], (len(v), 1)) * paint(v, 5)
    c = over(c, smooth(0.42, 0.72, x + 0.25 * (z - 1.1)) * is_(part, "torso", "neck", "head", "ear"), np.array([0.095, 0.052, 0.03]) * paint(v, 6))
    c = over(c, is_(part, "head") * smooth(1.05, 1.3, x) * 0.5, (0.17, 0.105, 0.065))
    c = over(c, is_(part, "torso") * (1 - smooth(0.76, 0.90, z)) * 0.75, (0.10, 0.06, 0.036))  # dark belly
    c = over(c, is_(part, "torso", "back", "tail") * smooth(0.0, 0.10, -x - 0.665 + 0.12 * smooth(1.0, 1.3, z) - 0.25 * abs(y)) * smooth(0.82, 0.94, z), (0.58, 0.45, 0.29))  # rump
    c = over(c, is_(part, "front", "back") * (1 - smooth(0.62, 0.95, z)), np.array([0.105, 0.062, 0.038]) * paint(v, 7))
    c = over(c, is_(part, "head") * smooth(1.40, 1.425, x), (0.012, 0.011, 0.011))
    return over(c, is_(part, "front", "back") * (z < 0.055), (0.02, 0.017, 0.015))


# ---------------------------------------------------------------- moose: long legs, a hump at the shoulder, a long drooping nose
MOOSE = dict(
    torso=[(-0.96, 0, 1.38, 0.16, 0.12), (-0.86, 0, 1.36, 0.25, 0.195), (-0.58, 0, 1.34, 0.315, 0.25), (-0.15, 0, 1.345, 0.34, 0.275), (0.22, 0, 1.40, 0.375, 0.27), (0.48, 0, 1.455, 0.395, 0.225), (0.70, 0, 1.44, 0.29, 0.17), (0.82, 0, 1.42, 0.15, 0.10)],
    neck=[(0.44, 0, 1.49, 0.24, 0.15), (0.62, 0, 1.52, 0.26, 0.15), (0.84, 0, 1.57, 0.225, 0.13), (1.02, 0, 1.65, 0.18, 0.11), (1.15, 0, 1.73, 0.14, 0.098)],
    head=[(1.12, 0, 1.79, 0.105, 0.095), (1.23, 0, 1.79, 0.14, 0.108), (1.40, 0, 1.70, 0.125, 0.085), (1.57, 0, 1.585, 0.115, 0.08), (1.70, 0, 1.48, 0.105, 0.085), (1.77, 0, 1.40, 0.07, 0.065)],
    bell=[(1.14, 0, 1.56, 0.06, 0.03), (1.155, 0, 1.45, 0.045, 0.022), (1.15, 0, 1.36, 0.02, 0.014)],
    ear=[(1.115, 0.075, 1.88, 0.03, 0.022), (1.075, 0.145, 1.955, 0.052, 0.02), (1.045, 0.20, 2.025, 0.042, 0.016), (1.03, 0.235, 2.07, 0.012, 0.009)],
    tail=[(-1.02, 0, 1.38, 0.025, 0.03), (-1.05, 0, 1.31, 0.018, 0.022)],
    front=[(0.44, 0.13, 1.42, 0.19, 0.09), (0.46, 0.155, 1.12, 0.10, 0.07), (0.465, 0.155, 0.83, 0.056, 0.05), (0.48, 0.155, 0.745, 0.058, 0.05), (0.46, 0.155, 0.46, 0.034, 0.031), (0.465, 0.155, 0.19, 0.042, 0.036), (0.50, 0.155, 0.085, 0.04, 0.036), (0.53, 0.155, 0.03, 0.058, 0.044)],
    back=[(-0.62, 0.135, 1.38, 0.23, 0.10), (-0.62, 0.16, 1.16, 0.19, 0.095), (-0.655, 0.16, 0.98, 0.128, 0.072), (-0.74, 0.158, 0.85, 0.08, 0.054), (-0.82, 0.155, 0.755, 0.056, 0.042), (-0.81, 0.155, 0.52, 0.039, 0.033), (-0.755, 0.155, 0.21, 0.041, 0.036), (-0.73, 0.155, 0.085, 0.04, 0.036), (-0.70, 0.155, 0.03, 0.058, 0.044)],
)


def moose_coat(v, part):
    x, y, z = v.T
    c = np.tile([0.062, 0.038, 0.025], (len(v), 1)) * paint(v, 9)
    c = over(c, is_(part, "torso") * smooth(1.62, 1.82, z) * 0.6, (0.125, 0.082, 0.05))  # the hump is paler
    c = over(c, is_(part, "head") * smooth(1.35, 1.65, x) * 0.6, (0.115, 0.082, 0.058))
    c = over(c, is_(part, "front", "back") * (1 - smooth(0.72, 1.05, z)), np.array([0.21, 0.165, 0.125]) * paint(v, 10))  # pale legs
    c = over(c, is_(part, "ear") * 0.4, (0.12, 0.085, 0.06))
    return over(c, is_(part, "front", "back") * (z < 0.07), (0.02, 0.017, 0.015))


# ---------------------------------------------------------------- antlers, by themselves: only some wear them, and only part of the year
BONE, TIP = np.array([0.20, 0.135, 0.08]), np.array([0.62, 0.54, 0.42])


def antlers(name, beams, palms=()):
    """Tapered beams and points on the left, mirrored. Rows: x, y, z, thickness."""
    v, f, c = [], [], []
    n = 0
    for s in (1, -1):
        for rows in beams:
            r = curve(rows, 3)
            a, b, uv, _ = tube(r[:, :3] * (1, s, 1), np.maximum(r[:, 3], 0.003), 5)
            v.append(a)
            f.append((b if s > 0 else b[:, ::-1]) + n)
            along = uv[:, 1:] / uv[:, 1].max()
            c.append(BONE * (1 - along ** 3) + TIP * along ** 3)
            n += len(a)
        for rim in palms:
            p = np.array(rim, float) * (1, s, 1)
            mid = p.mean(0)
            q = np.vstack([p, [mid + (0, 0, -0.03)]])
            m = len(p)
            up = [(i, (i + 1) % m, m) for i in range(m)]
            thick = np.vstack([q, q + (0, 0, -0.022)])
            v.append(thick)
            low = [(a + m + 1, c_ + m + 1, b + m + 1) for a, b, c_ in up]
            edge = [t for i in range(m) for t in ((i, i + m + 1, (i + 1) % m), ((i + 1) % m, i + m + 1, (i + 1) % m + m + 1))]
            face = np.array(up + low + edge)
            f.append((face if s > 0 else face[:, ::-1]) + n)
            c.append(np.tile(BONE * 1.15, (len(thick), 1)))
            n += len(thick)
    v = np.concatenate(v)
    put(name, v, np.concatenate(f), np.concatenate(c), np.tile([0, 0, 1, 1], (len(v), 1)))


def points(beam, at, tips, thick):
    """Points from places along a beam (0 to 1) to their tips."""
    r = curve(beam, 8)
    out = []
    for share, tip in zip(at, tips):
        root = r[int(share * (len(r) - 1))]
        mid = (root[:3] * 0.55 + np.array(tip) * 0.45) + (0.02, 0, -0.02)
        out.append([(*root[:3], thick), (*mid, thick * 0.75), (*tip, 0.003)])
    return out


def all_antlers():
    b = [(0.70, 0.035, 1.385, 0.017), (0.65, 0.10, 1.50, 0.015), (0.64, 0.20, 1.62, 0.014), (0.70, 0.27, 1.73, 0.012), (0.79, 0.29, 1.83, 0.004)]
    antlers("deer-antlers", [b, [(0.65, 0.205, 1.625, 0.012), (0.60, 0.24, 1.74, 0.01), (0.60, 0.25, 1.87, 0.004)], *points(b, [0.12, 0.78], [(0.73, 0.06, 1.47), (0.70, 0.31, 1.86)], 0.009), [(0.60, 0.24, 1.74, 0.009), (0.55, 0.27, 1.80, 0.006), (0.52, 0.28, 1.87, 0.003)]])
    b = [(1.02, 0.05, 1.885, 0.03), (0.93, 0.15, 2.02, 0.027), (0.80, 0.30, 2.22, 0.025), (0.63, 0.42, 2.45, 0.022), (0.50, 0.44, 2.68, 0.016), (0.42, 0.38, 2.88, 0.005)]
    antlers("elk-antlers", [b, *points(b, [0.03, 0.12, 0.33, 0.56, 0.76], [(1.30, 0.13, 2.02), (1.23, 0.21, 2.13), (1.08, 0.40, 2.42), (0.94, 0.52, 2.74), (0.70, 0.50, 2.90)], 0.018)])
    b = [(1.17, 0.07, 1.90, 0.032), (1.15, 0.24, 1.93, 0.03), (1.12, 0.40, 2.00, 0.034)]
    rim = [(1.17, 0.36, 1.985), (1.25, 0.52, 2.03), (1.20, 0.68, 2.14), (1.08, 0.78, 2.24), (0.93, 0.76, 2.30), (0.83, 0.64, 2.27), (0.86, 0.50, 2.16), (1.00, 0.38, 2.04)]
    tips = [[(*rim[k], 0.02), (*((np.array(rim[k]) + tip) / 2 + (0, 0, -0.01)), 0.016), (*tip, 0.004)] for k, tip in [(1, (1.42, 0.58, 2.12)), (2, (1.33, 0.80, 2.24)), (3, (1.15, 0.93, 2.36)), (4, (0.95, 0.90, 2.43)), (5, (0.76, 0.72, 2.42))]]
    front = [[(1.17, 0.30, 1.96, 0.022), (1.32, 0.36, 1.98, 0.018), (1.46, 0.36, 2.06, 0.004)], [(1.30, 0.35, 1.98, 0.014), (1.40, 0.44, 2.02, 0.010), (1.47, 0.49, 2.09, 0.003)]]
    antlers("moose-antlers", [b, *tips, *front], [rim])


if __name__ == "__main__":
    fresh()
    deer = Beast("deer", DEER, deer_coat, (0.795, 0.058, 1.318), (((0.33, 0.80), (0.342, 0.42)), ((-0.38, 0.82), (-0.50, 0.44))), 0.011, 3200, 420)
    elk = Beast("elk", ELK, elk_coat, (1.155, 0.081, 1.80), (((0.46, 1.08), (0.482, 0.56)), ((-0.54, 1.12), (-0.708, 0.60))), 0.016, 3300, 420)
    elk.eye_size = 0.02
    moose = Beast("moose", MOOSE, moose_coat, (1.345, 0.093, 1.775), (((0.45, 1.42), (0.477, 0.76)), ((-0.62, 1.38), (-0.818, 0.77))), 0.018, 3200, 420)
    moose.eye_size = 0.021
    for b in (deer, elk, moose):
        b.make()
    all_antlers()
    export("animals.glb")
