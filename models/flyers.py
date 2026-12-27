"""The five big birds on the wing. Body, head and feet are clay (sculpt.py); wings and tail are drawn feather by feather (quills.py), above and
below, and then cut out and bent, with the outer flight feathers apart like fingers. Lengths and wingspans are the middle of what the Cornell
Lab's All About Birds gives. `_RIG` is 5 for the wing, and how far out along it a corner is, in 255ths."""
import math

import bpy
import numpy as np

from beast import Beast, QUICK, blotch, lit, over, pack, rgb, save, srgb, weld
from quills import Sheet, edges
from sculpt import Branch, Clay, Flat, Hair, Long, Round, arrays, curve, flatten, skin, smooth, thin, unit

deg = math.radians
WING = (0.60, 0.29)   # each wing's share of the picture; the body has the near corner and the tail the far side


def lerp(a, b, t):
    return np.asarray(a, float) * (1 - t) + np.asarray(b, float) * t


def vane(base, tip=None, dark=None, bars=None, pale=None, speck=0.0, from_=0.55):
    """A feather's colours: at its root, toward its tip, a dark band at the very end, bars across (how many, colour), a pale rim."""
    base = rgb(base)
    tip = base if tip is None else rgb(tip)

    def c(t, q, d):
        k = smooth(from_ - .15, from_ + .15, t + .12 * (d - .5))[..., None]
        out = base * (1 - k) + tip * k
        if speck:
            out = out * (1 + speck * (smooth(.45, .65, d) - .5) * (1 - smooth(.55, .75, t)))[..., None]
        if bars:
            b = smooth(.25, .7, np.sin(t * bars[0] * 6.283 + 1.2 * np.abs(q)) + .25 * (d - .5)) * (t > .12) * (bars[2] if len(bars) > 2 else .8)
            out = out * (1 - b[..., None]) + rgb(bars[1]) * b[..., None]
        if dark is not None:
            b = smooth(dark[0] - .025, dark[0] + .025, t + .04 * (d - .5))[..., None]
            out = out * (1 - b) + rgb(dark[1]) * b
        if pale is not None:
            b = np.maximum(smooth(.62, .95, np.abs(q)) * smooth(.3, .6, t), smooth(.86, .97, t))[..., None] * pale[1]
            out = out * (1 - b) + rgb(pale[0]) * b
        return out

    return c


class Flyer(Beast):
    size, cell, near, far = 832, 0.0034, 1500, 160
    tuft = (0.004, 0.022, 0.0012)
    shag = {"torso": .8, "neck": 1.0, "head": .7, "beak": 0.0, "leg": .6, "foot": 0.0}
    sharp = {"head": 1.7, "beak": 1.7, "neck": 1.3}
    pieces = {"head": 1, "beak": 1, "leg": 2, "foot": 2}
    blend = 0.006
    k = 1.0               # the body's size beside a golden eagle's
    half = 1.02           # half the wingspan, m
    deep = 1.0            # how broad the wings are
    sweep = 0.0           # how far the hand leans back, degrees
    fingers = 6
    slot = 0.46           # how much the fingers narrow
    fan, tail, plume = 21, .29, .036   # the tail: how far it spreads to a side, degrees, how long, and each feather's half width
    wedge = 0.0           # how much shorter its outer feathers are
    vanes = 1.0
    curl = .115           # how far up the fingertips bend
    feather = .030        # the size of the body's feathers
    beak = [(.283, .013, 0, .0165, .018, .0135), (.303, .011, 0, .0135, .016, .0105), (.320, .002, 0, .0105, .011, .0075), (.327, -.013, 0, .005, .006, .004)]
    eye, ball, iris = (.263, .0305, .025), .0062, (0.42, 0.20, 0.03)
    gloss, light = 0.0, 0.46

    def clay(self):
        head = [(.200, .014, 0, .041, .042, .043), (.235, .020, 0, .038, .039, .040), (.265, .018, 0, .031, .033, .031), (.286, .013, 0, .021, .022, .019)]
        body = [
            Long([(-.285, .004, 0, .012, .012, .030), (-.20, .0, 0, .034, .040, .050), (-.10, -.008, 0, .054, .068, .074), (.02, -.012, 0, .066, .084, .090), (.10, -.008, 0, .064, .080, .086), (.16, .002, 0, .053, .062, .067), (.20, .010, 0, .045, .048, .051)], "torso", .03),
            Long([(.12, .004, 0, .055, .060, .068), (.17, .010, 0, .048, .050, .056), (.215, .015, 0, .042, .043, .045)], "neck", .03),
            Long(head, "head", .02),
            Round((.262, .021, .036), (.020, .011, .0055), "head", .006, pitch=-12),
            Long(self.beak, "beak", .005),
            Round((self.eye[0], self.eye[1] - .003, self.eye[2]), (self.ball,) * 3, "head", .001),
            Long([(.00, -.078, .034, .024, .024, .024), (-.06, -.086, .034, .021, .021, .021), (-.115, -.080, .032, .014, .014, .014)], "leg", .02),
            Long([(-.110, -.080, .032, .009, .009, .010), (-.150, -.072, .031, .0085, .009, .013), (-.185, -.064, .030, .0065, .007, .011), (-.205, -.062, .030, .003, .003, .005)], "foot", .004),
            *self.extra_clay(),
        ]
        return body

    def extra_clay(self):
        return []

    def way(self, p, w, clay):
        return np.tile(np.array([-1.0, 0, 0]), (len(p), 1))

    def bare(self, p, w):
        d = np.linalg.norm(p - self.eye, axis=1)
        return np.clip(1 - smooth(self.ball, self.ball * 1.3, d) + w["beak"] + w["foot"], 0, 1)

    def scales(self, p):
        """Feathers on the body, like tiles: how far down its feather each spot is, 0 to 1, and how far across, and a number for each."""
        r = self.feather * (.45 + .55 * smooth(.24, .10, p[:, 0]))
        around = np.arctan2(p[:, 1], p[:, 2] + .01)
        u, v = -p[:, 0] / (.62 * r), around * .075 / r * 1.25
        best, tile, side = np.full(len(p), -1e9), np.zeros(len(p)), np.zeros(len(p))
        mark = np.zeros(len(p))
        for i in (0, 1, 2):
            row = np.floor(u) - i
            for j in (-1, 0, 1):
                col = np.round(v - .5 * (row % 2)) + j
                dv, du = v - (col + .5 * (row % 2)), u - row   # from its root back to here
                f = (du / 2.0) ** 2 * .8 + (dv / .72) ** 2 * (1.25 - .25 * du)
                on = (f < 1) & (-row > best)
                best[on], tile[on], side[on] = -row[on], np.clip(du / 2.2, 0, 1)[on], np.sqrt(np.clip(f, 0, 1))[on]
                mark[on] = (np.sin(row * 12.9 + col * 78.2) * 43758.5 % 1)[on]
        return tile, side, mark

    # ---- the wing, laid flat: out along the span, then forward
    def quills(self, under):
        L, D = self.half, self.deep
        lo, wide, high = (.02 * L, -.36 * L * D), 1.0 * L, 1.0 * L * WING[1] / WING[0]
        s = Sheet(lo, wide, high, int(self.size * WING[0]) // (2 if QUICK else 1))
        at = lambda a, b: np.array([a * L, b * L * D])
        wrist, hand, elbow = at(.455, .150), at(.685, .108 - .002 * self.sweep), at(.17, .075)
        jobs, F, n = [], self.fingers, 0
        rng = np.random.default_rng(4)
        jit = lambda k: rng.normal(0, k)
        flight = []
        N = 10
        longs = np.interp(np.arange(N), [0, 2, 4, 5.5, 7, 8, 9], self.longs()) * L
        for i in range(N):
            t = i / (N - 1)
            a = deg(np.interp(t, [0, .3, .55, .8, 1], [-80, -60, -36, -13, 6]) - self.sweep * t)
            finger = i >= N - F
            flight.append(dict(root=lerp(wrist, hand, t ** .9), way=a + deg(jit(.8)), long=longs[i] * (1 + jit(.008)), wide=.036 * L * self.vanes * (.95 if finger else 1.22), who=100 + i if finger else i, narrow=(.50 - .02 * (i - N + F), self.slot) if finger else None, bend=-.05 + .03 * t, tip=2.2 if finger else 3.2, group="primary", i=i))
        S = 15
        for i in range(S):
            t = i / (S - 1)
            flight.append(dict(root=lerp(wrist, elbow, t), way=deg(np.interp(t, [0, 1], [-82, -97]) + jit(.8)), long=self.arm() * L * D * np.interp(t, [0, .5, 1], [.96, 1.03, .93]) * (1 + jit(.008)), wide=.0285 * L, who=20 + i, bend=.03, tip=3.2, group="secondary", i=i))
        for i in range(5):
            t = i / 4
            flight.append(dict(root=lerp(elbow, at(.05, .05), t), way=deg(-98 - 3 * t), long=self.arm() * L * D * np.interp(t, [0, 1], [.86, .72]), wide=.030 * L, who=40 + i, bend=.02, tip=2.6, group="tertial", i=i))
        rows = []

        def row(group, much, frm, to, where, ways, long, wide, jitter=1.5):
            r = []
            for i in range(much):
                t = i / (much - 1)
                x = np.interp(t, np.linspace(0, 1, len(where)), [w[0] for w in where]) * L
                y = np.interp(t, np.linspace(0, 1, len(where)), [w[1] for w in where]) * L * D
                r.append(dict(root=np.array([x, y]) + rng.normal(0, .0015, 2), way=deg(np.interp(t, np.linspace(0, 1, len(ways)), ways) + jit(jitter)), long=long * L * (1 + jit(.04)), wide=wide * L, who=60, tip=2.0, group=group, i=i))
            rows.append(r)

        lead = [(.70, .118 - .002 * self.sweep), (.58, .150), (.46, .172), (.34, .158), (.20, .125), (.06, .085)]
        back = lambda d: [(x, y - d) for x, y in lead]
        row("greater", 10, 0, 1, back(.012)[:3], [-8 - self.sweep, -38, -70], .165, .024)
        row("greater", 17, 0, 1, back(.030)[2:], [-78, -86, -92, -98], .150 * D, .021)
        row("median", 24, 0, 1, back(.012), [-25, -50, -74, -84, -92, -98], .105 * D, .0185)
        row("lesser", 30, 0, 1, back(-.002), [-30, -55, -74, -84, -92, -98], .075 * D, .0155)
        row("lesser", 36, 0, 1, back(-.012), [-32, -58, -74, -84, -92, -98], .055 * D, .0130)
        row("marginal", 44, 0, 1, back(-.021), [-35, -60, -74, -84, -92, -98], .040 * D, .0105)
        row("marginal", 52, 0, 1, back(-.028), [-35, -60, -74, -84, -92, -98], .028 * D, .0085)
        # Above, each feather lies over the next one out; below, under it.
        order = [*flight[N:][::-1], *flight[:N]] if under else [*flight[:N][::-1], *flight[N:]]
        for r in rows:
            order += r[::-1] if under else r
        for k, f in enumerate(order):
            f = dict(f)
            g, i = f.pop("group"), f.pop("i")
            s.feather(colour=self.vane(g, i, under, rng), seed=k % 40, shaft=self.shaft(under), **f)
        # Which part of a finger is free of the rest.
        for f in flight[N - F : N]:
            gx, gy = np.meshgrid((np.arange(s.w) + .5) / s.k + s.lo[0], (np.arange(s.h) + .5) / s.k + s.lo[1])
            t = ((gx - f["root"][0]) * np.cos(f["way"]) + (gy - f["root"][1]) * np.sin(f["way"])) / f["long"]
            s.who[(s.who == f["who"]) & (t > .50)] += 1000
        return s, flight[N - F : N]

    def longs(self):
        return [.330, .345, .385, .42, .415, .38, .315]

    def arm(self):
        return .315

    def shaft(self, under):
        return (.10, .08, .06)

    def rects(self, under):
        long = self.tail * 1.16
        lo, wide, high = (-.012 * self.k, -long + .02), long * .36 / .28 * .62, long
        s = Sheet(lo, wide, high, int(self.size * .36) // (2 if QUICK else 1))
        rng = np.random.default_rng(6)
        order = range(6) if under else range(5, -1, -1)
        for i in order:
            a = deg(-90 + self.fan * (i + .25) / 5.6)
            s.feather((.003 + .0045 * i * self.k, .0), a, self.tail * (1 - self.wedge * (i / 5) ** 1.3 - .012 * i), self.plume, self.vane("tail", i, under, rng), who=i, bend=.02, tip=3.4, seed=i + 3, shaft=self.shaft(under), base=.7)
        for r, (long2, much) in enumerate(((.34, 5), (.24, 5))):
            for i in (range(much) if under else range(much - 1, -1, -1)):
                s.feather((.002 + .009 * i * self.k, .012), deg(-90 + self.fan * (i + .3) / 5), self.tail * long2, self.plume * .72, self.vane("cover", i, under, rng), who=i, tip=2.0, seed=i + 11 * r)
        return s

    # ---- cut out and bent
    def wing_shape(self, s, tips, box, under, close):
        L, D = self.half, self.deep
        cut = max(f["root"][0] + .50 * f["long"] * np.cos(f["way"]) for f in tips) - .02 * L
        cols = np.linspace(.022 * L, cut, 46 if close else 9)
        lo, hi = edges(s, cols, lambda w: (w >= 0) & (w < 1000))
        lo, hi = lo + .0012, hi - .0008
        rows = np.array([0, .035, .10, .22, .42, .70, 1.0]) if close else np.array([0, .25, 1.0])
        v, uv, f = [], [], []
        thick = lambda y: np.interp(y / L, [0, .2, .45, .7, 1], [.040, .034, .024, .008, .004]) * L * self.meat

        def lift(y, x, u):
            """How high the wing is there: arched front to back, up to the wrist and level on, and the trailing edge a little low."""
            arch = np.interp(y / L, [0, .15, .45, .7, 1], [.0, .015, .042, .040, .034]) * L
            return self.seat * self.k + arch + .10 * (x - .05 * L) - .075 * (hi_at(y) - lo_at(y)) * (2 * u - .7) ** 2 * .6

        hi_at, lo_at = lambda y: np.interp(y, cols, hi), lambda y: np.interp(y, cols, lo)
        n = len(rows)
        for y, a, b in zip(cols, lo, hi):
            for r in rows:
                x = b + (a - b) * r
                t = thick(y) * (2.9 * np.sqrt(r) * (1 - r) ** 1.5) * (1 if not under else -.32)
                v.append((x, y, lift(y, x, r) + t + (0 if r in (0, 1) else .0008 if not under else -.0008)))
                uv.append((y, x))
        for c in range(len(cols) - 1):
            for r in range(n - 1):
                i = c * n + r
                q = [(i, i + 1, i + n), (i + 1, i + n + 1, i + n)]
                f += q
        # Fingers.
        F = len(tips)
        for k, t in enumerate(tips):
            steps = np.linspace(.38 if k < F - 3 else (.22, .08, .0)[k - F + 3], 1, 7 if close else 3)
            d, e = np.array([np.cos(t["way"]), np.sin(t["way"])]), np.array([-np.sin(t["way"]), np.cos(t["way"])])
            base = len(v)
            for u in steps:
                w = t["wide"] * (1 - np.clip((u - .55) / .45, 0, 1) ** t["tip"]) ** .5 * (1 - (t["narrow"][1] * smooth(t["narrow"][0] - .05, t["narrow"][0] + .07, u)))
                mid = t["root"] + t["long"] * (u * d + t["bend"] * u * u * e)
                for side in (-1, 0, 1):
                    y, x = mid + e * side * max(w - .0008, .0012)
                    free = max(0.0, u - .42) / .58
                    up = self.curl * L * free ** 1.7 * (.55 + .45 * k / max(F - 1, 1)) + .004 * L * free * k
                    z = lift(min(y, L), x, .5) + up + (.0045 if side == 0 else 0) * (1 if not under else .4) + .0012 * (k - F / 2)
                    v.append((x, y, z))
                    uv.append((y, x))
            for j in range(len(steps) - 1):
                for m in (0, 1):
                    i = base + 3 * j + m
                    f += [(i, i + 1, i + 3), (i + 1, i + 4, i + 3)]
        v, uv = np.array(v), np.array(uv)
        f = np.array(f)
        return self.settle(v, uv, f, s, box, under)

    meat = 1.0
    seat = .020           # how high on the back the wings start

    def settle(self, v, uv, f, s, box, under):
        a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
        up = np.cross(b - a, c - a)[:, 2] > 0
        flip = up == under
        f = f.copy()
        f[flip] = f[flip][:, ::-1]
        out = np.stack([box[0] + (uv[:, 0] - s.lo[0]) * s.k / s.w * box[2], box[1] + (uv[:, 1] - s.lo[1]) * s.k / s.h * box[3]], 1)
        return v, np.clip(out, 0, 1), f

    def tail_shape(self, s, box, under, close):
        most = s.lo[0] + s.w / s.k
        m = np.flatnonzero((s.on > .5).any(0))
        out = (m[-1] + 1) / s.k + s.lo[0]
        ys = np.linspace(0, 1, 5 if close else 3)
        ups = np.linspace(0, 1, 5 if close else 2)
        v, uv, f = [], [], []
        # Along the fan: from its root out to the end that was drawn, feather by feather.
        lines = 25 if close else 5
        for i in range(lines):
            a = deg(-90 + (self.fan + 4.5) * i / (lines - 1))
            d = np.array([np.cos(a), np.sin(a)])
            root = np.array([.0 + .024 * self.k * i / (lines - 1), .0])
            ts = np.arange(.3, 1.12, .004) * self.tail
            pts = root + ts[:, None] * d
            px = np.clip(((pts - s.lo) * s.k).astype(int), 0, (s.w - 1, s.h - 1))
            on = np.flatnonzero(s.on[px[:, 1], px[:, 0]] > .5)
            end = ts[on[-1]] if len(on) else .3 * self.tail
            for r in ups:
                y, x = root + d * (r * end) if i else (0.0, -r * end)
                z = .004 * self.k - .10 * y * y / self.k - .045 * r * self.tail + (.0009 if not under else -.0009)
                v.append((x - .245 * self.k, max(y, 0), z))
                uv.append((y, x))
        n = len(ups)
        for i in range(lines - 1):
            for r in range(n - 1):
                k = i * n + r
                f += [(k, k + 1, k + n), (k + 1, k + n + 1, k + n)]
        return self.settle(np.array(v), np.array(uv), np.array(f), s, box, under)

    def make(self):
        print(self.name, flush=True)
        clay = Clay(self.clay())
        whole = skin(clay, self.cell * (1.5 if QUICK else 1))
        v, _, _ = arrays(whole, False)
        w = clay.shares(v)
        body = thin(whole, self.near // 2, np.clip(w["head"] + w["beak"] + .4 * w["foot"], 0, 1))
        bv, _, _ = arrays(body, False)
        bw = clay.shares(bv)
        names = list(bw)
        most = np.argmax([bw[k] for k in names], 0)
        flatten(body, np.array([self.pieces.get(k, 0) for k in names])[most], np.array([self.sharp.get(k, 1) for k in names])[most])
        afar = thin(body, self.far // 2)
        W, H = WING
        top, tips = self.quills(False)
        low, _ = self.quills(True)
        fan, fan2 = self.rects(False), self.rects(True)
        boxes = [(0, 1 - H, W, H - .004), (0, 1 - 2 * H, W, H - .004), (W + .02, 1 - .285, .36, .28), (W + .02, 1 - .575, .36, .28)]
        shapes = {}
        for label, ob, close in ((self.name, body, True), (f"{self.name}-far", afar, False)):
            v, f, uv = arrays(ob, False)
            n = clay.lean(v, .003)
            n[v[:, 1] == 0, 1] = 0
            v, uv = v * self.k, uv * .415
            parts = [(v, unit(n), uv, f, np.zeros(len(v)))]
            for shape in ((self.wing_shape(top, tips, boxes[0], False, close)), self.wing_shape(low, tips, boxes[1], True, close)):
                parts.append((*self.round(*shape), shape[0][:, 1] / self.half))
            for shape in (self.tail_shape(fan, boxes[2], False, close), self.tail_shape(fan2, boxes[3], True, close)):
                parts.append((*self.round(*shape), None))
            if close:
                self.colour(clay, parts, [top, low, fan, fan2], boxes)
            V, M, T, R, F, at = [], [], [], [], [], 0
            for v, n, uv, f, out in parts:
                a, b, g, m, which = weld(v, uv, f, n)
                r = np.zeros((len(a), 4))
                if out is not None and out.any():
                    r[:, 0], r[:, 1] = 5, np.clip(out[which], 0, 1)
                V.append(a), M.append(m), T.append(b), R.append(r), F.append(g + at)
                at += len(a)
            shapes[label] = tuple(np.concatenate(q) for q in (V, M, T, R, F))
        pack(self.name, shapes)
        for ob in list(bpy.data.objects):
            bpy.data.objects.remove(ob)

    def round(self, v, uv, f):
        """Directions for a cut-out sheet, and its picture's places for each triangle."""
        n = np.zeros_like(v)
        c = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        for k in range(3):
            np.add.at(n, f[:, k], c)
        n = unit(n)
        return v, n, uv[f], f

    def colour(self, clay, parts, sheets, boxes):
        size = self.size // (2 if QUICK else 1)
        col, face = np.zeros((size, size, 3), np.float32), np.zeros((size, size, 3), np.float32)
        have = np.zeros((size, size), bool)
        # The body.
        v, n, uv, f, _ = parts[0]
        flat = Flat(v, f, uv, size)
        p = flat.p / self.k
        for _ in range(3):
            p -= clay.lean(p, .0008) * np.clip(clay.at(p), -.01, .01)[:, None]
        true, w = clay.lean(p, .0008), clay.shares(p, self.blend)
        bare = self.bare(p, w)
        hair = Hair(1)
        fine, long, deep = self.tuft
        way = unit(self.way(p, w, clay) - true * (self.way(p, w, clay) * true).sum(1)[:, None])
        cover = (1 - bare) * (1 - w["leg"] * .8)

        def height(q):
            t, side, _ = self.scales(q)
            return (hair.at(q, way, fine, long) * deep + .0042 * (1 - side ** 3) * (self.feather / .03) * (.4 + .6 * smooth(.24, .12, q[:, 0])) + .0025 * (1 - t)) * cover

        e = .0011
        across = np.cross(true, way)
        h = height(p)
        slope = lambda d: np.clip((height(p + d * e) - h) / e, -.9, .9)[:, None]
        bent = unit(true - across * slope(across) - way * slope(way))
        t, b, nn = flat.frame(n)
        m = unit(np.linalg.solve(np.stack([t, b, nn], -1) + 1e-6 * np.eye(3), bent[..., None])[..., 0])
        c, wet = self.coat(p, true, w, np.clip(hair.at(p, way, fine, long), 0, 1))
        col[flat.on], face[flat.on], have[flat.on] = c, np.stack([m[:, 0] * .5 + .5, m[:, 1] * .5 + .5, wet], 1), True
        # Wings and tail: as they were drawn.
        for (v, n, uv, f, _), s, box in zip(parts[1:], sheets, boxes):
            flat = Flat(v, f, uv, size)
            y, x = np.nonzero(flat.on)
            px = np.clip(((x + .5) / size - box[0]) / box[2] * s.w, 0, s.w - 1).astype(int)
            py = np.clip(((y + .5) / size - box[1]) / box[3] * s.h, 0, s.h - 1).astype(int)
            full = Flat.spread(np.dstack([s.col, *s.lean()]), s.on > .9)
            got = full[py, px]
            t, b, nn = flat.frame(n)
            out = np.array([0, 1.0, 0]) - nn * nn[:, 1:2]
            fore = np.array([1.0, 0, 0]) - nn * nn[:, :1]
            bent = unit(nn + unit(out) * got[:, 3:4] + unit(fore) * got[:, 4:5])
            m = unit(np.linalg.solve(np.stack([t, b, nn], -1) + 1e-6 * np.eye(3), bent[..., None])[..., 0])
            col[flat.on], have[flat.on] = got[:, :3], True
            face[flat.on] = np.stack([m[:, 0] * .5 + .5, m[:, 1] * .5 + .5, np.full(len(m), self.gloss)], 1)
        save(srgb(lit(Flat.spread(col, have), self.light)), f"{self.name}.webp", 84)
        # Which way they lean needs half as fine a picture.
        face = Flat.spread(face, have)
        save(sum(face[a::2, b::2] for a in (0, 1) for b in (0, 1)) / 4, f"{self.name}-facing.webp", 84)

    def finish(self, c, p, w, beak, tip, foot, cere=None):
        d = np.linalg.norm(p - self.eye, axis=1) / self.ball
        x, y, z = p.T
        horn = rgb(beak) * (1 - smooth(.300, .322, x))[:, None] + rgb(tip) * smooth(.300, .322, x)[:, None]
        c = over(c, w["beak"], horn)
        if cere is not None:
            c = over(c, w["beak"] * (1 - smooth(.292, .298, x)) * smooth(-.012, -.004, z), rgb(cere))
            c = over(c, np.exp(-((z - (.0035 + .06 * (x - .27))) / .0032) ** 2) * smooth(.248, .256, x) * (1 - smooth(.300, .306, x)) * (w["beak"] + w["head"]), rgb(cere) * .85)
        c = over(c, w["foot"], rgb(foot))
        c = over(c, w["foot"] * smooth(.178, .19, -x), rgb((.012, .011, .010)))
        c = over(c, 1 - smooth(1.05, 1.45, d), rgb((.02, .015, .012)))
        c = over(c, 1 - smooth(.92, 1.02, d), rgb(self.iris))
        c = over(c, 1 - smooth(.50, .60, np.linalg.norm(p - (np.array(self.eye) + np.array((.35, .93, .1)) * self.ball * .9), axis=1) / self.ball), rgb((.004, .004, .004)))
        return c, np.clip((1 - smooth(.92, 1.02, d)) + .45 * w["beak"] + .2 * w["foot"] + self.gloss, 0, 1)


class Golden(Flyer):
    name = "golden"

    def vane(self, g, i, under, rng):
        r = 1 + rng.normal(0, .10)
        if under:
            return {"primary": vane(rgb((.215, .170, .125)) * r, rgb((.095, .070, .050)) * r, dark=(.86, (.040, .030, .024)), speck=.5, from_=.62),
                    "secondary": vane(rgb((.20, .155, .110)) * r, rgb((.13, .098, .070)) * r, dark=(.84, (.045, .033, .026)), speck=.8, from_=.6),
                    "tertial": vane(rgb((.12, .085, .058)) * r), "tail": vane(rgb((.19, .15, .115)) * r, (.12, .09, .065), dark=(.80, (.045, .034, .028)), speck=.8),
                    "cover": vane((.20, .115, .055), pale=((.33, .20, .10), .5))}.get(g, vane(rgb((.088, .053, .031)) * r, rgb((.060, .037, .023)) * r, pale=((.17, .105, .058), .35)))
        return {"primary": vane(rgb((.085, .062, .046)) * r, rgb((.042, .031, .025)) * r),
                "secondary": vane(rgb((.105, .078, .057)) * r, rgb((.070, .050, .036)) * r, speck=.55, pale=((.15, .11, .075), .35)),
                "tertial": vane(rgb((.12, .082, .055)) * r, pale=((.20, .14, .09), .4)),
                "greater": vane(rgb((.105, .068, .043)) * r, rgb((.13, .084, .050)) * r, pale=((.24, .16, .09), .55)),
                "median": vane(rgb((.13, .082, .047)) * r, rgb((.22, .142, .075)) * r, pale=((.36, .245, .135), .7)),
                "lesser": vane(rgb((.095, .056, .032)) * r, rgb((.135, .082, .045)) * r, pale=((.24, .150, .080), .6)),
                "marginal": vane(rgb((.105, .062, .034)) * r, pale=((.24, .150, .078), .5)),
                "tail": vane(rgb((.12, .092, .070)) * r, rgb((.075, .056, .043)) * r, dark=(.78, (.036, .027, .023)), speck=.9),
                "cover": vane(rgb((.105, .066, .040)) * r, pale=((.20, .13, .075), .5))}[g]

    def coat(self, p, n, w, h):
        x, y, z = p.T
        t, side, mark = self.scales(p)
        c = rgb((.085, .050, .029)) * (.72 + .5 * mark)[:, None]
        c = over(c, smooth(.55, .95, side) * .55, rgb((.21, .130, .068)))
        gold = smooth(.125, .205, x + .25 * z) * smooth(-.030, .022, z)
        c = over(c, gold * .95, rgb((.42, .235, .085)) * (.6 + .55 * mark + .3 * (h - .5))[:, None])
        c = over(c, gold * (1 - smooth(.15, .6, 1 - t)) * .4, rgb((.13, .070, .032)))
        c = over(c, (w["head"] + w["neck"]) * (1 - smooth(-.015, .012, z)) * .8, rgb((.085, .050, .030)))
        c = over(c, w["head"] * smooth(.262, .285, x) * .7, rgb((.12, .072, .042)))
        c = over(c, w["leg"] * .85, rgb((.33, .200, .092)) * (.8 + .4 * h)[:, None])
        return self.finish(c, p, w, (.10, .105, .115), (.018, .018, .020), (.66, .42, .05), (.66, .46, .06))



class Bald(Flyer):
    name = "bald"
    deep, fan, tail = 1.02, 19, .285
    beak = [(.283, .013, 0, .0195, .023, .0155), (.308, .012, 0, .0170, .020, .0125), (.330, .002, 0, .0125, .014, .0090), (.338, -.016, 0, .006, .007, .005)]
    iris = (.62, .52, .22)

    def vane(self, g, i, under, rng):
        r = 1 + rng.normal(0, .10)
        if g == "tail":
            return vane(rgb((.80, .78, .73)) * (1 + .3 * (r - 1)), rgb((.88, .87, .84)), speck=.15)
        if g == "cover":
            return vane((.74, .71, .65), pale=((.95, .94, .9), .5))
        if under:
            return {"primary": vane(rgb((.115, .092, .074)) * r, rgb((.045, .036, .030)) * r), "secondary": vane(rgb((.075, .058, .046)) * r, rgb((.050, .038, .030)) * r)}.get(g, vane(rgb((.052, .036, .026)) * r, pale=((.11, .078, .054), .4)))
        return {"primary": vane(rgb((.046, .036, .030)) * r, rgb((.026, .021, .018)) * r), "secondary": vane(rgb((.058, .043, .034)) * r, rgb((.042, .031, .025)) * r, pale=((.10, .075, .055), .3))}.get(g, vane(rgb((.066, .045, .032)) * r, rgb((.050, .034, .025)) * r, pale=((.150, .105, .070), .6)))

    def coat(self, p, n, w, h):
        x, y, z = p.T
        t, side, mark = self.scales(p)
        c = rgb((.058, .038, .027)) * (.7 + .5 * mark)[:, None]
        c = over(c, smooth(.55, .95, side) * .6, rgb((.150, .102, .066)))
        ragged = x + .014 * (mark - .5) + .008 * (h - .5)
        white = np.maximum(smooth(.142, .156, ragged), smooth(.185, .20, -ragged)) * (1 - w["leg"]) * (1 - w["foot"])
        c = over(c, white, rgb((.84, .82, .77)) * (.90 + .10 * mark + .08 * (h - .5) - .18 * smooth(.6, .95, side))[:, None])
        c = over(c, w["leg"] * (1 - w["foot"]) * .8, rgb((.060, .040, .028)))
        return self.finish(c, p, w, (.80, .50, .06), (.74, .46, .07), (.80, .54, .07), (.80, .50, .06))


class Hawk(Flyer):
    """A red-tailed hawk."""
    name = "hawk"
    k, half, deep, fingers, slot = .62, .615, 1.10, 5, .34
    fan, tail, plume, curl = 25, .205, .027, .075
    feather = .036
    beak = [(.283, .013, 0, .0165, .017, .0135), (.298, .010, 0, .0130, .015, .0100), (.310, .001, 0, .0095, .010, .0070), (.315, -.011, 0, .0045, .005, .004)]
    eye, ball, iris = (.262, .0310, .0265), .0072, (.30, .15, .045)

    def longs(self):
        return [.32, .335, .365, .385, .375, .335, .275]

    def vane(self, g, i, under, rng):
        r = 1 + rng.normal(0, .07)
        if g == "tail":
            return vane(rgb((.62, .36, .22)) * r if under else rgb((.46, .150, .055)) * r, dark=(.88, (.075, .038, .024)), pale=((.62, .40, .26), .25), speck=.2)
        if under:
            pale = (.70, .64, .55)
            return {"primary": vane(rgb(pale) * r, rgb((.46, .42, .37)) * r, dark=(.80 if i > 4 else .90, (.055, .046, .040)), bars=(5.5, (.30, .26, .22), .45)),
                    "secondary": vane(rgb(pale) * r, dark=(.89, (.075, .062, .052)), bars=(6, (.32, .27, .22), .5)),
                    "tertial": vane(rgb(pale) * r, bars=(6, (.32, .27, .22), .4)), "greater": vane(rgb((.72, .66, .56)) * r, bars=(3, (.36, .25, .17), .4)),
                    "cover": vane((.74, .68, .58))}.get(g, vane(rgb((.66, .52, .38)) * r, pale=((.78, .70, .58), .5), speck=.6))
        return {"primary": vane(rgb((.115, .086, .064)) * r, rgb((.052, .040, .032)) * r, bars=(6, (.045, .034, .027), .5)),
                "secondary": vane(rgb((.130, .096, .070)) * r, bars=(6.5, (.055, .040, .030), .55), pale=((.30, .24, .18), .4)),
                "tertial": vane(rgb((.125, .088, .060)) * r, bars=(5, (.055, .040, .030), .4), pale=((.32, .25, .18), .5)),
                "greater": vane(rgb((.105, .074, .050)) * r, pale=((.30, .23, .16), .6)), "cover": vane((.42, .26, .16), pale=((.62, .50, .38), .6))}.get(g, vane(rgb((.105, .070, .045)) * r, pale=((.30, .215, .145), .65), speck=.7))

    def coat(self, p, n, w, h):
        x, y, z = p.T
        t, side, mark = self.scales(p)
        back = rgb((.115, .074, .046)) * (.65 + .6 * mark)[:, None]
        back = over(back, smooth(.5, .95, side) * .7, rgb((.32, .225, .145)))
        belly = rgb((.76, .69, .58)) * (.92 + .16 * (mark - .5))[:, None]
        streak = np.exp(-(side / .5) ** 2) * (mark > .28)
        belly = over(belly, streak * np.exp(-((x + .035) / .05) ** 2) * .9, rgb((.16, .095, .055)))
        belly = over(belly, np.exp(-((x - .12) / .035) ** 2) * smooth(.03, .06, y) * .7, rgb((.40, .24, .13)))
        under = 1 - smooth(-.030, .004, z + .02 * (mark - .5))
        under = under * (1 - w["head"]) + w["head"] * np.exp(-((x - .245) / .022) ** 2) * (1 - smooth(-.012, .0, z)) * .8
        c = over(back, under, belly)
        c = over(c, w["head"] * smooth(-.004, .01, z) * .5, rgb((.17, .100, .055)) * (.8 + .4 * h)[:, None])
        c = over(c, w["leg"] * .9, rgb((.62, .48, .34)))
        return self.finish(c, p, w, (.13, .14, .15), (.025, .025, .028), (.62, .52, .10), (.70, .56, .10))


class Vulture(Flyer):
    """A turkey vulture: two-toned below, with a small bare red head."""
    name = "vulture"
    k, half, deep, fingers, slot, seat = .86, .87, 1.0, 6, .40, .024
    fan, tail, plume, curl = 13, .275, .034, .085
    feather = .034
    shag = {"torso": .8, "neck": .9, "head": .1, "beak": 0.0, "leg": .6, "foot": 0.0}
    beak = [(.262, .006, 0, .0130, .0125, .0095), (.284, .004, 0, .0110, .0115, .0080), (.302, -.001, 0, .0090, .0100, .0065), (.308, -.012, 0, .0045, .005, .004)]
    eye, ball, iris = (.243, .0135, .0165), .0045, (.10, .055, .03)

    def clay(self):
        parts = super().clay()
        parts[1] = Long([(.12, .002, 0, .052, .058, .064), (.165, .006, 0, .040, .042, .046), (.195, .008, 0, .027, .028, .029)], "neck", .03)
        parts[2] = Long([(.185, .007, 0, .019, .019, .019), (.215, .009, 0, .0195, .019, .0190), (.242, .008, 0, .0185, .0175, .0165), (.262, .006, 0, .0135, .0130, .0105)], "head", .012)
        parts[3] = Round((.243, .0165, .014), (.012, .0045, .005), "head", .005, pitch=-8)
        return parts

    def vane(self, g, i, under, rng):
        r = 1 + rng.normal(0, .07)
        if under:
            return {"primary": vane(rgb((.36, .345, .33)) * r, rgb((.25, .235, .225)) * r, dark=(.84, (.075, .068, .064)), speck=.25), "secondary": vane(rgb((.34, .325, .31)) * r, dark=(.91, (.10, .092, .086)), speck=.25),
                    "tertial": vane(rgb((.27, .255, .24)) * r), "tail": vane(rgb((.27, .255, .24)) * r, speck=.2)}.get(g, vane(rgb((.026, .021, .019)) * r, pale=((.055, .045, .039), .4)))
        return {"primary": vane(rgb((.042, .035, .031)) * r, rgb((.026, .022, .020)) * r), "secondary": vane(rgb((.050, .041, .036)) * r, pale=((.115, .092, .074), .45)), "tail": vane(rgb((.048, .040, .036)) * r)}.get(g, vane(rgb((.044, .034, .028)) * r, pale=((.125, .092, .068), .55)))

    def coat(self, p, n, w, h):
        x, y, z = p.T
        t, side, mark = self.scales(p)
        c = rgb((.034, .027, .024)) * (.7 + .5 * mark)[:, None]
        c = over(c, smooth(.55, .95, side) * .5 * smooth(-.02, .03, z), rgb((.110, .082, .062)))
        skin_ = np.clip(w["head"] + smooth(.187, .197, x + .004 * (h - .5)), 0, 1)
        folds = blotch(p, .006, 6)
        c = over(c, skin_, rgb((.33, .075, .060)) * (.65 + .55 * folds)[:, None])
        c = over(c, skin_ * smooth(.225, .20, x) * .5, rgb((.20, .045, .045)))
        c = over(c, w["leg"] * .7, rgb((.035, .028, .024)))
        return self.finish(c, p, w, (.72, .62, .48), (.76, .68, .55), (.55, .40, .34))

    def finish(self, c, p, w, beak, tip, foot, cere=None):
        c, wet = super().finish(c, p, w, beak, tip, foot)
        x = p[:, 0]
        c = over(c, w["beak"] * (1 - smooth(.280, .288, x)), rgb((.46, .085, .065)))
        return c, wet


class Raven(Flyer):
    name = "raven"
    k, half, deep, fingers, slot = .72, .62, 1.0, 5, .34
    fan, tail, plume, wedge, curl = 17, .235, .026, .26, .070
    feather, gloss = .034, .30
    beak = [(.280, .010, 0, .0195, .0190, .0125), (.310, .009, 0, .0170, .0165, .0100), (.338, .004, 0, .0120, .0115, .0070), (.358, -.006, 0, .0050, .0050, .0035)]
    eye, ball, iris = (.264, .0225, .0270), .0050, (.030, .020, .014)
    shag = {"torso": .8, "neck": 1.5, "head": .8, "beak": 0.0, "leg": .6, "foot": 0.0}

    def longs(self):
        return [.33, .345, .39, .43, .425, .38, .29]

    def extra_clay(self):
        return [Round((.205, -.022, 0), (.040, .026, .032), "neck", .02)]   # its beard

    def vane(self, g, i, under, rng):
        r = 1 + rng.normal(0, .12)
        c = rgb((.026, .026, .031) if under else (.019, .020, .027)) * r
        return vane(c, c * (.8, .85, .95), pale=(rgb((.055, .062, .088)), .45))

    def coat(self, p, n, w, h):
        t, side, mark = self.scales(p)
        c = rgb((.018, .019, .026)) * (.75 + .5 * mark)[:, None]
        c = over(c, smooth(.55, .95, side) * .5, rgb((.060, .066, .096)))
        c, wet = self.finish(c, p, w, (.022, .022, .025), (.020, .020, .023), (.020, .020, .022))
        return c, wet


class Crane(Beast):
    """A sandhill crane, standing: folded wings with a bustle over the tail, a bare red brow, long thin legs."""
    legs = .8
    name, cell, near, far = "crane", 0.0042, 4400, 500
    tuft, blend = (0.004, 0.022, 0.0010), 0.010
    shag = {"torso": .7, "wing": .8, "neck": 1.0, "head": .5, "beak": 0.0, "back": .2}
    sharp = {"head": 2.6, "beak": 2.0, "neck": 1.3, "back": 1.0}
    pieces = {"head": 1, "beak": 1, "back": 2, "wing": 3}
    turns = ((-.01, .66), (-.055, .385)), ((-.01, .66), (-.055, .385))
    necks = [(.14, .775, 0), (.225, .855, 0), (.258, .945, 0), (.250, 1.035, 0), (.252, 1.11, 0), (.275, 1.160, 0)]
    eye, ball = (.303, .0235, 1.1815), .0058

    def clay(self):
        reach = [(.060, .078, .056), (.037, .044, .035), (.0275, .029, .0265), (.0235, .024, .0225), (.0225, .023, .0220), (.0235, .024, .0230)]
        toe = lambda x, y, k=.0085: Branch([(-.025, .057, .022, .0100), (-.025 + .5 * x, .057 + .5 * y, .0125, k), (-.025 + x, .057 + y, .008, .0060)], "back", .006)
        return [
            Long([(-.37, .635, 0, .025, .030, .028), (-.28, .680, 0, .060, .070, .064), (-.14, .715, 0, .095, .105, .098), (.02, .735, 0, .105, .125, .110), (.14, .755, 0, .088, .115, .088), (.215, .800, 0, .050, .065, .052)], "torso", .04),
            Long([(.155, .770, .062, .046, .060, .030), (.05, .765, .082, .066, .090, .040), (-.12, .730, .084, .062, .088, .040), (-.27, .672, .060, .050, .070, .036), (-.38, .595, .030, .042, .058, .034), (-.455, .510, .010, .030, .040, .026), (-.490, .430, .004, .010, .014, .010)], "wing", .010),
            Long([(x, z, y, *r) for (x, z, y), r in zip(self.necks, reach)], "neck", .04),
            Long([(.262, 1.166, 0, .022, .025, .024), (.292, 1.177, 0, .027, .028, .0265), (.322, 1.173, 0, .019, .021, .0195), (.342, 1.167, 0, .012, .013, .0125)], "head", .014),
            Long([(.330, 1.169, 0, .0125, .0115, .0105), (.390, 1.157, 0, .0080, .0085, .0070), (.465, 1.142, 0, .0025, .0030, .0030)], "beak", .006),
            Round((self.eye[0], self.eye[1] - .003, self.eye[2]), (self.ball,) * 3, "head", .001),
            Long([(-.015, .700, .050, .052, .052, .040), (.0, .600, .056, .034, .036, .029), (-.012, .545, .057, .018, .020, .017), (-.035, .465, .057, .0100, .0100, .0095), (-.055, .390, .057, .0135, .0130, .0125), (-.047, .310, .057, .0085, .0085, .0080), (-.032, .120, .057, .0082, .0082, .0080), (-.025, .030, .057, .0095, .0095, .0095)], "back", .02),
            toe(.105, .0), toe(.080, .050), toe(.080, -.045),
        ]

    def way(self, p, w, clay):
        down = w["neck"][:, None]
        return unit(np.array([-1.0, 0, -.35]) * (1 - down) + np.array([-.2, 0, -1.0]) * down)

    def quill(self, p, w):
        """Its wing's feathers, longer toward the back, and small ones on the body."""
        r = np.where((w["wing"] > .5) & (p[:, 0] < -.06), .064, np.where(w["wing"] > .5, .044, .034))
        down = p[:, 2] - .38 * p[:, 0]
        u, v = -(p[:, 0] + .38 * p[:, 2]) / (.75 * r), down / (.62 * r)
        row = np.floor(u)
        best, tile, side, mark = np.full(len(p), -1e9), np.zeros(len(p)), np.zeros(len(p)), np.zeros(len(p))
        for i in (0, 1, 2):
            a = row - i
            for j in (-1, 0, 1):
                b = np.round(v - .5 * (a % 2)) + j
                dv, du = v - b - .5 * (a % 2), u - a
                f = (du / 2.0) ** 2 * .8 + (dv / .72) ** 2 * (1.25 - .25 * du)
                on = (f < 1) & (-a > best)
                best[on], tile[on], side[on], mark[on] = -a[on], np.clip(du / 2.2, 0, 1)[on], np.sqrt(np.clip(f, 0, 1))[on], (np.sin(a * 12.9 + b * 78.2) * 43758.5 % 1)[on]
        return tile, side, mark

    def relief(self, p, w):
        t, side, _ = self.quill(p, w)
        return .0040 * (1 - side ** 3) * (w["wing"] + .6 * w["torso"])

    def bare(self, p, w):
        return np.clip(w["beak"] + 1 - smooth(self.ball, 1.3 * self.ball, np.linalg.norm(p - self.eye, axis=1)) + w["back"] * (1 - smooth(.53, .56, p[:, 2])), 0, 1)

    def coat(self, p, n, w, h):
        x, y, z = p.T
        t, side, mark = self.quill(p, w)
        feathers = np.clip(w["wing"] + w["torso"], 0, 1)
        c = rgb((.34, .335, .33)) * (.92 + .2 * (h - .5))[:, None]
        c = over(c, feathers * .5, rgb((.27, .262, .255)) * (.7 + .6 * mark)[:, None])
        c = over(c, feathers * smooth(.6, .95, side) * .55, rgb((.47, .455, .44)))
        rust = blotch(p, .07, 3) + .22 * (mark - .5)
        c = over(c, feathers * smooth(.42, .72, rust) * smooth(.60, .74, z) * .6, rgb((.30, .195, .120)))   # they rub themselves with mud
        c = over(c, w["wing"] * (1 - smooth(-.40, -.30, x)) * .55, rgb((.13, .122, .118)))
        c = over(c, w["neck"] * smooth(1.05, 1.16, z) * .4, rgb((.46, .455, .45)))
        q = p - self.eye
        cheek = np.exp(-((q[:, 0] + .010) / .018) ** 2 - ((q[:, 2] + .017) / .011) ** 2) * w["head"]
        c = over(c, cheek * .8, rgb((.66, .65, .64)))
        crown = w["head"] * smooth(.272, .284, x) * smooth(.0, .004, q[:, 2] - .10 * np.maximum(0, .30 - x) + .10 * np.maximum(0, x - .30))
        c = over(c, np.maximum(crown, w["head"] * smooth(.314, .322, x) * (q[:, 2] > -.010)), rgb((.36, .035, .030)))
        c = over(c, w["beak"], rgb((.085, .080, .074)))
        c = over(c, w["back"] * (1 - smooth(.53, .57, z)), rgb((.040, .037, .035)))
        d = np.linalg.norm(q, axis=1) / self.ball
        c = over(c, 1 - smooth(1.05, 1.4, d), rgb((.03, .012, .010)))
        c = over(c, 1 - smooth(.92, 1.0, d), rgb((.60, .22, .03)))
        c = over(c, 1 - smooth(.45, .55, np.linalg.norm(q / self.ball - np.array((.2, .97, .05)) * .9, axis=1)), rgb((.004, .004, .004)))
        return c, np.clip(1 - smooth(.92, 1.0, d) + .3 * w["beak"], 0, 1)


ALL = [Crane, Hawk, Golden, Bald, Vulture, Raven]
