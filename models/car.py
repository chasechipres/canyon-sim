"""An off-road wagon to drive in the canyon. It's nobody's: the shape is made up here, with no badge and no maker's lines.
Real size, in metres. x runs forward, y to the left, z up, and it stands on z = 0. The body is a skin bent round the car and up its
side, and every panel is cut out of it (panels.py) with a gap to the next, as on a real one. Only the left half is made ("car" and
"glass"); src/explore/carShape.ts mirrors it. "odd" is what there's one of, and "wheel" stands around its own middle.
Each corner says what it's made of and how much of its surroundings it sees. All sizes are estimates."""
import math

import numpy as np

from panels import Flat, Heap, blur, bowed, brick, clipped, even, lathe, open_air, outward, panel, past, ribbon, rounded, soft, solid, swept, tube, write

# The app has their colours, in this order (carShape.ts).
TRIM, PAINT, ROOF, METAL, RIM, RUBBER, SEAT, LAMP, TAIL, AMBER, CHROME, ACCENT, CASE, PLATE, GLASS = range(15)
WHEELS, TYRE, WIDE, SPARE = (1.33, -1.30), 0.42, 0.135, (-2.32, 0.0, 0.93)
GAP = 0.004
half, glass, odd, wheel = Heap(), Heap(), Heap(), Heap()


class Body:
    """The skin below the windows: s goes from the middle of the nose round the left side to the middle of the tail, t up from the sill
    and over the shoulder."""
    plan, s = even(rounded(bowed(2.075, 2.025, 0.875) + [(2.02, 0.875), (0.9, 0.912), (-1.4, 0.912), (-2.06, 0.885)] + bowed(-2.105, -2.062, 0.885)[::-1], [0] * 8 + [0.15, 0.6, 0.6, 0.11] + [0] * 8, 12, False), 0.005)
    plan = blur(plan, s, 0.02, True)
    side, t = even(rounded([(-0.055, 0.44), (-0.004, 0.60), (0.008, 0.87), (0.004, 0.945), (-0.020, 0.985), (-0.030, 1.085), (-0.115, 1.10)], [0, 0.4, 0.3, 0.02, 0.02, 0.045, 0], 8, False), 0.002)
    side = blur(side, t, 0.004)  # out from the plan, and height

    @classmethod
    def crest(cls, x):
        """How high the shoulder is: lower toward the nose."""
        return 1.09 - 0.075 * np.clip((x - 0.75) / 1.3, 0, 1) ** 1.6

    @classmethod
    def at(cls, q):
        q = np.asarray(q, float)
        s, t, p = q[..., 0], q[..., 1], past(cls.plan, cls.s, q[..., 0])
        way = past(cls.plan, cls.s, s + 0.004) - past(cls.plan, cls.s, s - 0.004)
        way /= np.linalg.norm(way, axis=-1, keepdims=True)
        out, z = np.interp(t, cls.t, cls.side[:, 0]), np.interp(t, cls.t, cls.side[:, 1])
        return np.stack([p[..., 0] + way[..., 1] * out, p[..., 1] - way[..., 0] * out, 0.44 + (z - 0.44) * (cls.crest(p[..., 0]) - 0.44) / 0.65], -1)

    @classmethod
    def spot(cls, s, z):
        z = 0.44 + (np.asarray(z, float) - 0.44) * 0.65 / (cls.crest(np.interp(s, cls.s, cls.plan[:, 0])) - 0.44)
        return np.stack(np.broadcast_arrays(s, np.interp(z, cls.side[:, 1], cls.t)), -1)

    @classmethod
    def place(cls, x, z):
        """Where on the skin a spot on the car's side is."""
        return cls.spot(np.interp(-np.asarray(x, float), -cls.plan[185:-185, 0], cls.s[185:-185]), z)

    @classmethod
    def nose(cls, y, z):
        """The same in front, by how far from the middle."""
        return cls.spot(np.interp(y, cls.plan[:185, 1], cls.s[:185]), z)

    @classmethod
    def tail(cls, y, z):
        return cls.spot(np.interp(y, cls.plan[:-185:-1, 1], cls.s[:-185:-1]), z)


class Cabin:
    """The skin with the windows in it: the same way round, leaning in as it goes up and over onto the roof."""
    low = rounded(bowed(0.95, 0.90, 0.815) + [(0.895, 0.815), (0.3, 0.842), (-1.4, 0.842), (-2.03, 0.805)] + bowed(-2.055, -2.032, 0.805)[::-1], [0] * 8 + [0.10, 0.5, 0.5, 0.09] + [0] * 8, 12, False)
    high = rounded(bowed(0.42, 0.37, 0.665) + [(0.365, 0.665), (-0.2, 0.69), (-1.3, 0.69), (-1.80, 0.655)] + bowed(-1.82, -1.802, 0.655)[::-1], [0] * 8 + [0.10, 0.5, 0.5, 0.09] + [0] * 8, 12, False)
    # The same share of the way round is the same part of the car at every height.
    s = sum(np.r_[0, np.cumsum(np.linalg.norm(np.diff(a, axis=0), axis=1))] for a in (low, high)) / 2
    foot, tall = 1.075, 0.69
    side, t = even(rounded([(0.0, 0.0), (0.016, 0.33), (0.004, 0.63), (-0.012, 0.692), (-0.080, 0.705)], [0, 0.8, 0.12, 0.045, 0], 8, False), 0.002)
    side = blur(side, t, 0.004)

    @classmethod
    def raw(cls, s, z):
        lo, hi = past(cls.low, cls.s, s), past(cls.high, cls.s, s)
        return lo + (hi - lo) * (z / cls.tall)[..., None]

    @classmethod
    def at(cls, q):
        q = np.asarray(q, float)
        s, out, z = q[..., 0], np.interp(q[..., 1], cls.t, cls.side[:, 0]), np.interp(q[..., 1], cls.t, cls.side[:, 1])
        p = sum(cls.raw(s + d, z) for d in (-0.02, -0.01, 0, 0.01, 0.02)) / 5
        way = cls.raw(s + 0.03, z) - cls.raw(s - 0.03, z)
        way /= np.linalg.norm(way, axis=-1, keepdims=True)
        return np.stack([p[..., 0] + way[..., 1] * out, p[..., 1] - way[..., 0] * out, cls.foot + z], -1)

    @classmethod
    def up(cls, z):
        return float(np.interp(z - cls.foot, cls.side[:, 1], cls.t))

    @classmethod
    def place(cls, x, z):
        """Where on the skin a spot on the side is: found by halving."""
        t, lo, hi = cls.up(z), cls.s[8], cls.s[-9]
        for _ in range(30):
            m = (lo + hi) / 2
            lo, hi = (m, hi) if cls.at((m, t))[0] > x else (lo, m)
        return lo, t


END, OVER = Body.s[-1], Body.t[-1]
LOW, NOSE, CORNER, BEND = Body.place(0, 0.585)[1], 0.905, END - 0.80, np.linspace(0.74, 1.02, 9)  # where the doors end below, and the nose's and tail's own pieces begin


def flat(points):
    return [tuple(map(float, p)) for p in points]


def arch(x):
    """The opening over a wheel, from the front of it to the back, as spots on the skin."""
    a = rounded([(x + 0.60, 0.40), (x + 0.395, 0.915), (x - 0.395, 0.915), (x - 0.60, 0.40)], [0, 0.20, 0.20, 0], 7, False)
    a, _ = even(a, 0.05)
    return Body.place(a[:, 0], np.maximum(a[:, 1], 0.4401))


def sides():
    f, b = arch(WHEELS[0]), arch(WHEELS[1])
    x0, x1, x2 = (float(Body.place(x, 1)[0]) for x in (0.80, -0.10, -0.86))  # where doors meet
    top = OVER - 0.002
    panel(half, Body, [(NOSE + GAP, LOW)] + flat(p for p in f if p[1] > LOW) + [(x0 - GAP, LOW), (x0 - GAP, top), (NOSE + GAP, top)], PAINT, grid=0.12, columns=BEND)
    grip = lambda x: rounded([tuple(Body.place(x + dx, z)) for dx, z in ((0.10, 0.905), (-0.10, 0.905), (-0.10, 0.955), (0.10, 0.955))], 0.018, 3)
    panel(half, Body, rounded([(x0 + GAP, LOW), (x1 - GAP, LOW), (x1 - GAP, top), (x0 + GAP, top)], [0.03, 0.03, 0, 0], 3), PAINT, [grip(0.05)], grid=0.13)
    # The back door is cut round the wheel, and what's behind it goes on to the tail lamp.
    round_ = [(p[0] - 0.012, p[1]) for p in b if p[1] > LOW and p[0] < x2 - 0.01]
    panel(half, Body, [(x1 + GAP, LOW), (round_[0][0], LOW)] + flat(round_) + [(x2 - GAP, round_[-1][1] + 0.05), (x2 - GAP, top), (x1 + GAP, top)], PAINT, [grip(-0.71)], grid=0.13)
    rest = flat(p for p in b if p[1] > LOW and p[0] > x2 + GAP)
    panel(half, Body, [(x2 + GAP, rest[0][1])] + rest[1:] + [(CORNER - GAP, LOW), (CORNER - GAP, top), (x2 + GAP, top)], PAINT, grid=0.12)
    for x in (0.05, -0.71):  # a bar to pull, with room for a hand behind it
        c = Body.at(Body.place(x, 0.93))
        brick(half, (x - 0.112, x + 0.112), (c[1] - 0.012, c[1] + 0.016), (c[2] + 0.004, c[2] + 0.032), TRIM, 0.008)
        panel(half, Body, grip(x), TRIM, lift=-0.018, roll=0)
    # What shows in the gaps.
    low = LOW - 0.01
    panel(half, Body, [(NOSE - 0.04, low)] + flat(p for p in f if p[1] > low) + flat(p for p in b if p[1] > low) + [(CORNER + 0.1, low), (CORNER + 0.1, OVER), (NOSE - 0.04, OVER)], TRIM, lift=-0.013, roll=0, grid=0.4)
    # Black cladding under the doors and round the wheels.
    line = [(s, LOW - 0.035) for s in np.linspace(f[-1][0] - 0.03, b[0][0] + 0.03, 12)]
    swept(half, Body, line, [(-0.040, -0.01), (-0.036, 0.016), (-0.02, 0.026), (0.075, 0.030), (0.10, 0.022), (0.115, -0.03)], TRIM)
    for a in (f, b):
        swept(half, Body, a, [(0.018, -0.10), (0.018, 0.030), (0.010, 0.044), (-0.045, 0.040), (-0.060, 0.028), (-0.068, -0.006)], TRIM)
    # What one sees behind the wheels.
    for x in WHEELS:
        ring = rounded([(x + 0.64, 0.30), (x + 0.44, 0.95), (x - 0.44, 0.95), (x - 0.64, 0.30)], [0, 0.22, 0.22, 0], 5, False)
        p = [(a, y, c) for a, c in ring for y in (0.90, 0.40)]
        q = outward(p, [(2 * k, 2 * k + 1, 2 * k + 3, 2 * k + 2) for k in range(len(ring) - 1)], lambda m: np.array([x, m[1], 0.42]))
        soft(half, p, [w[::-1] for w in q], TRIM)
        soft(half, [(a, 0.44, c) for a, c in ring], outward([(a, 0.44, c) for a, c in ring], [tuple(range(len(ring)))], lambda m: np.array([x, 0, 0.42])), TRIM)
    # A step to climb in by.
    brick(half, (WHEELS[1] + 0.70, WHEELS[0] - 0.70), (0.80, 0.955), (0.345, 0.385), TRIM, 0.014)
    for x in (0.45, -0.42):
        brick(half, (x - 0.03, x + 0.03), (0.5, 0.84), (0.36, 0.40), TRIM)
    # A flap over the filler, and a lamp to turn by.
    ribbon(half, Body, Body.place(-1.74, 0.90) + 0.075 * np.array([(np.cos(a), np.sin(a)) for a in np.linspace(0, 2 * math.pi, 17)]), 0.006, TRIM, step=0.03)
    panel(half, Body, [tuple(Body.place(x, z)) for x, z in ((1.972, 0.80), (1.935, 0.80), (1.935, 0.90), (1.972, 0.90))], AMBER, lift=0.006, roll=0.003, deep=0.008)


def nose():
    F = lambda y, z: tuple(map(float, Body.nose(y, z)))
    box = lambda y0, y1, z0, z1, r=0.0, n=3: rounded([F(y0, z0), F(y1, z0), F(y1, z1), F(y0, z1)], [r if y0 else 0, r, r, r if y0 else 0], n)
    mid, edge = ((0, 0.0),), NOSE - GAP
    # Paint round one dark band that holds the lamps.
    a, b, c, d, e = (F(0, z)[1] for z in (0.66, 0.725, 0.727, 0.953, 0.955))
    panel(half, Body, [(0, e), (edge, e), (edge, OVER - 0.002), (0, OVER - 0.002)], PAINT, grid=0.12, middle=mid, columns=BEND)
    panel(half, Body, [(0, a), (edge, a), (edge, b), (0, b)], PAINT, grid=0.12, middle=mid)
    panel(half, Body, [(F(0.82, 0.8)[0], c), (edge, c), (edge, d), (F(0.82, 0.8)[0], d)], PAINT, grid=0.12)
    panel(half, Body, [(0, LOW - 0.02), (edge + 0.02, LOW - 0.02), (edge + 0.02, OVER), (0, OVER)], TRIM, lift=-0.045, roll=0, grid=0.15)
    # The band: a frame, bars behind it, and a lamp at each end.
    lamp = box(0.535, 0.785, 0.765, 0.915, 0.035, 4)
    panel(half, Body, box(0, 0.80, 0.745, 0.935, 0.05, 5), TRIM, [box(0, 0.50, 0.765, 0.915, 0.025, 4), lamp], lift=0.006, roll=0.006, deep=0.045, grid=0.12, middle=mid)
    for z in (0.795, 0.84, 0.885):
        swept(half, Body, [F(y, z) for y in np.linspace(0, 0.50, 7)], [(-0.012, -0.040), (-0.012, -0.012), (0.0, -0.006), (0.012, -0.012), (0.012, -0.040)], CASE)
    # A lamp: a dark bowl, two square lights in it, and a thin line of light under them.
    panel(half, Body, lamp, TRIM, lift=-0.040, roll=0)
    for y in (0.560, 0.675):
        panel(half, Body, box(y, y + 0.085, 0.795, 0.880, 0.018), CHROME, lift=-0.024, roll=0.005, deep=0.02)
        panel(half, Body, box(y + 0.013, y + 0.072, 0.808, 0.867, 0.012), LAMP, lift=-0.018, roll=0.003, deep=0.008)
    swept(half, Body, [F(y, 0.778) for y in np.linspace(0.555, 0.768, 5)], [(-0.005, -0.03), (-0.005, -0.012), (0.005, -0.012), (0.005, -0.03)], LAMP)
    panel(glass, Body, lamp, GLASS, roll=0)
    # The hood, with a raised middle.
    dome = lambda x, y: 0.018 / (1 + np.exp((np.abs(y) - 0.42 + 0.05 * (x - 1)) / 0.012)) / (1 + np.exp((x - 1.80) / 0.03))
    # In front the shoulder's height is that of the nose, a hand further on.
    hood = Flat(lambda x, y: Body.crest(x + 0.1 * np.clip((x - 1.5) / 0.4, 0, 1)) + 0.0095 + (0.026 * (1 - (np.abs(y) / 0.75) ** 2) + dome(x, y)) * np.clip((1.96 - x) / 0.35, 0, 1) ** 0.6)
    s = np.r_[np.linspace(0, 0.68, 8), np.linspace(0.72, 1.0, 12), np.linspace(1.08, Body.place(0.90, 1)[0], 12)]
    rim, out = (Body.at(np.stack([s, np.full(len(s), t)], 1))[:, :2] for t in (OVER, OVER - 0.02))
    rim -= 0.005 * (out - rim) / np.linalg.norm(out - rim, axis=1, keepdims=True)
    rim[0, 1] = 0
    panel(half, hood, flat(rim) + [(0.96, 0)], PAINT, grid=0.075, middle=((1, 0.0),))
    # What's under it, and where the wipers live.
    panel(half, Flat(lambda x, y: Body.crest(x) - 0.035), [(2.0, 0), (1.95, 0.74), (0.93, 0.83), (0.70, 0.86), (0.70, 0)], TRIM, roll=0, grid=0.3)
    tube(half, Cabin.at([(u, 0.05) for u in np.linspace(0.10, 0.62, 5)]) + [0.02, 0, 0.012], 0.007, TRIM, 5)
    # Bumper: one thick piece, a lamp in it, a plate below, and an eye to tow by.
    line = [(u, F(0, 0.60)[1]) for u in np.linspace(0, 1.12, 13)]
    swept(half, Body, line, [(0.105, -0.03), (0.10, 0.055), (0.075, 0.095), (-0.085, 0.100), (-0.125, 0.070), (-0.14, -0.03)], TRIM)
    panel(half, Body, box(0.55, 0.74, 0.555, 0.625, 0.02), CHROME, lift=0.102, roll=0.004, deep=0.02)
    panel(half, Body, box(0.565, 0.725, 0.567, 0.613, 0.014), LAMP, lift=0.106, roll=0.003, deep=0.008)
    brick(half, (2.02, 2.125), (-0.46, 0.46), (0.30, 0.50), METAL, 0.02, lambda p: p - np.outer(np.clip(0.50 - p[:, 2], 0, 1), [0.9, 0, 0]))
    tube(half, [(2.10, 0.36, 0.52), (2.20, 0.36, 0.515), (2.235, 0.36, 0.545), (2.235, 0.36, 0.585), (2.20, 0.36, 0.615), (2.10, 0.36, 0.61)], 0.014, ACCENT, 7)
    brick(half, (2.150, 2.182), (-0.17, 0.17), (0.555, 0.645), PLATE, 0.006)


def tail():
    up = lambda z: float(Body.tail(0, z)[1])
    mid, c = ((0, END),), float(Body.tail(0.66, 0.8)[0])
    box = lambda s0, s1, z0, z1, r=0.0, n=3: rounded([(s0, up(z0)), (s1, up(z0)), (s1, up(z1)), (s0, up(z1))], r, n)
    # Lamps stand up at the corners.
    panel(half, Body, [(CORNER + GAP, LOW), (c - GAP, LOW), (c - GAP, up(0.69)), (CORNER + GAP, up(0.69))], PAINT)
    panel(half, Body, [(CORNER + GAP, up(1.01)), (c - GAP, up(1.01)), (c - GAP, OVER - 0.002), (CORNER + GAP, OVER - 0.002)], PAINT)
    panel(half, Body, box(CORNER + GAP, c - GAP, 0.70, 1.0, 0.02), TRIM, lift=0.004)
    for z0, z1, k in ((0.725, 0.795, TAIL), (0.810, 0.845, CHROME), (0.860, 0.975, TAIL)):
        panel(half, Body, box(CORNER + 0.030, c - 0.026, z0, z1, 0.012), k, lift=0.014, roll=0.005, grid=0.05)
    # The door at the back.
    panel(half, Body, rounded([(c + GAP, LOW + 0.02), (END, LOW + 0.02), (END, OVER - 0.002), (c + GAP, OVER - 0.002)], [0.03, 0, 0, 0.02], 3), PAINT, grid=0.10, middle=mid)
    panel(half, Body, [(CORNER - 0.05, LOW - 0.01), (END, LOW - 0.01), (END, OVER), (CORNER - 0.05, OVER)], TRIM, lift=-0.013, roll=0, grid=0.2)
    # Bumper, reflectors, and somewhere to tow from.
    line = [(s, up(0.575)) for s in np.linspace(END - 1.10, END, 13)]
    swept(half, Body, line, [(-0.085, -0.03), (-0.085, 0.085), (-0.065, 0.105), (0.075, 0.100), (0.125, 0.060), (0.14, -0.03)], TRIM)
    panel(half, Body, box(float(Body.tail(0.80, 0.6)[0]), float(Body.tail(0.66, 0.6)[0]), 0.545, 0.585, 0.008, 2), TAIL, lift=0.106, roll=0.002, deep=0.006)
    brick(half, (-2.24, -2.10), (-0.05, 0.05), (0.40, 0.48), METAL, 0.01)
    brick(odd, (-2.225, -2.18), (0.31, 0.62), (0.515, 0.625), PLATE, 0.006)
    brick(half, (-2.13, -2.05), (-0.42, 0.42), (0.36, 0.48), METAL, 0.015, lambda p: p + np.outer(np.clip(0.50 - p[:, 2], 0, 1), [0.9, 0, 0]))
    brick(half, (WHEELS[1] - 0.655, WHEELS[1] - 0.64), (0.70, 0.90), (0.30, 0.50), RUBBER)  # flaps
    brick(half, (-2.24, -2.08), (-0.10, 0.10), (0.83, 1.03), TRIM, 0.02)  # what holds the spare
    brick(half, (-1.93, -1.85), (-0.17, 0.17), (1.712, 1.735), TAIL, 0.006)  # a third lamp, over the glass


def cabin():
    E, up, C = Cabin.s[-1], Cabin.up, Cabin.place
    front, back = ((0, 0.0),), ((0, E),)
    a0, a1, b0, b1 = (Cabin.s[k] for k in (8, 20, -21, -9))  # the corners beside the windscreen and at the back
    bends = [*np.linspace(a0, a1, 6), *np.linspace(b0, b1, 6)]
    screen = rounded([(0, up(1.105)), (a0 - 0.035, up(1.105)), (a0 - 0.030, up(1.68)), (0, up(1.68))], [0, 0.05, 0.06, 0], 4)
    rear = rounded([(E, up(1.155)), (b1 + 0.055, up(1.155)), (b1 + 0.045, up(1.665)), (E, up(1.665))], [0, 0.05, 0.05, 0], 4)
    # One dark line of windows along the side, from the pillar in front to a leaning one at the back.
    band = [C(0.76, 1.108), C(0.33, 1.665), C(-1.63, 1.665), C(-1.78, 1.30), C(-1.78, 1.108)]
    band = rounded([(max(p[0], a1 + 0.006), p[1]) for p in band], [0.03, 0.05, 0.06, 0.12, 0.05], 5)
    # The windscreen and the back window reach the car's middle, so the paint goes round them instead of having holes there.
    edge, head = up(1.735), len(screen)
    panel(half, Cabin, [(0, 0.004), (E, 0.004)] + flat(rear) + [(E, edge), (0, edge)] + flat(screen[::-1]), PAINT, [band], deep=0.02, grid=0.12, middle=front + back, columns=bends)
    panes = [rounded(p, r, 4) for p, r in (
        ([C(0.72, 1.125), C(0.31, 1.645), C(-0.045, 1.645), C(-0.045, 1.125)], [0.02, 0.03, 0.03, 0.03]),
        ([C(-0.135, 1.125), C(-0.135, 1.645), C(-0.865, 1.645), C(-0.865, 1.125)], 0.03),
        ([C(-0.965, 1.125), C(-0.965, 1.645), C(-1.60, 1.645), C(-1.755, 1.29), C(-1.755, 1.125)], [0.03, 0.03, 0.05, 0.10, 0.04]))]
    panes[0][:, 0] = np.maximum(panes[0][:, 0], a1 + 0.035)
    panel(half, Cabin, band, TRIM, panes, lift=-0.006, roll=0.002, deep=0.02, grid=0.12)
    for g in panes:
        panel(glass, Cabin, g, GLASS, lift=-0.012, roll=0)
    # Behind the glass in front and at the back there's a dark rim too.
    for loop, m, k in ((screen, front, 0.0), (rear, back, E)):
        inner, mid = loop.copy(), loop[:, 1].mean()
        inner[:, 0] += np.sign(k - loop[:, 0]) * 0.035 * (np.abs(loop[:, 0] - k) > 1e-6)
        inner[:, 1] += np.sign(mid - loop[:, 1]) * 0.032
        panel(half, Cabin, np.concatenate([loop, inner[::-1]]), TRIM, lift=-0.010, roll=0, grid=0.15, middle=m)
        panel(glass, Cabin, loop, GLASS, lift=-0.008, roll=0, middle=m)
    # The roof, in its own colour, down over the edge.
    end = Cabin.t[-1] - 0.008
    panel(half, Cabin, [(0, edge + 0.006), (E, edge + 0.006), (E, end), (0, end)], ROOF, roll=0.003, deep=0.01, grid=0.12, middle=front + back, columns=bends)
    s = np.unique(np.r_[np.linspace(0, a0, 6), *bends, np.linspace(a1, b0, 12), np.linspace(b1, E, 6)])
    rim = Cabin.at(np.stack([s, np.full(len(s), end)], 1))
    rim[[0, -1], 1] = 0
    z = rim[:, 2].mean()
    roof = Flat(lambda x, y: z + 0.022 * (1 - np.clip(np.abs(y) / 0.60, 0, 1) ** 2.4) * np.clip(1 - np.abs((x + 0.71) / 1.0) ** 6, 0, 1))
    panel(half, roof, rim[:, :2], ROOF, roll=0, grid=0.14, middle=((1, 0.0),))
    # Mirrors.
    lean = lambda p: p - np.outer(p[:, 1] - 0.9, [0.18, 0, 0])
    brick(half, (0.555, 0.70), (0.925, 1.115), (1.105, 1.265), TRIM, 0.035, lean)
    brick(half, (0.548, 0.560), (0.945, 1.100), (1.125, 1.245), CHROME, 0.004, lean)
    brick(half, (0.60, 0.665), (0.80, 0.95), (1.095, 1.125), TRIM, 0.01)


def rack():
    """A flat rack on the roof, with a case on it and boards for digging out."""
    x0, x1, y, z = 0.16, -1.72, 0.615, 1.875
    tube(half, rounded([(x0, -0.001, z), (x0, y, z), (x1, y, z), (x1, -0.001, z)], [0, 0.10, 0.10, 0], 4, False), 0.021, TRIM, 8, False)
    for x in np.linspace(x0 - 0.10, x1 + 0.10, 9):
        brick(half, (x - 0.026, x + 0.026), (-y, y), (z - 0.012, z + 0.006), TRIM)
    for x in (0.0, -0.75, -1.50):
        brick(half, (x - 0.05, x + 0.05), (y - 0.035, y - 0.005), (1.745, z), TRIM)
    # A row of lamps in front.
    brick(half, (x0 + 0.02, x0 + 0.075), (-0.43, 0.43), (z - 0.045, z + 0.015), TRIM, 0.010)
    for a in (0.012, 0.115, 0.218, 0.321):
        brick(half, (x0 + 0.072, x0 + 0.080), (a, a + 0.086), (z - 0.036, z + 0.006), CHROME)
    top = z + 0.006
    brick(odd, (-1.52, -0.72), (-0.52, -0.02), (top, top + 0.175), CASE, 0.03)
    brick(odd, (-1.535, -0.705), (-0.535, -0.005), (top + 0.095, top + 0.115), CASE, 0.006)
    for x in (-1.36, -0.88):
        brick(odd, (x - 0.02, x + 0.02), (-0.53, -0.01), (top, top + 0.182), TRIM, 0.006)
    for q in (top + 0.002, top + 0.036):
        brick(odd, (-1.56, -0.40), (0.13, 0.46), (q, q + 0.020), ACCENT, 0.008)
    for x in np.linspace(-1.48, -0.52, 12):
        for a in (0.18, 0.265, 0.35):
            brick(odd, (x, x + 0.045), (a, a + 0.055), (top + 0.054, top + 0.068), ACCENT)
    for x in (-1.30, -0.66):
        brick(odd, (x - 0.018, x + 0.018), (0.115, 0.475), (top, top + 0.075), TRIM, 0.006)


def within():
    """What's to be seen through the glass, and below."""
    brick(half, (-1.95, 0.85), (-0.80, 0.80), (0.50, 0.56), TRIM)
    brick(half, (-1.98, 0.90), (0.76, 0.80), (0.55, 1.08), SEAT)
    brick(half, (0.52, 0.92), (-0.78, 0.78), (0.86, 1.075), TRIM, 0.05)
    brick(half, (-1.98, -1.94), (-0.78, 0.78), (0.55, 1.10), SEAT)
    for x, y0, y1 in ((0.0, 0.14, 0.64), (-0.92, 0.02, 0.66)):
        lean, mid = (lambda p: p - np.outer(0.18 * (p[:, 2] - 0.80) - x, [1, 0, 0])), (y0 + y1) / 2
        brick(half, (x - 0.24, x + 0.28), (y0, y1), (0.66, 0.84), SEAT, 0.05)
        brick(half, (-0.32, -0.18), (y0 + 0.01, y1 - 0.01), (0.78, 1.33), SEAT, 0.05, lean)
        brick(half, (-0.29, -0.19), (mid - 0.13, mid + 0.13), (1.375, 1.535), SEAT, 0.04, lean)
        for a in (mid - 0.07, mid + 0.055):
            brick(half, (-0.25, -0.235), (a, a + 0.015), (1.30, 1.40), METAL, 0, lean)
    a = np.linspace(0, 2 * math.pi, 19)
    tube(odd, np.stack([0.40 - 0.065 * np.sin(a), 0.39 + 0.185 * np.cos(a), 1.06 + 0.174 * np.sin(a)], 1), 0.014, TRIM, 6, False)
    brick(odd, (0.385, 0.42), (0.22, 0.56), (1.035, 1.075), TRIM, 0.01)
    # Underneath: two rails, axles with a round housing, dampers, and a pipe.
    brick(half, (-2.0, 1.95), (0.36, 0.46), (0.40, 0.50), TRIM)
    for x in WHEELS:
        tube(half, [(x, -0.001, 0.42), (x, 0.66, 0.42)], 0.045, TRIM, 7, False)
        lathe(half, [(0.0, 0.16), (0.10, 0.12), (0.145, 0.0)], TRIM, 12, (x, 0, 0.42), 60)
        tube(half, [(x - 0.12, 0.56, 0.40), (x - 0.16, 0.54, 0.80)], 0.035, METAL, 7)
    tube(odd, [(-1.4, -0.58, 0.36), (-1.9, -0.60, 0.36), (-2.13, -0.62, 0.345)], 0.032, METAL, 9)


def rolling():
    """The wheel, around its middle; the side that shows faces +y."""
    w, r, ring = WIDE, TYRE, lambda q, m: [(q * math.cos(a), q * math.sin(a)) for a in np.linspace(0, 2 * math.pi, m, endpoint=False)]
    on = lambda a, u, q, y: (q * math.cos(a + u / r), y, q * math.sin(a + u / r))
    lathe(wheel, [(0.262, w - 0.012), (0.272, w + 0.004), (0.300, w + 0.010), (0.335, w + 0.012), (0.372, w + 0.004), (r - 0.020, w - 0.014), (r - 0.009, w - 0.035),
                  (r - 0.009, -w + 0.035), (r - 0.020, -w + 0.014), (0.372, -w - 0.004), (0.30, -w - 0.008), (0.25, -w + 0.01)], RUBBER, 36, sharp=60)

    def block(p):
        """Four corners below and the same four on top."""
        q = [(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i) for i in range(4)] + [(7, 6, 5, 4)]
        mid = np.mean(p, 0)
        soft(wheel, p, outward(p, q, lambda m: mid), RUBBER, 95)

    n = 22
    for i in range(n):
        for s in (1, -1):
            a = 2 * math.pi * (i + (s < 0) / 2) / n
            for c, turn in (([(-0.036, 0.082), (0.028, 0.076), (0.036, w - 0.004), (-0.030, w - 0.002)], 0), ([(-0.028, 0.012), (0.036, 0.006), (0.028, 0.062), (-0.036, 0.068)], 0.06)):
                m = np.mean(c, 0)
                block([on(a + turn, *(m + (np.array(u) - m) * k)[:1], q, s * (m + (np.array(u) - m) * k)[1]) for q, k in ((r - 0.016, 1), (r + 0.004, 0.86)) for u in c])
        a = 2 * math.pi * i / n  # a lug that comes round onto the side
        block([on(a, u, q, y) for by in (-0.014, 0) for u, q, y in ((-0.022, r - 0.012, w - 0.012 + by), (0.022, r - 0.012, w - 0.012 + by), (0.018, r - 0.056, w + 0.013 + by), (-0.018, r - 0.056, w + 0.013 + by))])
    # Rim: a lip, a barrel, and a face with eight windows.
    lathe(wheel, [(0.240, w - 0.050), (0.246, w - 0.012), (0.254, w + 0.002), (0.264, w + 0.004), (0.272, w - 0.004)], RIM, 40, sharp=50)
    lathe(wheel, [(0.232, -0.06), (0.240, w - 0.05)], TRIM, 24)
    dish = lambda q: w - 0.052 + 0.030 * np.clip((0.235 - q) / 0.08, 0, 1) - 0.034 * np.clip((0.125 - q) / 0.03, 0, 1)
    face = Flat(None)
    face.at = lambda q: np.stack([np.asarray(q)[..., 0], dish(np.hypot(np.asarray(q)[..., 0], np.asarray(q)[..., 1])), -np.asarray(q)[..., 1]], -1)
    hole = rounded([(0.148, -0.030), (0.212, -0.050), (0.212, 0.050), (0.148, 0.030)], [0.014, 0.016, 0.016, 0.014], 2)
    holes = [hole @ np.array([(math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))]) for a in np.arange(8) * math.pi / 4]
    panel(wheel, face, ring(0.242, 40), RIM, holes, deep=0.022, grid=0.06)
    # Hub and nuts, a disc behind.
    lathe(wheel, [(0.0, w - 0.020), (0.040, w - 0.022), (0.052, w - 0.032), (0.054, w - 0.060)], TRIM, 16, sharp=40)
    for x, z in ring(0.080, 6):
        lathe(wheel, [(0.0, w - 0.038), (0.012, w - 0.040), (0.013, w - 0.06)], CHROME, 6, (x, 0, z))
    lathe(wheel, [(0.07, 0.005), (0.185, 0.005), (0.185, -0.02)], METAL, 24)
    lathe(wheel, [(0.05, -0.065), (0.232, -0.06)], TRIM, 16)


if __name__ == "__main__":
    for part in (sides, nose, tail, cabin, rack, within, rolling):
        part()
    got = {"car": clipped(*half.arrays()), "glass": clipped(*glass.arrays()), "odd": odd.arrays(), "wheel": wheel.arrays()}
    # The whole car on its wheels and on the ground, for what hides what. Glass hides nothing.
    flip, n, points, faces = np.array([1, -1, 1]), 0, [], []
    (p, _, _, f), (q, _, _, g) = got["car"], got["wheel"]
    stand = [(p, f), (p * flip, f), (got["odd"][0], got["odd"][3]), (np.array([(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)]), np.array([(0, 1, 2), (0, 2, 3)])), (np.stack([-q[:, 1], q[:, 0], q[:, 2]], 1) + SPARE, g)]
    for a, b in stand + [(q * [1, s, 1] + [x, 0.8 * s, TYRE], g) for x in WHEELS for s in (1, -1)]:
        points.append(a)
        faces.append(b + n)
        n += len(a)
    scene, alone = solid(np.concatenate(points), np.concatenate(faces)), solid(q, g)
    write("car.glb", {name: (p, n, k, np.ones(len(p)) if name == "glass" else open_air(p, n, alone if name == "wheel" else scene), f) for name, (p, n, k, f) in got.items()})
