"""Wings and tails, feather by feather. Each feather is drawn flat over the ones it lies on, with its shaft, its barbs and its own arch, into a
picture of colour and one of height; the shape is then cut round what was drawn."""
import numpy as np

from sculpt import Hair, smooth

HAIR = Hair(9)


class Sheet:
    """A flat picture `wide` by `high` metres, `lo` its near corner. Rows run along the second number."""

    def __init__(self, lo, wide, high, px):
        self.lo, self.k = np.array(lo, float), px / wide
        self.w, self.h = px, int(round(high * self.k))
        self.col = np.zeros((self.h, self.w, 3))
        self.up = np.zeros((self.h, self.w))
        self.on = np.zeros((self.h, self.w))
        self.who = np.full((self.h, self.w), -1)
        self.step = 0.0

    def feather(self, root, way, long, wide, colour, who=0, bend=0.0, tip=2.6, narrow=None, arch=0.09, seed=0, lift=0.0009, shaft=(0.10, 0.08, 0.06), base=0.55):
        """`way` is the angle it points, radians; `bend` curves it to the left, as a share of its length; `narrow` (where, how much) is where a
        flight feather's vane steps in. `colour(t, q, d)` gives its colour at a share `t` of its length and `q` across it, -1 to 1."""
        ends = np.array([root, np.array(root) + long * np.array([np.cos(way), np.sin(way)])])
        pad = wide + abs(bend) * long + 3 / self.k
        a = np.clip(((ends.min(0) - pad - self.lo) * self.k).astype(int), 0, (self.w, self.h))
        b = np.clip(((ends.max(0) + pad - self.lo) * self.k).astype(int) + 1, 0, (self.w, self.h))
        if (b <= a).any():
            return
        gx, gy = np.meshgrid(np.arange(a[0], b[0]), np.arange(a[1], b[1]))
        x, y = (gx + 0.5) / self.k + self.lo[0] - root[0], (gy + 0.5) / self.k + self.lo[1] - root[1]
        u, v = (x * np.cos(way) + y * np.sin(way)) / long, -x * np.sin(way) + y * np.cos(way)
        v = v - bend * long * u * u
        t = np.clip(u, 0, 1)
        shape = (base + (1 - base) * np.clip(t / 0.35, 0, 1) ** 0.7) * (1 - np.clip((t - 0.55) / 0.45, 0, 1) ** tip) ** 0.5
        if narrow:
            shape = shape * (1 - narrow[1] * smooth(narrow[0] - 0.05, narrow[0] + 0.07, t))
        w = np.maximum(shape * wide, 1e-5)
        q = v / w
        edge = np.minimum((1 - np.abs(q)) * w, np.minimum(1.0 - u, u + 0.02) * long) * self.k
        m = np.clip(edge + 0.5, 0, 1)
        s = (slice(a[1], b[1]), slice(a[0], b[0]))
        # It throws a little shade on what it lies on.
        near = np.exp(-np.maximum(-edge, 0) / (0.0035 * self.k)) * (u > 0.05)
        self.col[s] *= (1 - 0.42 * near * (1 - m))[..., None]
        barb = HAIR.noise(np.stack([(u * long - np.abs(v) * 1.3) / 0.0016, v / 0.03 + seed * 7.1, np.full_like(u, seed * 3.7)], -1)) - 0.5
        split = HAIR.noise(np.stack([(u * long - np.abs(v) * 1.3) / 0.011, np.sign(v) * 5.0 + seed, np.full_like(u, seed * 1.3)], -1))
        c = colour(t, q, split) * (1 + 0.32 * barb + 0.10 * (split - 0.5))[..., None] * (0.84 + 0.16 * np.sqrt(np.clip(1 - q * q, 0, 1)))[..., None]
        rib = np.exp(-(v / (0.0012 + 0.0010 * (1 - t))) ** 2) * (t < 0.96)
        c = c * (1 - 0.7 * rib[..., None]) + np.array(shaft) * 0.7 * rib[..., None]
        self.step += lift
        h = self.step + arch * wide * (1 - q * q) + 0.0011 * rib + 0.0005 * barb
        self.col[s] = self.col[s] * (1 - m[..., None]) + c * m[..., None]
        self.up[s] = self.up[s] * (1 - m) + h * m
        self.on[s] = np.maximum(self.on[s], m)
        self.who[s] = np.where(m > 0.5, who, self.who[s])

    def lean(self, most=0.75):
        """How far each spot leans, along both ways of the sheet."""
        gy, gx = np.gradient(self.up * self.k)
        k = np.maximum(1, np.hypot(gx, gy) / most)
        edge = (self.on > 0.9)
        return np.where(edge, -gx / k, 0), np.where(edge, -gy / k, 0)


def edges(sheet, xs, keep):
    """The far and near edge of what `keep` picks, at places along the sheet."""
    m = keep(sheet.who) & (sheet.on > 0.5)
    lo, hi = [], []
    for x in xs:
        c = np.clip(int((x - sheet.lo[0]) * sheet.k), 0, sheet.w - 1)
        i = np.flatnonzero(m[:, c])
        lo.append((i[0] if len(i) else 0) / sheet.k + sheet.lo[1])
        hi.append((i[-1] + 1 if len(i) else 1) / sheet.k + sheet.lo[1])
    return np.array(lo), np.array(hi)
