"""Parts that turn a measured roof and its walls into a mountain house: windows, doors, a deck, steps, gutters, corner
boards, rafter ends, a chimney. Sizes are real, in metres. Each stands on the wall it's fixed to: x runs along the wall,
z is up, and -y sticks out. `_KIND` says what each corner is made of (see KINDS) and how much sky it sees."""
import math

import bpy
import numpy as np

from kit import fresh, openness
from plant import export

KINDS = dict(trim=0, door=1, glass=2, iron=3, deck=4, stone=5, concrete=6, roof=7, log=8)


class Part:
    def __init__(self):
        self.v, self.f, self.k = [], [], []

    def quad(self, pts, kind):
        i = len(self.v)
        self.v += [tuple(map(float, p)) for p in pts]
        self.k += [KINDS[kind]] * 4
        self.f += [(i, i + 1, i + 2, i + 3)]

    def box(self, x0, x1, y0, y1, z0, z1, kind, edge=0.0, skip=""):
        """A block; `edge` trims the corners of its front face so it catches the light. `skip` leaves out hidden sides:
        b back, t top, u under, l left, r right."""
        e = min(edge, (x1 - x0) / 3, (z1 - z0) / 3, (y1 - y0))
        fx0, fx1, fz0, fz1, ym = x0 + e, x1 - e, z0 + e, z1 - e, y0 + e
        self.quad([(fx0, y0, fz0), (fx1, y0, fz0), (fx1, y0, fz1), (fx0, y0, fz1)], kind)
        if e:
            self.quad([(x0, ym, z0), (x1, ym, z0), (fx1, y0, fz0), (fx0, y0, fz0)], kind)
            self.quad([(fx0, y0, fz1), (fx1, y0, fz1), (x1, ym, z1), (x0, ym, z1)], kind)
            self.quad([(x0, ym, z0), (fx0, y0, fz0), (fx0, y0, fz1), (x0, ym, z1)], kind)
            self.quad([(fx1, y0, fz0), (x1, ym, z0), (x1, ym, z1), (fx1, y0, fz1)], kind)
        if "l" not in skip:
            self.quad([(x0, y1, z0), (x0, ym, z0), (x0, ym, z1), (x0, y1, z1)], kind)
        if "r" not in skip:
            self.quad([(x1, ym, z0), (x1, y1, z0), (x1, y1, z1), (x1, ym, z1)], kind)
        if "t" not in skip:
            self.quad([(x0, ym, z1), (x1, ym, z1), (x1, y1, z1), (x0, y1, z1)], kind)
        if "u" not in skip:
            self.quad([(x0, y1, z0), (x1, y1, z0), (x1, ym, z0), (x0, ym, z0)], kind)
        if "b" not in skip:
            self.quad([(x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1)], kind)

    def finish(self, name, wall=True, reach=1.2):
        v = np.array(self.v)
        n = np.zeros_like(v)
        for f in self.f:
            c = np.cross(v[f[1]] - v[f[0]], v[f[2]] - v[f[0]])
            n[list(f)] = c / (np.linalg.norm(c) + 1e-12)
        tri = [t for a, b, c, d in self.f for t in ((a, b, c), (a, c, d))]
        bv, bf = list(self.v), list(tri)
        if wall:
            i = len(bv)
            bv += [(-9, 0, -9), (9, 0, -9), (9, 0, 9), (-9, 0, 9)]
            bf += [(i, i + 1, i + 2), (i, i + 2, i + 3)]
        sky = openness(v + n * 0.004, n, bv, bf, rays=64, reach=reach, up=0.0)
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], [tuple(t) for t in tri])
        me.shade_flat()
        me.attributes.new("_KIND", "FLOAT2", "POINT").data.foreach_set("vector", np.stack([np.array(self.k, float), np.clip(sky * 1.15, 0, 1)], 1).astype(np.float32).ravel())
        bpy.context.scene.collection.objects.link(bpy.data.objects.new(name, me))
        print(f"{name}: {len(tri)} triangles")


def framed(p, x0, x1, z0, z1, wide=0.10, out=0.045, sill=True):
    """Casing round an opening."""
    p.box(x0 - wide, x0, -out, 0, z0, z1, "trim", 0.008, "bu")
    p.box(x1, x1 + wide, -out, 0, z0, z1, "trim", 0.008, "bu")
    p.box(x0 - wide - 0.03, x1 + wide + 0.03, -out - 0.02, 0, z1, z1 + wide * 1.25, "trim", 0.01, "b")
    if sill:
        p.box(x0 - wide - 0.03, x1 + wide + 0.03, -out - 0.045, 0, z0 - 0.055, z0, "trim", 0.01, "b")


def sash(p, x0, x1, z0, z1, bar=0.05, front=-0.030, rail=None, posts=()):
    """A window sash: frame, glass set back, and any bars across it."""
    p.quad([(x0, -0.006, z0), (x1, -0.006, z0), (x1, -0.006, z1), (x0, -0.006, z1)], "glass")
    for a, b, c, d in ((x0, x0 + bar, z0, z1), (x1 - bar, x1, z0, z1), (x0 + bar, x1 - bar, z0, z0 + bar), (x0 + bar, x1 - bar, z1 - bar, z1)):
        p.box(a, b, front, 0, c, d, "trim", 0.006, "b")
    if rail:
        p.box(x0 + bar, x1 - bar, front - 0.008, 0, rail - 0.022, rail + 0.022, "trim", 0.006, "blr")
    for x in posts:
        p.box(x - 0.012, x + 0.012, front + 0.006, 0, z0 + bar, z1 - bar, "trim", 0, "btu")


def parts():
    def window(w, h, rail, posts=(), split=None):
        p = Part()
        framed(p, -w / 2, w / 2, 0, h)
        if split:
            edges = [-w / 2, *split, w / 2]
            for a, b in zip(edges, edges[1:]):
                sash(p, a, b, 0, h, 0.055)
        else:
            sash(p, -w / 2, w / 2, 0, h, 0.05, rail=rail and h * rail, posts=posts)
        return p

    yield "window-small", window(0.9, 1.35, 0.5)
    yield "window-pair", window(1.8, 1.35, None, split=[0.0])
    yield "window-wide", window(2.4, 1.75, None, split=[-0.65, 0.65])
    yield "window-tall", window(0.95, 2.05, 0.72)

    p = Part()  # sliding glass door
    framed(p, -1.2, 1.2, 0, 2.1, sill=False)
    sash(p, -1.2, 0.04, 0, 2.1, 0.075, -0.040)
    sash(p, -0.04, 1.2, 0, 2.1, 0.075, -0.026)
    p.box(-0.02, 0.005, -0.075, -0.045, 0.95, 1.2, "iron", 0, "b")
    p.box(-1.25, 1.25, -0.09, 0, -0.05, 0, "concrete", 0.01, "bu")
    yield "door-glass", p

    p = Part()  # front door with a side light and a lantern
    framed(p, -0.50, 0.86, 0, 2.12, 0.12, sill=False)
    p.box(-0.50, 0.42, -0.022, 0, 0, 2.12, "door", 0, "b")
    for x0, x1, z0, z1 in ((-0.38, -0.09, 0.16, 0.86), (0.01, 0.30, 0.16, 0.86)):
        p.box(x0, x1, -0.034, -0.022, z0, z1, "door", 0.012, "b")
    for x0, x1 in ((-0.38, -0.155), (-0.135, 0.055), (0.075, 0.30)):
        p.quad([(x0, -0.026, 1.05), (x1, -0.026, 1.05), (x1, -0.026, 1.95), (x0, -0.026, 1.95)], "glass")
    p.box(0.34, 0.375, -0.075, -0.022, 0.92, 1.12, "iron", 0.004, "b")
    p.box(0.42, 0.50, -0.045, 0, 0, 2.12, "trim", 0.006, "b")
    sash(p, 0.50, 0.86, 0, 2.12, 0.05)
    p.box(1.12, 1.28, -0.17, -0.02, 1.62, 1.92, "iron", 0.02)
    p.box(1.16, 1.24, -0.175, -0.17, 1.66, 1.86, "glass", 0, "b")
    yield "door-front", p

    for name, w in (("garage-one", 2.7), ("garage-two", 4.9)):
        p = Part()
        framed(p, -w / 2, w / 2, 0, 2.3, 0.14, sill=False)
        n = 4 if w < 3 else 8
        for r in range(4):
            z0, z1 = r * 0.575, (r + 1) * 0.575 - 0.012
            p.box(-w / 2, w / 2, -0.020, 0, z0, z1, "door", 0.006, "blr")
            for q in range(n):
                a, b = -w / 2 + (q + 0.12) * w / n, -w / 2 + (q + 0.88) * w / n
                if r == 3:
                    p.quad([(a, -0.022, z0 + 0.12), (b, -0.022, z0 + 0.12), (b, -0.022, z1 - 0.1), (a, -0.022, z1 - 0.1)], "glass")
                    for x in (a, b):
                        p.box(x - 0.015, x + 0.015, -0.030, -0.02, z0 + 0.12, z1 - 0.1, "door", 0, "b")
                else:
                    p.box(a, b, -0.032, -0.020, z0 + 0.09, z1 - 0.09, "door", 0.010, "b")
        yield name, p

    p = Part()  # a deck by the metre and a bit: boards, joists, front beam, front rail. 1.2 wide, 2.7 deep
    W, D = 1.2, 2.7
    n = 18
    for k in range(n):
        y1, y0 = -k * D / n, -(k + 1) * D / n + 0.008
        p.box(-W / 2, W / 2, y0, y1, -0.03, 0, "deck", 0, "blru")
        p.quad([(-W / 2, y1, 0), (-W / 2, y1, -0.03), (W / 2, y1, -0.03), (W / 2, y1, 0)][::-1], "deck")
    for x in (-0.6, -0.2, 0.2):
        p.box(x, x + 0.045, -D + 0.05, 0, -0.24, -0.03, "deck", 0, "tb")
    p.box(-W / 2, W / 2, -D - 0.02, -D + 0.04, -0.28, 0.0, "deck", 0.006, "lr")
    p.box(-W / 2, W / 2, -D + 0.02, -D + 0.16, -0.45, -0.24, "log", 0.01, "lrt")
    rail = lambda q, y0, y1, x0, x1: (q.box(x0, x1, y0 - 0.02, y1 + 0.02, 0.98, 1.03, "log", 0.008, ""), q.box(x0, x1, y0 + 0.02, y1 - 0.02, 0.90, 0.98, "log", 0.0, "t"), q.box(x0, x1, y0 + 0.02, y1 - 0.02, 0.09, 0.15, "log", 0.0, ""))
    rail(p, -D + 0.02, -D + 0.12, -W / 2, W / 2)
    p.box(-W / 2 - 0.05, -W / 2 + 0.05, -D + 0.02, -D + 0.12, 0, 1.0, "log", 0.008, "ut")
    for k in range(9):
        x = -W / 2 + (k + 1) * W / 10
        p.box(x - 0.011, x + 0.011, -D + 0.059, -D + 0.081, 0.12, 0.93, "iron", 0, "tu")
    yield "deck", p

    p = Part()  # the rail down one end of the deck
    p.box(-0.05, 0.05, -D, 0, 0.98, 1.03, "log", 0.0)
    p.box(-0.025, 0.025, -D + 0.1, 0, 0.90, 0.98, "log", 0, "tb")
    p.box(-0.025, 0.025, -D + 0.1, 0, 0.09, 0.15, "log", 0, "b")
    p.box(-0.05, 0.05, -D + 0.02, -D + 0.12, 0, 1.0, "log", 0.008, "ut")
    p.box(-0.03, 0.03, -D, 0, -0.28, 0.0, "deck", 0, "b")
    for k in range(22):
        y = -(k + 0.8) * (D - 0.1) / 22.5
        p.box(-0.011, 0.011, y - 0.011, y + 0.011, 0.12, 0.93, "iron", 0, "tu")
    yield "deck-end", p

    p = Part()  # a post 1 m tall, stretched to reach the ground
    p.box(-0.09, 0.09, -0.09, 0.09, 0, 1, "log", 0.012, "tu")
    yield "post", p

    p = Part()  # one step
    p.box(-0.85, 0.85, -0.32, 0.02, -0.18, 0, "concrete", 0.012, "u")
    yield "step", p

    p = Part()  # corner boards, 1 m tall, the corner at the origin
    p.box(-0.022, 0.12, -0.022, 0.0, 0, 1, "trim", 0.004, "tu")
    p.box(-0.022, 0.0, 0.0, 0.12, 0, 1, "trim", 0.0, "tu")
    yield "corner", p

    p = Part()  # a gutter, 1 m long
    a = [(-0.0, 0.0), (0, -0.10), (-0.075, -0.10), (-0.115, -0.045), (-0.115, 0.0), (-0.103, 0.0), (-0.103, -0.03), (0.0, -0.03)]
    for (y0, z0), (y1, z1) in zip(a, a[1:]):
        p.quad([(-0.5, y0, z0), (-0.5, y1, z1), (0.5, y1, z1), (0.5, y0, z0)], "trim")
    yield "gutter", p

    p = Part()  # a downpipe, 1 m long
    p.box(-0.04, 0.04, -0.09, -0.02, 0, 1, "trim", 0.012, "tu")
    yield "pipe", p

    p = Part()  # the end of a rafter, under the eave; sticks out from the wall
    p.box(-0.05, 0.05, -0.44, 0.0, -0.17, 0.0, "log", 0.01, "tb")
    yield "rafter", p

    p = Part()  # a chimney, 1 m tall, and its top
    p.box(-0.48, 0.48, -0.34, 0.34, 0, 1, "stone", 0, "tu")
    yield "chimney", p
    p = Part()
    p.box(-0.56, 0.56, -0.42, 0.42, 0, 0.10, "concrete", 0.02, "")
    for x in (-0.2, 0.2):
        p.box(x - 0.12, x + 0.12, -0.12, 0.12, 0.10, 0.42, "iron", 0.02, "u")
        p.box(x - 0.17, x + 0.17, -0.17, 0.17, 0.46, 0.49, "iron", 0.01, "")
    yield "chimney-top", p

    p = Part()  # a plumbing vent
    p.box(-0.05, 0.05, -0.05, 0.05, -0.2, 0.35, "iron", 0.012, "u")
    yield "vent", p

    for name, w, h in (("far-window-small", 0.9, 1.35), ("far-window-pair", 1.8, 1.35), ("far-window-wide", 2.4, 1.75), ("far-window-tall", 0.95, 2.05), ("far-door-glass", 2.4, 2.1)):
        p = Part()  # the same windows from further off: a frame and a pane
        p.quad([(-w / 2 - 0.1, -0.03, -0.05), (w / 2 + 0.1, -0.03, -0.05), (w / 2 + 0.1, -0.03, h + 0.12), (-w / 2 - 0.1, -0.03, h + 0.12)], "trim")
        p.quad([(-w / 2 + 0.03, -0.05, 0.03), (w / 2 - 0.03, -0.05, 0.03), (w / 2 - 0.03, -0.05, h - 0.03), (-w / 2 + 0.03, -0.05, h - 0.03)], "glass")
        yield name, p


if __name__ == "__main__":
    fresh()
    for name, p in parts():
        p.finish(name, wall=name not in ("post", "chimney", "chimney-top", "vent", "corner"))
    export("house.glb")
