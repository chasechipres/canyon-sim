"""From clay to a finished animal: its skin close by and further off, how each corner moves, and its coat as two pictures. The app reads
corners packed small (see `pack`), one side only, and mirrors them (src/explore/shapes.ts)."""
import json
import os
import struct

import bpy
import numpy as np
from PIL import Image

from kit import OUT
from sculpt import Clay, Flat, Hair, Long, arrays, curve, flatten, skin, smooth, thin, unit

HERE = os.path.join(OUT, "animals")
os.makedirs(HERE, exist_ok=True)
QUICK = os.environ.get("QUICK")  # a rough look, for working on a shape

rgb = lambda c: np.asarray(c, float)


def over(col, share, new):
    return col * (1 - share[:, None]) + np.asarray(new) * share[:, None]


def blotch(p, size, seed):
    return Hair(seed).noise(p / size)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c < 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055)


def lit(c, light):
    """Its colours as the app's strong, warm sun wants them: darker, and a little less red."""
    return (np.asarray(c) * 0.76 + np.asarray(c).mean(-1, keepdims=True) * 0.24) * light


def save(img, name, quality):
    path = os.path.join(HERE, name)
    Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=quality, method=6)
    print(f"  {name}: {os.path.getsize(path) / 1024:.0f} KB", flush=True)


def pack(name, shapes, bends=None):
    """A small .glb: for each shape, corners in 32-bit metres, directions in bytes, places in the picture in 16 bits, and `_RIG` in bytes
    (which leg, then shares of leg, neck and head)."""
    chunks, views, accessors, meshes, nodes = [], [], [], [], []

    def put(a, kind, comp, target, normal=False, lim=False):
        b = a.tobytes()
        views.append({"buffer": 0, "byteOffset": sum(map(len, chunks)), "byteLength": len(b), "target": target, **({"byteStride": a.shape[1] * a.itemsize} if target == 34962 else {})})
        chunks.append(b + b"\0" * (-len(b) % 4))
        acc = {"bufferView": len(views) - 1, "componentType": comp, "count": len(a) if a.ndim > 1 else a.size, "type": kind}
        if normal:
            acc["normalized"] = True
        if lim:
            acc["min"], acc["max"] = a.min(0).tolist(), a.max(0).tolist()
        accessors.append(acc)
        return len(accessors) - 1

    for label, (v, n, uv, rig, f) in shapes.items():
        # The app has y up.
        turn = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)
        pad = lambda a: np.hstack([a, np.zeros((len(a), 1), a.dtype)])
        rig = np.asarray(rig, float).copy()
        rig[:, 1:] = np.clip(rig[:, 1:], 0, 1) * 255
        at = {
            "POSITION": put(turn(v).astype(np.float32), "VEC3", 5126, 34962, lim=True),
            "NORMAL": put(pad((np.clip(turn(n), -1, 1) * 127).round().astype(np.int8)), "VEC3", 5120, 34962, True),
            "TEXCOORD_0": put((np.clip(uv, 0, 1) * 65535).round().astype(np.uint16), "VEC2", 5123, 34962, True),
            "_RIG": put(rig.round().astype(np.uint8), "VEC4", 5121, 34962),
        }
        accessors[at["NORMAL"]]["type"] = "VEC3"
        ix = put(f.astype(np.uint16).ravel(), "SCALAR", 5123, 34963)
        meshes.append({"name": label, "primitives": [{"attributes": at, "indices": ix}]})
        nodes.append({"mesh": len(meshes) - 1, "name": label, **({"extras": bends} if bends and not nodes else {})})
        print(f"  {label}: {len(v)} corners, {len(f)} triangles", flush=True)
    data = b"".join(chunks)
    head = json.dumps({"asset": {"version": "2.0"}, "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"], "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": meshes, "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(data)}]}, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    path = os.path.join(HERE, f"{name}.glb")
    with open(path, "wb") as o:
        o.write(struct.pack("<4sII", b"glTF", 2, 28 + len(head) + len(data)) + struct.pack("<I4s", len(head), b"JSON") + head + struct.pack("<I4s", len(data), b"BIN\0") + data)
    print(f"  {name}.glb: {os.path.getsize(path) / 1024:.0f} KB", flush=True)


def weld(v, uv, f, n):
    """One corner for each place that also has one place in the picture."""
    key = np.hstack([np.round(v[f].reshape(-1, 3) * 1e5), np.round(uv.reshape(-1, 2) * 65535)]).astype(np.int64)
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    which = f.reshape(-1)[first]
    return v[which], uv.reshape(-1, 2)[first], back.reshape(-1, 3), n[which], which


class Beast:
    name = ""
    cell = 0.01          # how fine the clay is, m
    big = 1.0            # stretched by this when it's done
    near = 6400          # triangles close by, both sides together, and further off
    far = 700
    size = 512           # the pictures' side
    tuft = (0.007, 0.05, 0.004)   # a tuft of hair: how thick, how long, and how deep it's cut, m
    turns = ()           # hip and knee, front and back
    necks = None         # rows of the neck's line
    shag = {}            # how rough the coat is on each part, times the tuft
    sharp = {"head": 1.9, "ear": 1.3}
    pieces = {"head": 1, "front": 2, "back": 3, "ear": 4, "tail": 5}  # laid flat apart from the rest
    blend = 0.02         # how far one part's colour runs into the next, m
    light = 0.50         # the canyon's sun is strong: how dark its colours are for that
    snug = None          # how much shorter its face is than its clay, from the eye to the nose
    legs = 0.25          # how much finer the legs are kept, 0 to 1
    strip = 0.0          # how much of the picture's foot is kept for something else

    def clay(self):
        raise NotImplementedError

    def coat(self, p, n, w, h):
        """The colour at places `p`, facing `n`, with shares `w` of each part and the hair `h` there."""
        raise NotImplementedError

    def way(self, p, w, clay):
        """Which way the hair lies: back along the trunk and head, down the legs."""
        out = np.zeros_like(p)
        for name, share in w.items():
            if name in ("front", "back", "ear", "tail"):
                q = [c for c in clay.pieces if c.part == name and isinstance(c, Long)][0]
                d = q.way(p)
            elif name in ("head", "neck"):
                q = [c for c in clay.pieces if c.part == name and isinstance(c, Long)][0]
                d = -q.way(p) + (0, 0, -0.35 if name == "neck" else 0)
            else:
                d = np.tile(np.array([-1.0, 0, -0.35]), (len(p), 1))
            out += share[:, None] * d
        return unit(out)

    def rig(self, v, w):
        """Leg (1 front, 3 back), share of it, of the neck and of the head."""
        out = np.zeros((len(v), 4))
        for k, name in ((0, "front"), (1, "back")):
            if name not in w:
                continue
            (_, hip), (_, knee) = self.turns[k]
            # A foot's small parts go with the leg they're on.
            mine = (w.get("front", 0) + w.get("back", 0)) * ((v[:, 0] > 0) == (name == "front") if "front" in w else 1)
            s = np.clip(mine * 1.25, 0, 1) * (1 - smooth(knee + 0.35 * (hip - knee), hip * 1.02, v[:, 2]))
            s = np.maximum(s, (v[:, 2] < knee) * (mine > 0.5))
            take = s > out[:, 1]
            out[take, 0], out[take, 1] = 1 + 2 * k, s[take]
        line = curve(self.necks, 8)[:, :2]
        a, b = line[0], line[-1]
        t = (v[:, [0, 2]] - a) @ (b - a) / ((b - a) @ (b - a))
        up = np.clip(w["neck"] + w["head"] + w.get("beak", 0) + w.get("ear", 0) + 0.6 * smooth(0, 0.25, t), 0, 1)
        out[:, 2] = smooth(0.02, 0.62, t) * (v[:, 0] > a[0] - 0.05) * up
        out[:, 3] = np.clip(smooth(0.8, 1.02, t) * (w["head"] + w.get("beak", 0) + w.get("ear", 0) + 0.5 * w["neck"]), 0, 1)
        out[:, 1] *= out[:, 2] < 0.5
        return out

    def fit(self, v, w):
        if not self.snug:
            return v
        eye = np.array(self.eye) * (1, 0, 1)
        d = unit(np.array(self.snout if hasattr(self, "snout") else self.nose) * (1, 0, 1) - eye)
        return v - d * (np.maximum((v - eye) @ d, 0) * (1 - self.snug) * np.clip(w["head"] * 1.5, 0, 1))[:, None]

    def extra(self, clay):
        """More shapes for the file."""
        return {}

    def make(self):
        print(self.name, flush=True)
        clay = Clay(self.clay())
        self.body = clay
        cell = self.cell * (1.6 if QUICK else 1)
        whole = skin(clay, cell)
        v, _, _ = arrays(whole, False)
        # Rough hair shows at the edge of the body too.
        w = clay.shares(v)
        n = clay.lean(v)
        fine, long, deep = self.tuft
        shag = sum(w[k] * self.shag.get(k, 0.0) for k in w)
        way = self.way(v, w, clay)
        way = unit(way - n * (way * n).sum(1)[:, None])
        lift = (Hair(5).at(v, way, fine * 3.2, long * 1.6) - 0.45) * deep * 2.2 * shag
        inner = v[:, 1] > 1e-6
        v = v + n * lift[:, None] * (1, 0, 1) + n * lift[:, None] * (0, 1, 0) * inner[:, None]
        whole.data.vertices.foreach_set("co", v.astype(np.float32).ravel())
        heavy = np.clip(w["head"] + w.get("ear", 0) * 0.6 + self.legs * (w.get("front", 0) + w.get("back", 0)), 0, 1)
        close = thin(whole, self.near // 2, heavy, 1.0)
        cv, _, _ = arrays(close, False)
        cw = clay.shares(cv)
        names = list(cw)
        most = np.argmax([cw[k] for k in names], 0)
        cuts = [self.pieces.get(k, 0) for k in names]
        flatten(close, np.array(cuts)[most], np.array([self.sharp.get(k, 1) for k in names])[most], low=self.strip)
        afar = thin(close, self.far // 2)
        shapes = {}
        for label, ob in ((self.name, close), (f"{self.name}-far", afar)):
            v, f, uv = arrays(ob, False)
            n = clay.lean(v, 0.004)
            n[v[:, 1] == 0, 1] = 0
            n = unit(n)
            if ob is close:
                self.paint(clay, v, f, uv, n)
            a, b, g, m, which = weld(v, uv, f, n)
            w = clay.shares(v)
            shapes[label] = (self.fit(v, w)[which] * self.big, m, b, self.rig(v, w)[which], g)
        shapes.update(self.extra(clay))
        (hf, kf), (hb, kb) = self.turns
        neck = [*self.necks[0][:2], *self.necks[-1][:2]]
        far = lambda *q: [round(self.big * float(a), 4) for a in q]
        pack(self.name, shapes, {"front": far(*hf, *kf), "back": far(*hb, *kb), "neck": far(*neck)})
        for ob in list(bpy.data.objects):
            bpy.data.objects.remove(ob)

    def paint(self, clay, v, f, uv, n):
        size = self.size // (2 if QUICK else 1)
        flat = Flat(v, f, uv, size)
        p = flat.p.copy()
        for _ in range(3):
            d, l = clay.at(p), clay.lean(p)
            p -= l * np.clip(d, -0.02, 0.02)[:, None]
        true, w = clay.lean(p), clay.shares(p, self.blend)
        way = self.way(p, w, clay)
        way = unit(way - true * (way * true).sum(1)[:, None])
        fine, long, deep = self.tuft
        hair, soft = Hair(1), Hair(2)
        bare = self.bare(p, w)
        rough = sum(w[k] * self.shag.get(k, 0.6) for k in w) * (1 - bare)

        def height(q):
            return (0.62 * hair.at(q, way, fine, long) + 0.38 * soft.at(q, way, fine * 2.6, long * 2.2)) * deep * rough + self.relief(q, w)

        e = fine * 0.5
        across = np.cross(true, way)
        h = height(p)
        ga, gw = (height(p + across * e) - h) / e, (height(p + way * e) - h) / e
        bent = unit(true - across * ga[:, None] - way * gw[:, None])
        open_ = clay.hollow(p, true)
        t, b, nn = flat.frame(n)
        m = np.linalg.solve(np.stack([t, b, nn], -1) + 1e-5 * np.eye(3), bent[..., None])[..., 0]
        m = unit(m)
        m[:, 2] = np.maximum(m[:, 2], 0.15)
        tone = np.clip(h / np.maximum(deep * rough, 1e-6), 0, 1)
        col, wet = self.coat(p, true, w, tone)
        col = col * (1 + 1.2 * (tone - 0.5) * (1 - bare))[:, None] * (0.38 + 0.62 * np.clip(open_ * 1.12, 0, 1))[:, None]
        col, face = flat.picture(col), flat.picture(np.stack([unit(m)[:, 0] * 0.5 + 0.5, unit(m)[:, 1] * 0.5 + 0.5, wet], 1))
        if self.strip:
            rows = int(self.strip * size) - 2
            col[:rows], face[:rows] = self.band(rows, size), (0.5, 0.5, 0.12)
        save(srgb(lit(col, self.light)), f"{self.name}.webp", 84)
        save(face, f"{self.name}-facing.webp", 86)

    def band(self, rows, size):
        """What's painted on the picture's strip."""
        return np.zeros((rows, size, 3))

    def relief(self, p, w):
        """How much stands up besides hair, m."""
        return np.zeros(len(p))

    def bare(self, p, w):
        """Where there's no hair: hoofs, a wet nose, eyes."""
        return np.zeros(len(p))
