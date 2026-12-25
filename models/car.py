"""A small off-road wagon to drive in the canyon. It's nobody's: the shape is made up here, with no badge and no maker's lines.
Real size, in metres. x runs forward, y to the left, z up, and it stands on z = 0. The wheel is a shape of its own, around its
middle, so the app can turn it. `COLOR` is the paint and `_KIND` what each corner is made of (see KINDS)."""
import math

import bpy
import bmesh  # only there once bpy is
import numpy as np

from kit import fresh
from plant import export

KINDS = dict(matte=0, paint=1, glass=2, metal=3, lamp=4, tail=5)
PAINT, BLACK, GREY, GLASS = (0.075, 0.17, 0.155), (0.018, 0.018, 0.02), (0.36, 0.37, 0.38), (0.012, 0.017, 0.02)
WHEELS, TYRE = (1.33, -1.30), 0.39


def finish(ob, kind, color, bevel=0.0, steps=2, smooth=True):
    bpy.context.view_layer.objects.active = ob
    if bevel:
        m = ob.modifiers.new("b", "BEVEL")
        m.width, m.segments, m.limit_method, m.angle_limit = bevel, steps, "ANGLE", math.radians(28)
        m.harden_normals = True
    ob["kind"], ob["color"] = KINDS[kind], color
    for p in ob.data.polygons:
        p.use_smooth = smooth
    return ob


def shape(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], faces)
    me.update()
    b = bmesh.new()
    b.from_mesh(me)
    bmesh.ops.recalc_face_normals(b, faces=b.faces)
    b.to_mesh(me)
    b.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def loft(name, rings):
    """Rings of corners, each joined to the next, and closed at both ends."""
    n = len(rings[0])
    f = [tuple(range(n)), tuple(range(len(rings) * n - 1, (len(rings) - 1) * n - 1, -1))]
    return shape(name, [p for r in rings for p in r], f + [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for k in range(len(rings) - 1) for i in range(n)])


def box(name, x0, x1, y0, y1, z0, z1):
    v = [(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    return shape(name, v, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])


def drum(name, x, y0, y1, z, r, sides=28):
    v = [(x + r * math.cos(a), y, z + r * math.sin(a)) for y in (y0, y1) for a in np.linspace(0, 2 * math.pi, sides, endpoint=False)]
    return shape(name, v, [tuple(range(sides)), tuple(range(2 * sides - 1, sides - 1, -1))] + [(k, (k + 1) % sides, sides + (k + 1) % sides, sides + k) for k in range(sides)])


def cut(ob, by):
    bpy.context.view_layer.objects.active = ob
    m = ob.modifiers.new("cut", "BOOLEAN")
    m.object, m.operation, m.solver = by, "DIFFERENCE", "EXACT"
    bpy.ops.object.modifier_apply(modifier="cut")
    bpy.data.objects.remove(by)


def pane(name, corners, u0, u1, v0, v1, out):
    """Part of a four-sided face, by share along and up it, lifted off by `out`."""
    a, b, c, d = map(np.asarray, corners)  # low back, low front, high front, high back
    at = lambda u, v: (a * (1 - u) + b * u) * (1 - v) + (d * (1 - u) + c * u) * v
    n = np.cross(b - a, d - a)
    n = n / np.linalg.norm(n) * out
    p = [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)]
    return shape(name, [q + n for q in p] + [q - n for q in p], [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)])


def body():
    # Below the windows: straight sides, a shoulder, and a nose that narrows. Each row is x, half the width, and the height of the top.
    rows = [(-2.12, 0.86, 1.05), (-2.05, 0.90, 1.085), (0.92, 0.90, 1.105), (1.15, 0.90, 1.09), (1.70, 0.885, 1.045), (1.98, 0.855, 0.99), (2.05, 0.83, 0.94)]
    rings = []
    for x, w, top in rows:
        up = [(w - 0.035, 0.46), (w, 0.62), (w, top - 0.085), (w - 0.055, top)]
        rings.append([(x, y, z) for y, z in up] + [(x, -y, z) for y, z in reversed(up)])
    hull = loft("hull", rings)
    for x in WHEELS:
        for s in (1, -1):
            cut(hull, drum("arch", x, s * 0.50, s * 1.2, TYRE + 0.02, TYRE + 0.09))
    finish(hull, "paint", PAINT, 0.045, 3)
    # Windows and roof.
    low = [(-2.02, 0.835, 1.07), (0.86, 0.835, 1.09)]
    high = [(-1.86, 0.70, 1.70), (0.16, 0.70, 1.72)]
    b0, f0, b1, f1 = *low, *high
    m = lambda p: (p[0], -p[1], p[2])
    v = [b0, f0, f1, b1, m(b0), m(f0), m(f1), m(b1)]
    finish(shape("cabin", v, [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]), "paint", PAINT, 0.07, 3)
    for s in (1, -1):
        q = [(p[0], s * p[1], p[2]) for p in (b0, f0, f1, b1)]
        for k, (u0, u1) in enumerate([(0.05, 0.31), (0.345, 0.625), (0.66, 0.945)]):
            g = pane(f"side{k}", q, u0, u1, 0.10, 0.86, 0.012)
            finish(g, "glass", GLASS, 0.018, 2)
    finish(pane("screen", (m(f0), f0, f1, m(f1)), 0.07, 0.93, 0.08, 0.90, 0.014), "glass", GLASS, 0.02, 2)
    finish(pane("rear", (b0, m(b0), m(b1), b1), 0.10, 0.90, 0.16, 0.86, 0.014), "glass", GLASS, 0.02, 2)
    # Black trim: round the wheels, along the sills, bumpers.
    for x in WHEELS:
        for s in (1, -1):
            r0, r1, y0, y1, n = TYRE + 0.075, TYRE + 0.145, 0.80, 0.945, 14
            v, f = [], []
            for k, a in enumerate(np.linspace(math.radians(-8), math.radians(188), n)):
                for r, y in ((r0, y0), (r1, y0), (r1 - 0.012, y1), (r0, y1)):
                    v.append((x + r * math.cos(a), s * y, TYRE + 0.02 + r * math.sin(a)))
                if k:
                    f += [(4 * k - 4 + i, 4 * k + i, 4 * k + (i + 1) % 4, 4 * k - 4 + (i + 1) % 4) for i in range(4)]
            f += [(0, 1, 2, 3), (4 * n - 1, 4 * n - 2, 4 * n - 3, 4 * n - 4)]
            finish(shape("flare", v, f), "matte", BLACK, 0.012, 1)
    for s in (1, -1):
        finish(box("sill", -0.84, 0.87, s * 0.80 if s > 0 else -0.925, 0.925 if s > 0 else -0.80, 0.40, 0.55), "matte", BLACK, 0.03, 2)
        finish(box("strip", -0.72, 0.76, *sorted((s * 0.88, s * 0.915)), 0.70, 0.765), "matte", BLACK, 0.012, 1)
        # Doors: seams and handles.
        for x in (-0.60, 0.16, 0.90):
            finish(box("seam", x - 0.006, x + 0.006, *sorted((s * 0.86, s * 0.9035)), 0.58, 1.03), "matte", BLACK)
        for x in (-0.46, 0.32):
            finish(box("handle", x, x + 0.16, *sorted((s * 0.88, s * 0.925)), 0.955, 0.985), "matte", BLACK, 0.01, 1)
        finish(box("mirror", 0.66, 0.80, *sorted((s * 0.84, s * 1.06)), 1.10, 1.27), "matte", BLACK, 0.04, 2)
        # Lamps.
        finish(box("lamp", 1.93, 2.07, *sorted((s * 0.56, s * 0.80)), 0.80, 0.915), "lamp", (0.85, 0.84, 0.78), 0.022, 2)
        finish(box("low", 2.05, 2.145, *sorted((s * 0.58, s * 0.70)), 0.545, 0.60), "lamp", (0.75, 0.7, 0.55), 0.012, 1)
        finish(box("tail", -2.145, -2.03, *sorted((s * 0.70, s * 0.845)), 0.72, 1.0), "tail", (0.34, 0.012, 0.01), 0.02, 2)
        finish(box("rail", -1.70, 0.05, *sorted((s * 0.60, s * 0.635)), 1.755, 1.79), "matte", BLACK, 0.012, 1)
        for x in (-1.55, -0.75, 0.0):
            finish(box("foot", x - 0.03, x + 0.03, *sorted((s * 0.60, s * 0.635)), 1.70, 1.765), "matte", BLACK)
    for x in (-1.35, -0.35):
        finish(box("bar", x - 0.03, x + 0.03, -0.66, 0.66, 1.785, 1.81), "metal", GREY, 0.008, 1)
    finish(box("front", 1.90, 2.14, -0.86, 0.86, 0.42, 0.645), "matte", BLACK, 0.045, 3)
    finish(box("back", -2.20, -1.96, -0.86, 0.86, 0.42, 0.62), "matte", BLACK, 0.045, 3)
    finish(box("plate", 2.135, 2.146, -0.16, 0.16, 0.50, 0.60), "matte", (0.5, 0.5, 0.48))
    finish(box("plate", -2.135, -2.124, -0.16, 0.16, 0.66, 0.76), "matte", (0.5, 0.5, 0.48))
    finish(box("skid", 1.72, 2.06, -0.5, 0.5, 0.34, 0.44), "metal", GREY, 0.03, 2)
    # A plain front: one dark band with two thin bars.
    finish(box("mouth", 1.96, 2.052, -0.53, 0.53, 0.70, 0.915), "matte", (0.01, 0.01, 0.011), 0.02, 2)
    for z in (0.775, 0.845):
        finish(box("slat", 2.03, 2.062, -0.50, 0.50, z - 0.009, z + 0.009), "metal", GREY, 0.005, 1)
    finish(box("under", -1.95, 1.9, -0.70, 0.70, 0.36, 0.60), "matte", BLACK)


def wheel():
    """Around its middle; the side that shows faces +y."""
    w, sides = 0.125, 30
    rings = [(TYRE - 0.13, w - 0.015), (TYRE - 0.10, w), (TYRE - 0.03, w), (TYRE, w - 0.035), (TYRE, -w + 0.035), (TYRE - 0.03, -w), (TYRE - 0.13, -w)]
    v = [(r * math.cos(a), y, r * math.sin(a)) for r, y in rings for a in np.linspace(0, 2 * math.pi, sides, endpoint=False)]
    f = [(k * sides + i, k * sides + (i + 1) % sides, (k + 1) * sides + (i + 1) % sides, (k + 1) * sides + i) for k in range(len(rings) - 1) for i in range(sides)]
    f.append(tuple(range((len(rings) - 1) * sides, len(rings) * sides)))
    finish(shape("tyre", v, f), "matte", (0.022, 0.021, 0.02))
    # Blocks of tread.
    for i in range(sides):
        a, d = 2 * math.pi * (i + 0.5) / sides, 0.026
        y = 0.052 if i % 2 else -0.052
        c = [(TYRE - 0.01, -d), (TYRE - 0.01, d), (TYRE + 0.011, d * 0.8), (TYRE + 0.011, -d * 0.8)]
        p = [(r * math.cos(a) - t * math.sin(a), yy, r * math.sin(a) + t * math.cos(a)) for yy in (y - 0.045, y + 0.045) for r, t in c]
        finish(shape("block", p, [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]), "matte", (0.03, 0.029, 0.027), smooth=False)
    finish(drum("dish", 0, 0.02, 0.055, 0, TYRE - 0.115, 24), "matte", BLACK)
    rim = [(TYRE - 0.112, 0.118), (TYRE - 0.135, 0.128), (TYRE - 0.15, 0.10), (TYRE - 0.15, 0.05)]
    v = [(r * math.cos(a), y, r * math.sin(a)) for r, y in rim for a in np.linspace(0, 2 * math.pi, sides, endpoint=False)]
    finish(shape("rim", v, [(k * sides + i, k * sides + (i + 1) % sides, (k + 1) * sides + (i + 1) % sides, (k + 1) * sides + i) for k in range(3) for i in range(sides)]), "metal", GREY)
    for i in range(6):
        a = 2 * math.pi * i / 6
        p = [(0.05, -0.034), (TYRE - 0.14, -0.024), (TYRE - 0.14, 0.024), (0.05, 0.034)]
        turn = lambda r, t, y: (r * math.cos(a) - t * math.sin(a), y, r * math.sin(a) + t * math.cos(a))
        finish(shape("spoke", [turn(r, t, y) for y in (0.05, 0.10) for r, t in p], [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]), "metal", GREY, 0.008, 1)
    finish(drum("hub", 0, 0.05, 0.112, 0, 0.066, 16), "metal", GREY, 0.01, 1)


def join(name):
    """Everything made since the last join, as one mesh with its colours."""
    dep = bpy.context.evaluated_depsgraph_get()
    pos, col, kind, normal = [], [], [], []
    for ob in list(bpy.context.scene.objects):
        if "kind" not in ob:
            continue
        me = ob.evaluated_get(dep).to_mesh()
        me.calc_loop_triangles()
        ns = me.corner_normals
        for t in me.loop_triangles:
            for c, vi in zip(t.loops, t.vertices):
                pos.append(tuple(me.vertices[vi].co))
                normal.append(tuple(ns[c].vector))
                col.append((*ob["color"], 1))
                kind.append(ob["kind"])
        ob.evaluated_get(dep).to_mesh_clear()
        bpy.data.objects.remove(ob)
    # Corners that agree in everything are one corner.
    key = np.round(np.concatenate([pos, normal, col, np.array(kind)[:, None]], 1), 4)
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    pos, normal, col, kind, back = np.array(pos)[first], np.array(normal)[first], np.array(col)[first], np.array(kind)[first], back.ravel()
    me = bpy.data.meshes.new(name)
    faces = [f for f in back.reshape(-1, 3).tolist() if len(set(f)) == 3]
    me.from_pydata(pos.tolist(), [], faces)
    me.color_attributes.new("COLOR", "FLOAT_COLOR", "POINT").data.foreach_set("color", col.astype(np.float32).ravel())
    me.attributes.new("_KIND", "FLOAT", "POINT").data.foreach_set("value", kind.astype(np.float32))
    for p in me.polygons:
        p.use_smooth = True
    me.normals_split_custom_set_from_vertices(normal.tolist())
    me.update()
    print(f"{name}: {len(pos)} corners, {len(faces)} triangles")
    return me


if __name__ == "__main__":
    fresh()
    body()
    shell = join("car")
    wheel()
    tyre = join("wheel")
    for me in (shell, tyre):
        bpy.context.scene.collection.objects.link(bpy.data.objects.new(me.name, me))
    export("car.glb")
