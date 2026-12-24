"""What the tree scripts share: cards that carry a photographed sprig, shade inside the crown, and saving a tree at two
levels of detail. A finished tree is 1 tall with a crown radius of about 1, so the app can stretch it to each measured
tree. Corners carry a direction to be lit by, and `_TONE`: how light it is, and 1 for leaves or 0 for wood."""
import math
import os

import bpy
import numpy as np

from kit import OUT, openness, tube

unit = lambda v: v / np.linalg.norm(v)
UP = np.array([0, 0, 1.0])


class Tree:
    def __init__(self):
        self.v, self.f, self.n, self.uv, self.leaf, self.tone, self.count = [], [], [], [], [], [], 0

    def add(self, v, f, n, uv, leaf, tone):
        self.v.append(v)
        self.f.append(np.asarray(f) + self.count)
        self.n.append(n)
        self.uv.append(uv)
        self.leaf.append(np.full(len(v), float(leaf)))
        self.tone.append(np.broadcast_to(np.asarray(tone, float), len(v)))
        self.count += len(v)

    def wood(self, path, radii, sides, strip, top, tone=1.0):
        """Bark comes from the strip on the right of the picture, foot at the bottom. `top` is the height it reaches."""
        v, f, uv, out = tube(path, radii, sides)
        u = strip[0] + (strip[1] - strip[0]) * uv[:, 0]
        self.add(v, f, out, np.stack([u, np.clip(v[:, 2] / top, 0.004, 0.996)], 1), 0, tone)

    def card(self, foot, along, face, wide, long, cell, bend, grid, tone, flip=False):
        """A sprig: `cell` is its corner and size in the picture (left, bottom, width, height)."""
        along, side = unit(along), unit(np.cross(along, face))
        nx, ny = grid
        v, uv = [], []
        for j in range(ny + 1):
            for i in range(nx + 1):
                s, t = i / nx - 0.5, j / ny
                p = foot + along * long * t + side * wide * s * (-1 if flip else 1)
                p = p + face * (-bend[0] * long * t * t - bend[1] * wide * (2 * s) ** 2)
                v.append(p)
                uv.append((cell[0] + cell[2] * (0.03 + 0.93 * (s + 0.5)), cell[1] + cell[3] * (0.01 + 0.98 * t)))  # keep off the neighbours
        f = []
        for j in range(ny):
            for i in range(nx):
                a = j * (nx + 1) + i
                b = a + nx + 1
                f += [(a, a + 1, b + 1), (a, b + 1, b)]
        self.add(np.array(v), f, np.tile(face, (len(v), 1)), np.array(uv), 1, tone)

    def arrays(self):
        c = np.concatenate
        return c(self.v), c(self.f), c(self.n), c(self.uv), c(self.leaf), c(self.tone)


def extent(tree):
    """How tall a tree came out, and how far its sprigs reach but for the widest few."""
    v, _, _, _, leaf, _ = tree.arrays()
    return v[:, 2].max(), np.percentile(np.hypot(v[:, 0], v[:, 1])[leaf > 0.5], 98) / 1.02


def finish(tree, name, light_by, through, blockers=None, floor=0.32, size=None):
    """Work out shade and lighting directions, shrink to 1 by 1, and make it an object in the scene."""
    v, f, n, uv, leaf, tone = tree.arrays()
    # Fit it to the size the app expects, whatever the branches did: the widest sprigs just past the crown's edge.
    high, wide = size or extent(tree)
    bv, bf, _, _, bl, _ = (blockers or tree).arrays()
    solid = bf[bl[bf[:, 0]] > 0.5]
    open_ = openness(v, None, bv, solid, rays=40, through=through)
    lit = np.where(leaf > 0.5, floor + (1.12 - floor) * np.clip(open_ * 1.25, 0, 1), 0.42 + 0.58 * np.clip(open_ * 1.4, 0, 1)) * tone
    n = np.where(leaf[:, None] > 0.5, light_by(v, n), n)
    n = n * (wide, wide, high)  # directions shrink the other way round
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(p) for p in v / (wide, wide, high)], [], [tuple(map(int, t)) for t in f])
    me.shade_smooth()
    me.normals_split_custom_set_from_vertices([tuple(d) for d in n])
    layer = me.uv_layers.new(name="UVMap")
    corner = np.zeros(len(me.loops), np.int32)
    me.loops.foreach_get("vertex_index", corner)
    layer.uv.foreach_set("vector", uv[corner].astype(np.float32).ravel())
    me.attributes.new("_TONE", "FLOAT2", "POINT").data.foreach_set("vector", np.stack([lit, leaf], 1).astype(np.float32).ravel())
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    print(f"{name}: {len(f)} triangles, {len(v)} corners, shade {np.percentile(lit[leaf > 0.5], [5, 50, 95]).round(2)}")
    return ob


def export(name):
    path = os.path.join(OUT, name)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_attributes=True, export_materials="NONE", export_yup=True, export_animations=False)
    print(f"{name}: {os.path.getsize(path) / 1024:.0f} KB")
