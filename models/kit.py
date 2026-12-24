"""Shared tools for the model scripts: meshes from arrays, flat pictures rendered by Cycles, shade baked by casting rays,
and export to .glb. Runs inside Blender's own Python package (bpy)."""
import math
import os
import tempfile

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "public", "models")
os.makedirs(OUT, exist_ok=True)


def fresh():
    """An empty scene that renders on the processor, with colours left as they are."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.use_denoising = False
    s.render.film_transparent = True
    s.view_settings.view_transform = "Raw"
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    s.render.image_settings.color_depth = "8"
    return s


class Mesh:
    """Triangles gathered a piece at a time, each corner with any number of extra values."""

    def __init__(self, **extra):
        self.v, self.f, self.x = [], [], {k: [] for k in extra}
        self.size = extra
        self.n = 0

    def add(self, verts, faces, **extra):
        verts = np.asarray(verts, float).reshape(-1, 3)
        self.v.append(verts)
        self.f.append(np.asarray(faces, int).reshape(-1, 3) + self.n)
        for k, w in self.size.items():
            self.x[k].append(np.broadcast_to(np.asarray(extra[k], float), (len(verts), w)))
        self.n += len(verts)

    def arrays(self):
        return np.concatenate(self.v), np.concatenate(self.f), {k: np.concatenate(a) for k, a in self.x.items()}

    def object(self, name="part"):
        v, f, x = self.arrays()
        me = bpy.data.meshes.new(name)
        me.vertices.add(len(v))
        me.vertices.foreach_set("co", v.astype(np.float32).ravel())
        me.loops.add(3 * len(f))
        me.loops.foreach_set("vertex_index", f.astype(np.int32).ravel())
        me.polygons.add(len(f))
        me.polygons.foreach_set("loop_start", np.arange(0, 3 * len(f), 3, dtype=np.int32))
        me.update(calc_edges=True)
        for k, a in x.items():
            pad = np.zeros((len(a), 4), np.float32)
            pad[:, : a.shape[1]] = a
            pad[:, 3] = 1
            me.attributes.new(k, "FLOAT_COLOR", "POINT").data.foreach_set("color", pad.ravel())
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def glow(ob, build):
    """Give an object a material that shows exactly the colour `build` makes, unlit."""
    m = bpy.data.materials.new("flat")
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    out, em = t.nodes.new("ShaderNodeOutputMaterial"), t.nodes.new("ShaderNodeEmission")
    t.links.new(em.outputs[0], out.inputs["Surface"])
    t.links.new(build(t), em.inputs["Color"])
    ob.data.materials.clear()
    ob.data.materials.append(m)


def shaded(attr, reach=0.25, deep=0.8, only=(1, 0, 0)):
    """An attribute's colour, with the channels in `only` darkened where neighbours are close."""
    def build(t):
        a, ao = t.nodes.new("ShaderNodeAttribute"), t.nodes.new("ShaderNodeAmbientOcclusion")
        a.attribute_name = attr
        ao.inputs["Distance"].default_value = reach
        ao.samples = 8
        mix = t.nodes.new("ShaderNodeMix")
        mix.data_type, mix.factor_mode = "VECTOR", "NON_UNIFORM"
        dark = t.nodes.new("ShaderNodeCombineXYZ")
        for k in range(3):
            sub = t.nodes.new("ShaderNodeMath")
            sub.operation = "MULTIPLY_ADD"  # 1 - deep * (1 - ao) where wanted
            sub.inputs[1].default_value = deep * only[k]
            sub.inputs[2].default_value = 1 - deep * only[k]
            t.links.new(ao.outputs["AO"], sub.inputs[0])
            t.links.new(sub.outputs[0], dark.inputs[k])
        mul = t.nodes.new("ShaderNodeVectorMath")
        mul.operation = "MULTIPLY"
        t.nodes.remove(mix)
        t.links.new(a.outputs["Color"], mul.inputs[0])
        t.links.new(dark.outputs[0], mul.inputs[1])
        return mul.outputs[0]
    return build


def facing(t):
    """Which way the surface faces as seen from straight above: x and y of the direction, and z, all moved to 0..1."""
    g, half, add = t.nodes.new("ShaderNodeNewGeometry"), t.nodes.new("ShaderNodeVectorMath"), t.nodes.new("ShaderNodeVectorMath")
    half.operation, add.operation = "SCALE", "ADD"
    half.inputs["Scale"].default_value = 0.5
    add.inputs[1].default_value = (0.5, 0.5, 0.5)
    t.links.new(g.outputs["Normal"], half.inputs[0])
    t.links.new(half.outputs[0], add.inputs[0])
    return add.outputs[0]


def shoot(width, height, wide, samples=48, at=(0, 0)):
    """Photograph the scene from straight above. `wide` is metres across. Returns rows from the top, RGBA 0..1."""
    s = bpy.context.scene
    cam = bpy.data.objects.get("eye")
    if not cam:
        cam = bpy.data.objects.new("eye", bpy.data.cameras.new("eye"))
        s.collection.objects.link(cam)
        s.camera = cam
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = max(wide, wide * height / width)
    cam.data.clip_end = 100
    cam.location = (at[0], at[1], 50)
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = width, height, 100
    s.cycles.samples = samples
    path = os.path.join(tempfile.mkdtemp(), "shot.png")
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return np.asarray(Image.open(path).convert("RGBA"), float) / 255


def bleed(img, rounds=None):
    """Spread colour into the clear parts, so edges don't pick up black when the picture is shrunk."""
    a = img[..., 3:4]
    rgb, w = img[..., :3] * (a > 0.02), (a > 0.02).astype(float)
    out, have = rgb.copy(), w.copy()
    sizes = []
    r, k = rgb, w
    while min(r.shape[:2]) > 1:
        r = (r[0::2, 0::2] + r[1::2, 0::2] + r[0::2, 1::2] + r[1::2, 1::2])
        k = (k[0::2, 0::2] + k[1::2, 0::2] + k[0::2, 1::2] + k[1::2, 1::2])
        sizes.append((r, k))
    for lvl, (r, k) in enumerate(sizes, 1):
        up = lambda z: np.repeat(np.repeat(z, 2 ** lvl, 0), 2 ** lvl, 1)
        fill, there = up(r / np.maximum(k, 1e-9)), up((k > 0).astype(float))
        miss = (have == 0) & (there > 0)
        out = np.where(miss, fill, out)
        have = np.maximum(have, there)
    return np.concatenate([out, a], -1)


def save(img, name, quality=88, alpha=True):
    path = os.path.join(OUT, name)
    im = Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8)[..., : 4 if alpha else 3])
    im.save(path, quality=quality, method=6, exact=True)
    print(f"{name}: {im.width} x {im.height}, {os.path.getsize(path) / 1024:.0f} KB")
    return im


def noise(shape, cells, seed, octaves=4, fall=0.5):
    """Smooth noise about -1..1 that repeats at its edges. `cells` is how many bumps down and across."""
    rng = np.random.default_rng(seed)
    out, amp, tot = np.zeros(shape), 1.0, 0.0
    for o in range(octaves):
        cy, cx = max(1, int(cells[0] * 2 ** o)), max(1, int(cells[1] * 2 ** o))
        if cy > shape[0] or cx > shape[1]:
            break
        g = rng.uniform(-1, 1, (cy, cx))
        y, x = np.arange(shape[0]) * cy / shape[0], np.arange(shape[1]) * cx / shape[1]
        yi, xi = y.astype(int), x.astype(int)
        s = lambda t: t * t * t * (t * (6 * t - 15) + 10)
        fy, fx = s(y - yi)[:, None], s(x - xi)[None]
        a, b = g[yi][:, xi], g[yi][:, (xi + 1) % cx]
        c, d = g[(yi + 1) % cy][:, xi], g[(yi + 1) % cy][:, (xi + 1) % cx]
        out += amp * ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy)
        tot += amp
        amp *= fall
    return out / tot


def slopes(height, strength):
    """A direction picture from a height picture that repeats at its edges; y points up the picture."""
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * strength
    dy = -(np.roll(height, -1, 0) - np.roll(height, 1, 0)) * strength
    n = np.stack([-dx, -dy, np.ones_like(dx)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True) * 0.5 + 0.5


def openness(points, normals, verts, faces, rays=48, reach=99.0, through=0.0, seed=1, up=0.35):
    """How much sky each point sees, 0..1. `through` is how much light passes each surface a ray meets."""
    tree = BVHTree.FromPolygons([tuple(p) for p in verts], [tuple(map(int, f)) for f in faces])
    rng = np.random.default_rng(seed)
    d = rng.normal(size=(rays, 3))
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    out = np.zeros(len(points))
    for i, p in enumerate(points):
        n, got, tot = normals[i] if normals is not None else None, 0.0, 0.0
        for q in d:
            w = 1.0 if n is None else max(0.0, float(q @ n))
            w *= 1 - up + up * max(0.0, q[2]) * 2
            if w <= 0:
                continue
            tot += w
            light, at, left, dv = 1.0, Vector(p) + Vector(q) * 0.02, reach, Vector(q)
            while light > 0.05:
                hit, _, _, far = tree.ray_cast(at, dv, left)
                if hit is None:
                    break
                light *= through
                at, left = hit + dv * 0.01, left - far - 0.01
            got += w * light if light > 0.05 or through == 0 and light == 1 else 0
        out[i] = got / max(tot, 1e-9)
    return out


def tube(path, radii, sides, twist=0.0):
    """A tapering branch along a path. Returns corners, triangles, (round, along) and outward directions."""
    path, n = np.asarray(path, float), len(path)
    v, out, uv = [], [], []
    t = np.gradient(path, axis=0)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    ref = np.array([1.0, 0, 0]) if abs(t[0][0]) < 0.8 else np.array([0, 1.0, 0])
    length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    for k in range(n):
        a = np.cross(t[k], ref)
        a /= np.linalg.norm(a)
        b = np.cross(t[k], a)
        ref = np.cross(a, t[k])
        for q in range(sides + 1):
            g = 2 * math.pi * q / sides + twist
            d = a * math.cos(g) + b * math.sin(g)
            v.append(path[k] + d * radii[k])
            out.append(d)
            uv.append((q / sides, length[k]))
    f = []
    for k in range(n - 1):
        for q in range(sides):
            i = k * (sides + 1) + q
            j = i + sides + 1
            f += [(i, i + 1, j), (i + 1, j + 1, j)]
    return np.array(v), np.array(f), np.array(uv), np.array(out)
