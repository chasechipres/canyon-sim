"""Real roofs from the 0.5 m lidar (used by prep_data.py).

For each building:
  1. slide its mapped outline up to 6.5 m to where the lidar sees a roof (map outlines are often traced off-centre);
  2. turn the heights to face along the walls, and split them into flat faces by growing planes;
  3. redraw the faces as polygons with straight edges, and move ridges, hips and valleys to where their planes meet;
  4. measure how far the lidar's own points are from the result.
Where that fails (trees over the roof, too many small parts), `simple` fits the best of a few plain shapes to the points
that look like roof: flat, one slope, gable or hip. A building with nothing standing there in the lidar (built after 2020)
keeps its mapped outline, and the app says its roof is a guess.
"""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

from surface import MARGIN, PX

CELL = 0.4  # cells of the turned grid, m
TALL = 1.9  # lower than this isn't a roof
FLAT = 0.16  # how far a point may be from its roof plane, m
SMALLEST = 5.0  # smallest roof face, m2
STEEPEST = 1.5  # rise over run: steeper planes are walls, dormer sides or trees, not roof


def _mask(ring: np.ndarray, x0: float, y1: float, n_r: int, n_c: int, px: float) -> np.ndarray:
    m = Image.new("L", (n_c, n_r), 0)
    ImageDraw.Draw(m).polygon([((x - x0) / px - 0.5, (y1 - y) / px - 0.5) for x, y in ring], fill=1)
    return np.asarray(m, bool)


def slide(ring: np.ndarray, solid: np.ndarray, x0: float, y1: float, reach: int = 13) -> tuple[float, float, float]:
    """Best move for an outline over a map of roof-like cells: dx, dy in metres and how well it fits, -1 to 1."""
    m = _mask(ring, x0, y1, *solid.shape, PX)
    if m.sum() < 12:
        return 0.0, 0.0, 0.0
    rim = nd.binary_dilation(m, iterations=4) & ~nd.binary_dilation(m, iterations=1)
    s = solid.astype(np.float32)
    rows, cols = np.nonzero(m)
    rr, rc = np.nonzero(rim)
    best, at = -9.0, (0, 0)
    H, W = s.shape
    for dr in range(-reach, reach + 1):
        for dc in range(-reach, reach + 1):
            a = s[np.clip(rows + dr, 0, H - 1), np.clip(cols + dc, 0, W - 1)].mean()
            b = s[np.clip(rr + dr, 0, H - 1), np.clip(rc + dc, 0, W - 1)].mean()
            score = a - b - 0.004 * math.hypot(dr, dc)
            if score > best:
                best, at = score, (dr, dc)
    return at[1] * PX, -at[0] * PX, float(best)


def heading(ring: np.ndarray) -> float:
    """Direction of the walls, radians, 0 to 90 degrees: the one the outline's longer edges agree on."""
    d = np.roll(ring, -1, 0) - ring
    length, a = np.hypot(d[:, 0], d[:, 1]), np.arctan2(d[:, 1], d[:, 0])
    s, c = (length**2 * np.sin(4 * a)).sum(), (length**2 * np.cos(4 * a)).sum()
    return (math.atan2(s, c) / 4) % (math.pi / 2)


def _fit(x, y, z):
    A = np.column_stack([x, y, np.ones(len(x))])
    return np.linalg.lstsq(A, z, rcond=None)[0]


def faces(z: np.ndarray, ok: np.ndarray) -> tuple[np.ndarray, list[np.ndarray]]:
    """Split a height grid into planes. Returns a label per cell (0 = none) and plane k's a, b, c for label k + 1, where
    z = a * column + b * row + c, in metres."""
    H, W = z.shape
    yy, xx = np.mgrid[0:H, 0:W] * CELL
    # Slope and roughness around each cell, from the cells of the roof alone.
    w = ok.astype(np.float64)
    box = lambda v: nd.uniform_filter(v, 5, mode="constant") * 25
    n = np.maximum(box(w), 1e-9)
    mx, my, mz = box(w * xx) / n, box(w * yy) / n, box(w * z) / n
    sxx, syy, sxy = box(w * xx * xx) / n - mx * mx, box(w * yy * yy) / n - my * my, box(w * xx * yy) / n - mx * my
    sxz, syz, szz = box(w * xx * z) / n - mx * mz, box(w * yy * z) / n - my * mz, box(w * z * z) / n - mz * mz
    det = sxx * syy - sxy * sxy
    det = np.where(np.abs(det) < 1e-9, 1e-9, det)
    gx, gy = (sxz * syy - syz * sxy) / det, (syz * sxx - sxz * sxy) / det
    rough = np.sqrt(np.maximum(0, szz - gx * sxz - gy * syz))
    rough[~ok | (n < 12)] = 9
    label, planes = np.zeros((H, W), np.int32), []
    free = ok.copy()
    order = np.argsort(rough, axis=None)
    for q in order:
        r, c = divmod(int(q), W)
        if rough[r, c] > 0.12 or len(planes) >= 24:
            break
        if not free[r, c]:
            continue
        p = np.array([gx[r, c], gy[r, c], z[r, c] - gx[r, c] * xx[r, c] - gy[r, c] * yy[r, c]])
        got = None
        for limit in (0.12, FLAT, FLAT):
            near = free & (np.abs(z - (p[0] * xx + p[1] * yy + p[2])) < limit) & ((np.hypot(gx - p[0], gy - p[1]) < 0.22) | (rough > 0.12))
            parts, _ = nd.label(near)
            if not parts[r, c]:
                break
            got = parts == parts[r, c]
            if got.sum() < 10:
                got = None
                break
            p = _fit(xx[got], yy[got], z[got])
        if got is None or math.hypot(p[0], p[1]) > STEEPEST or nd.binary_erosion(got).sum() * CELL**2 < SMALLEST * 0.3 or got.sum() * CELL**2 < SMALLEST:
            continue
        planes.append(p)
        label[got] = len(planes)
        free &= ~got
    return label, planes


def merge(label: np.ndarray, planes: list, z: np.ndarray) -> tuple[np.ndarray, list]:
    """Join touching faces that are really one plane."""
    H, W = z.shape
    yy, xx = np.mgrid[0:H, 0:W] * CELL
    again = True
    while again:
        again = False
        for a in range(1, len(planes) + 1):
            A = label == a
            if not A.any():
                continue
            for b in np.unique(label[nd.binary_dilation(A, iterations=2)]):
                if b <= a or not (label == b).any():
                    continue
                both = A | (label == b)
                p = _fit(xx[both], yy[both], z[both])
                off = np.abs(z[both] - (p[0] * xx[both] + p[1] * yy[both] + p[2]))
                if np.percentile(off, 90) < FLAT and off.mean() < 0.09:
                    label[both] = a
                    planes[a - 1] = p
                    A, again = both, True
    keep = [k for k in range(1, len(planes) + 1) if (label == k).any()]
    out = np.zeros_like(label)
    for i, k in enumerate(keep):
        out[label == k] = i + 1
    return out, [planes[k - 1] for k in keep]


def settle(label: np.ndarray, planes: list, z: np.ndarray, ok: np.ndarray) -> np.ndarray:
    """Give the leftover roof cells (chimneys, edges, vents) to the touching face that suits them best, and tidy edges."""
    H, W = z.shape
    yy, xx = np.mgrid[0:H, 0:W] * CELL
    off = np.stack([np.abs(z - (p[0] * xx + p[1] * yy + p[2])) for p in planes])
    for _ in range(12):
        todo = ok & (label == 0)
        if not todo.any():
            break
        cost = np.full((len(planes), H, W), 99.0)
        for k in range(len(planes)):
            touch = nd.binary_dilation(label == k + 1) & todo
            cost[k][touch] = off[k][touch]
        best = cost.argmin(0)
        take = todo & (cost.min(0) < 1.2)
        if not take.any():
            break
        label = np.where(take, best + 1, label)
    # A majority vote among neighbours takes the fuzz off the edges, but only where the cell fits both faces.
    for _ in range(3):
        votes = np.stack([nd.uniform_filter((label == k + 1).astype(np.float32), 3, mode="constant") for k in range(len(planes))])
        win = votes.argmax(0)
        fits = np.take_along_axis(off, win[None], 0)[0] < 0.3
        label = np.where((label > 0) & fits, win + 1, label)
    return label


def square_off(v: np.ndarray, outer: list, owns: list) -> None:
    """Put back wall corners the grid clipped: a short slanted edge between two walls at right angles becomes a corner."""
    nb: dict[int, list] = {}
    for a, b in outer:
        nb.setdefault(a, []).append(b)
        nb.setdefault(b, []).append(a)
    axis_of = lambda p, q: 0 if abs(v[p][0] - v[q][0]) < 0.02 else 1 if abs(v[p][1] - v[q][1]) < 0.02 else -1
    for a, b in outer:
        if len(nb[a]) != 2 or len(nb[b]) != 2 or axis_of(a, b) >= 0 or math.hypot(*(v[a] - v[b])) > 3.2:
            continue
        p, q = next((x for x in nb[a] if x != b), a), next((x for x in nb[b] if x != a), b)
        ia, ib = axis_of(p, a), axis_of(q, b)
        if ia < 0 or ib < 0 or ia == ib:
            continue
        corner = np.empty(2)
        corner[ia], corner[ib] = v[a][ia], v[b][ib]
        # Whichever end belongs to one face moves; the other then lies along its own wall.
        one = a if len(owns[a]) == 1 else b if len(owns[b]) == 1 else -1
        if one >= 0:
            v[one] = corner


def absorb(label: np.ndarray, count: int) -> np.ndarray:
    """Slivers and specks turn into needles once their edges are straightened, so they join the face they touch most."""
    for _ in range(3):
        changed = False
        for k in range(1, count + 1):
            one, m = nd.label(label == k)
            for j in range(1, m + 1):
                cells = one == j
                core = nd.binary_erosion(cells, iterations=1).sum() * CELL**2
                if cells.sum() * CELL**2 >= 3 and core >= 0.6:
                    continue
                touch = label[nd.binary_dilation(cells) & ~cells]
                touch = touch[touch > 0]
                label = label.copy()
                label[cells] = np.bincount(touch).argmax() if len(touch) else 0
                changed = True
        if not changed:
            break
    return label


def polygons(label: np.ndarray, planes: list) -> dict | None:
    """Faces as straight-edged polygons sharing their corners. Corners in metres on the turned grid."""
    import shapely
    from shapely.geometry import MultiPolygon, Polygon, box

    # Keep the main roof and anything of size beside it, without pinholes.
    solid = nd.binary_closing(np.pad(label > 0, 2), iterations=1)[2:-2, 2:-2] | (label > 0)
    solid = nd.binary_opening(nd.binary_fill_holes(solid), iterations=1)
    parts, k = nd.label(solid)
    if not k:
        return None
    area = nd.sum(solid, parts, range(1, k + 1)) * CELL**2
    solid = np.isin(parts, [i + 1 for i in range(k) if area[i] >= max(8, 0.12 * area.max())])
    idx = nd.distance_transform_edt(label == 0, return_distances=False, return_indices=True)
    label = np.where(solid, label[tuple(idx)], 0)
    label = absorb(label, len(planes))
    shapes, owner = [], []
    for k in range(1, len(planes) + 1):
        one, m = nd.label(label == k)
        for j in range(1, m + 1):
            cells = one == j
            boxes = []
            for r in np.nonzero(cells.any(1))[0]:
                run = np.flatnonzero(np.diff(np.concatenate([[0], cells[r].view(np.int8), [0]])))
                boxes += [box(a * CELL, r * CELL, b * CELL, (r + 1) * CELL) for a, b in zip(run[::2], run[1::2])]
            g = shapely.union_all(boxes)
            for piece in g.geoms if isinstance(g, MultiPolygon) else [g]:
                shapes.append(piece)
                owner.append(k - 1)
    if not shapes:
        return None
    simple = shapely.coverage_simplify(shapes, 1.15, simplify_boundary=True)
    rings = []
    for g, k in zip(simple, owner):
        if isinstance(g, Polygon) and len(g.exterior.coords) >= 4:
            rings.append(([tuple(np.round(p, 4)) for p in g.exterior.coords[:-1]], k))
    if not rings:
        return None
    corners: dict[tuple, int] = {}
    polys = [([corners.setdefault(p, len(corners)) for p in ring], k) for ring, k in rings]
    v = np.array(list(corners))
    count: dict[frozenset, int] = {}
    for ring, _ in polys:
        for a, b in zip(ring, ring[1:] + ring[:1]):
            count[frozenset((a, b))] = count.get(frozenset((a, b)), 0) + 1
    outer = [tuple(e) for e, c in count.items() if c == 1 and len(e) == 2]
    owns: list[set] = [set() for _ in v]
    for ring, k in polys:
        for a in ring:
            owns[a].add(k)
    was = v.copy()

    # Walls that nearly follow the building's axes follow them exactly.
    rim = {a for e in outer for a in e}
    for axis in (0, 1):
        group = {a: a for a in rim}

        def root(a):
            while group[a] != a:
                a = group[a]
            return a

        for a, b in outer:
            d = np.abs(v[a] - v[b])
            if d[axis] < 0.27 * d[1 - axis]:
                group[root(a)] = root(b)
        sets: dict[int, list] = {}
        for a in rim:
            sets.setdefault(root(a), []).append(a)
        for g in sets.values():
            if len(g) > 1 and np.ptp(v[g, axis]) < 1.3:
                v[g, axis] = (v[g, axis].min() + v[g, axis].max()) / 2
    square_off(v, outer, owns)
    # Ridges, hips and valleys go where the planes meet.
    high = lambda k, p: planes[k][0] * p[0] + planes[k][1] * p[1] + planes[k][2]
    walls: dict[int, list] = {}
    for a, b in outer:
        walls.setdefault(a, []).append(b)
        walls.setdefault(b, []).append(a)
    for a in range(len(v)):
        ks = list(owns[a])
        if len(ks) < 2:
            continue
        A = np.array([[planes[ks[0]][0] - planes[k][0], planes[ks[0]][1] - planes[k][1]] for k in ks[1:]])
        gap = np.array([high(ks[0], v[a]) - high(k, v[a]) for k in ks[1:]])
        if np.abs(gap).max() > 0.7 or np.hypot(*A.T).min() < 0.08:
            continue
        if a in rim:
            along = v[walls[a][0]] - v[walls[a][-1]]
            if np.hypot(*along) < 0.3:
                continue
            along = along / np.hypot(*along)
            slope = A @ along
            if np.abs(slope).max() < 0.08:
                continue
            move = -along * (slope @ gap) / (slope @ slope)
        else:
            move = -np.linalg.pinv(A, rcond=0.15) @ gap
        if np.hypot(*move) < 1.5:
            v[a] = v[a] + move

    def good(pts) -> bool:
        gs = [Polygon(pts[ring]) for ring, _ in polys]
        if not all(g.is_valid and g.area > 0.3 for g in gs):
            return False
        total = shapely.union_all(gs)
        return abs(total.area - sum(g.area for g in gs)) < 0.02 * total.area and abs(total.area - before) < 0.12 * before

    before = sum(Polygon(was[ring]).area for ring, _ in polys)
    if not good(v):
        # Undo the moves one corner at a time where they cross something.
        for a in np.argsort(-np.hypot(*(v - was).T)):
            if good(v):
                break
            v[a] = was[a]
    if not good(v):
        v = was
    return {"corners": v, "faces": polys, "outer": outer, "label": label}


def measure(S, b: dict) -> dict | None:
    """The roof of one building in the map's metres, or None. Heights are metres above sea level."""
    ring = np.array(b["ring"], float)
    pad = 8.0
    x0, y0 = np.floor(ring.min(0) - pad)
    x1, y1 = np.ceil(ring.max(0) + pad)
    r0, r1, c0, c1 = S.row(y1), S.row(y0), S.col(x0), S.col(x1)
    lim = S.n + MARGIN
    if r0 < -MARGIN or c0 < -MARGIN or r1 > lim or c1 > lim or (x1 - x0) > 250 or (y1 - y0) > 250:
        return None
    up, ground = S.above(r0, r1, c0, c1), S.ground(r0, r1, c0, c1)
    top = up + ground
    # Roof-like: high enough, and smooth compared with a tree.
    mean = nd.uniform_filter(top, 3)
    bend = np.abs(top - mean)
    solid = (up > TALL) & (nd.median_filter(bend, 3) < 0.22)
    solid = nd.binary_opening(solid, iterations=1)
    dx, dy, fit = slide(ring, solid, x0, y1)
    moved = ring + (dx, dy)
    inside = _mask(moved, x0, y1, *up.shape, PX)
    if inside.sum() < 24 or solid[inside].mean() < 0.45 or fit < 0.25:
        return None
    # A grid turned to face along the walls.
    turn = heading(ring)
    ca, sa = math.cos(turn), math.sin(turn)
    mid = moved.mean(0)
    u = (moved - mid) @ np.array([[ca, -sa], [sa, ca]])
    lo, hi = u.min(0) - 3.2, u.max(0) + 3.2
    W, H = int((hi[0] - lo[0]) / CELL), int((hi[1] - lo[1]) / CELL)
    uu, vv = np.meshgrid(lo[0] + (np.arange(W) + 0.5) * CELL, lo[1] + (np.arange(H) + 0.5) * CELL)
    px, py = mid[0] + uu * ca - vv * sa, mid[1] + uu * sa + vv * ca
    at = [(y1 - py) / PX - 0.5, (px - x0) / PX - 0.5]
    z = nd.map_coordinates(top, at, order=1, mode="nearest").astype(np.float64)
    tall = nd.map_coordinates(up, at, order=1, mode="nearest") > TALL
    own = nd.map_coordinates(inside.astype(np.float32), at, order=1, mode="constant") > 0.5
    base = z[own].min()
    z -= base
    ok = tall & nd.binary_dilation(own, iterations=int(2.0 / CELL))
    label, planes = faces(z, ok)
    if not planes:
        return None
    label, planes = merge(label, planes, z)
    # Beyond the mapped outline only count what continues a roof face that starts inside it.
    for k in range(1, len(planes) + 1):
        if ((label == k) & own).sum() < 0.35 * (label == k).sum():
            label[label == k] = 0
    if (label > 0)[own].mean() < 0.55:
        return None
    flat = label > 0
    label = settle(label, planes, z, ok & (own | nd.binary_dilation(flat, iterations=1)))
    poly = polygons(label, planes)
    if poly is None:
        return None
    # How far the lidar's own heights are from the finished roof, over all of it.
    seen = np.zeros_like(label)
    for ring_i, k in poly["faces"]:
        m = Image.new("L", (W, H), 0)
        ImageDraw.Draw(m).polygon([(p[0] / CELL - 0.5, p[1] / CELL - 0.5) for p in poly["corners"][ring_i]], fill=1)
        seen[np.asarray(m, bool)] = k + 1
    yy, xx = np.mgrid[0:H, 0:W] * CELL + CELL / 2
    yy, xx = yy - CELL / 2, xx - CELL / 2
    model = np.zeros_like(z)
    for k, p in enumerate(planes):
        model = np.where(seen == k + 1, p[0] * xx + p[1] * yy + p[2], model)
    inner = nd.binary_erosion(seen > 0, iterations=1) & tall
    if inner.sum() < 20:
        return None
    off = np.abs(z - model)[inner]
    corners = poly["corners"] - CELL / 2 + CELL / 2
    g = corners + lo
    out = np.column_stack([mid[0] + g[:, 0] * ca - g[:, 1] * sa, mid[1] + g[:, 0] * sa + g[:, 1] * ca])
    # Grid heights are at cell middles; corners are measured from cell edges.
    # A face carried past its own points can shoot up or down at a corner, so none goes beyond the heights it was seen at.
    beside = nd.maximum_filter(np.where(tall, z, -9), 5)
    cap = [float(beside[min(H - 1, max(0, int(p[1] / CELL))), min(W - 1, max(0, int(p[0] / CELL)))]) for p in corners]
    fs = []
    for ring_i, k in poly["faces"]:
        own_z = z[(seen == k + 1) & (np.abs(z - model) < 0.4)]
        low, high = (own_z.min() - 0.25, own_z.max() + 0.25) if len(own_z) else (-9, 99)
        h = [planes[k][0] * (corners[i][0] - CELL / 2) + planes[k][1] * (corners[i][1] - CELL / 2) + planes[k][2] for i in ring_i]
        fs.append((ring_i, [float(base + min(high, max(low, v), cap[i] + 0.25 if cap[i] > -9 else 99)) for i, v in zip(ring_i, h)]))
    steep = [math.degrees(math.atan(math.hypot(planes[k][0], planes[k][1]))) for _, k in poly["faces"]]
    return {
        "corners": out, "faces": fs, "outer": poly["outer"], "move": (dx, dy), "pitch": steep,
        "off_mean": float(off.mean()), "off_90": float(np.percentile(off, 90)), "floor": float(ground[inside].min()),
        "area": float(sum((seen == k + 1).sum() for k in range(len(planes))) * CELL**2),
    }


def plain_shapes(half: float, wide: float) -> dict[str, tuple]:
    """Plain roofs over a box, `half` along (u) and `wide` across (v): the height from 0 at the eaves to 1 at the top, and
    the outlines of its faces."""
    from shapely.geometry import Polygon

    L, W, r = half + 9, wide + 9, max(0.0, half - wide)
    rect = lambda u0, v0, u1, v1: Polygon([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
    out = {
        "flat": (lambda u, v: np.ones_like(u), [rect(-L, -W, L, W)]),
        "gable": (lambda u, v: 1 - np.abs(v) / wide, [rect(-L, -W, L, 0), rect(-L, 0, L, W)]),
        "gable across": (lambda u, v: 1 - np.abs(u) / half, [rect(-L, -W, 0, W), rect(0, -W, L, W)]),
    }
    for name, a, b in (("slope east", 1, 0), ("slope west", -1, 0), ("slope north", 0, 1), ("slope south", 0, -1)):
        out[name] = (lambda u, v, a=a, b=b: 0.5 + 0.5 * (a * u / half + b * v / wide), [rect(-L, -W, L, W)])
    if r > 0.5:
        far = L - r
        out["hip"] = (
            lambda u, v: np.minimum(1 - np.abs(v) / wide, (half - np.abs(u)) / wide),
            [Polygon([(-r - far, -far), (r + far, -far), (r, 0), (-r, 0)]), Polygon([(-r - far, far), (-r, 0), (r, 0), (r + far, far)]),
             Polygon([(r, 0), (r + far, -far), (r + far, far)]), Polygon([(-r, 0), (-r - far, far), (-r - far, -far)])],
        )
    return out


def simple(S, b: dict) -> dict | None:
    """A plain roof fitted to what the lidar shows inside the outline, for buildings `measure` gives up on."""
    from shapely import get_parts, minimum_rotated_rectangle, set_precision
    from shapely.geometry import Polygon

    ring = np.array(b["ring"], float)
    x0, y0 = np.floor(ring.min(0) - 8)
    x1, y1 = np.ceil(ring.max(0) + 8)
    r0, r1, c0, c1 = S.row(y1), S.row(y0), S.col(x0), S.col(x1)
    if r0 < -MARGIN or c0 < -MARGIN or r1 > S.n + MARGIN or c1 > S.n + MARGIN or max(x1 - x0, y1 - y0) > 250:
        return None
    up, ground = S.above(r0, r1, c0, c1), S.ground(r0, r1, c0, c1)
    top = up + ground
    bend = nd.median_filter(np.abs(top - nd.uniform_filter(top, 3)), 3)
    roofish = (up > TALL) & (bend < 0.3)
    dx, dy, fit = slide(ring, roofish, x0, y1, 9)
    if fit < 0.15:
        dx = dy = 0.0
    moved = ring + (dx, dy)
    inside = _mask(moved, x0, y1, *up.shape, PX)
    use = inside & roofish
    if use.sum() < 30 or use.sum() < 0.3 * inside.sum():
        return None
    box = np.array(minimum_rotated_rectangle(Polygon(moved)).exterior.coords)[:4]
    e0, e1 = box[1] - box[0], box[2] - box[1]
    if math.hypot(*e1) > math.hypot(*e0):
        e0, e1 = e1, e0
    half, wide = math.hypot(*e0) / 2, math.hypot(*e1) / 2
    if wide < 1:
        return None
    mid, ux = box.mean(0), e0 / (2 * half)
    to = lambda x, y: ((x - mid[0]) * ux[0] + (y - mid[1]) * ux[1], -(x - mid[0]) * ux[1] + (y - mid[1]) * ux[0])
    rows, cols = np.nonzero(use)
    u, v = to(x0 + (cols + 0.5) * PX, y1 - (rows + 0.5) * PX)
    z = top[rows, cols]
    floor = float(ground[inside].min())
    best = None
    for name, (g, parts) in plain_shapes(half, wide).items():
        q = np.clip(g(u, v), 0, 1)
        keep = z <= np.percentile(z, 85)  # branches over the roof are above it, never below
        for _ in range(6):
            if name == "flat":
                low, rise = float(np.median(z[keep])), 0.0
            else:
                A = np.column_stack([np.ones(keep.sum()), q[keep]])
                low, rise = np.linalg.lstsq(A, z[keep], rcond=None)[0]
            off = np.abs(z - low - rise * q)
            keep = off <= max(0.12, np.percentile(off, 65))
        slope = rise / (half if name in ("gable across", "slope east", "slope west") else wide) / (2 if name.startswith("slope") else 1)
        if rise < 0 or slope > 1.3 or low - floor < 1.8:
            continue
        cost = off[keep].mean() * (1.0 if name == "flat" else 1.1)  # the plainer one, if it's as good
        if best is None or cost < best[0]:
            best = (cost, name, g, parts, low, rise, float(off[keep].mean()))
    if best is None or best[-1] > 0.3:
        return None
    _, name, g, parts, low, rise, off = best
    corners: list = []
    at: dict[tuple, int] = {}
    faces_ = []
    local = Polygon(np.column_stack(to(moved[:, 0], moved[:, 1])))
    if not local.is_valid:
        return None
    if local.area > 0.8 * 4 * half * wide:
        local = Polygon([(-half, -wide), (half, -wide), (half, wide), (-half, wide)])
    for p in parts:
        for piece in get_parts(set_precision(local.intersection(p), 0.01)):
            if piece.geom_type != "Polygon" or piece.area < 1:
                continue
            pts = np.array(piece.exterior.coords)[:-1]
            h = low + rise * np.clip(g(pts[:, 0], pts[:, 1]), 0, 1)
            ids = []
            for a, c in pts:
                key = (round(float(a), 2), round(float(c), 2))
                if key not in at:
                    at[key] = len(corners)
                    corners.append((mid[0] + a * ux[0] - c * ux[1], mid[1] + a * ux[1] + c * ux[0]))
                ids.append(at[key])
            faces_.append((ids, [float(q) for q in h]))
    if not faces_:
        return None
    return {"corners": np.array(corners), "faces": faces_, "move": (dx, dy), "floor": floor, "off_mean": off, "simple": name}
