"""Car bodies as smooth lofts through cross-sections, with true wheel arches."""
import bisect
import math

from mathutils import Vector

from mesh import Mesh


def pchip(keys, column, y):
    """Monotone cubic interpolation of keys[i][column] over keys[i][0]."""
    xs = [k[0] for k in keys]
    vs = [k[column] for k in keys]
    if y <= xs[0]:
        return vs[0]
    if y >= xs[-1]:
        return vs[-1]
    i = bisect.bisect_right(xs, y) - 1

    def slope(j):
        if j == 0 or j == len(xs) - 1:
            a, b = (0, 1) if j == 0 else (j - 1, j)
            return (vs[b] - vs[a]) / (xs[b] - xs[a])
        d0 = (vs[j] - vs[j - 1]) / (xs[j] - xs[j - 1])
        d1 = (vs[j + 1] - vs[j]) / (xs[j + 1] - xs[j])
        return 0.0 if d0 * d1 <= 0 else 2 * d0 * d1 / (d0 + d1)

    h = xs[i + 1] - xs[i]
    t = (y - xs[i]) / h
    t2, t3 = t * t, t * t * t
    return ((2 * t3 - 3 * t2 + 1) * vs[i] + (t3 - 2 * t2 + t) * h * slope(i)
            + (-2 * t3 + 3 * t2) * vs[i + 1] + (t3 - t2) * h * slope(i + 1))


def spline(points, steps, sharp):
    """Catmull-Rom through section points; returns (points, source segment per span)."""
    out, owner = [], []
    for i in range(len(points) - 1):
        p1, p2 = points[i], points[i + 1]
        p0 = points[i] * 2 - points[i + 1] if i == 0 or i in sharp else points[i - 1]
        p3 = points[i + 1] * 2 - points[i] if i + 2 >= len(points) or i + 1 in sharp else points[i + 2]
        n = steps[i]
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            q = (p1 * 2 + (p2 - p0) * t + (p0 * 2 - p1 * 5 + p2 * 4 - p3) * t2
                 + (p1 * 3 - p0 - p2 * 3 + p3) * t3) * 0.5
            out.append(q)
            owner.append(i)
    out.append(points[-1])
    return out, owner


def loft(stations, section, steps, sharp, part_of, cap_part=None):
    """
    `section(y)` gives the right half as 2D (x, z) Vectors from bottom centre to
    top centre. `part_of(segment, y)` names the part of each face.
    """
    m = Mesh()
    rings = []
    owner = []
    for y in stations:
        pts, owner = spline(section(y), steps, sharp)
        right = [m.vert((p.x, y, p.y)) for p in pts]
        left = [m.vert((-p.x, y, p.y)) for p in pts[-2:0:-1]]
        rings.append(right + left)
    size = len(rings[0])
    half = len(owner)
    for s in range(len(stations) - 1):
        middle = (stations[s] + stations[s + 1]) / 2
        for i in range(size):
            k = (i + 1) % size
            segment = owner[i] if i < half else owner[size - 1 - i]
            part = part_of(segment, middle)
            if part is None:
                continue
            m.face((rings[s][i], rings[s + 1][i], rings[s + 1][k], rings[s][k]), part)
    if cap_part:
        for ring, front in ((rings[0], False), (rings[-1], True)):
            centre = Vector((0, 0, 0))
            for i in ring:
                centre += m.verts[i]
            middle = centre / len(ring)
            c = m.vert(middle)
            inner = [m.vert(m.verts[i].lerp(middle, 0.14)) for i in ring]
            for i in range(len(ring)):
                k = (i + 1) % len(ring)
                for face in ((ring[i], ring[k], inner[k], inner[i]), (inner[i], inner[k], c)):
                    m.face(tuple(reversed(face)) if front else face, cap_part)
    # Make sure the surface faces outwards whichever way the stations ran.
    volume = 0.0
    for f, _, _ in m.faces:
        a = m.verts[f[0]]
        for j in range(1, len(f) - 1):
            volume += a.dot(m.verts[f[j]].cross(m.verts[f[j + 1]]))
    if volume < 0:
        m.faces = [(tuple(reversed(f)), p, uv) for f, p, uv in m.faces]
    return m


def stations(lo, hi, must, spacing):
    """Sorted sample positions that include every value in `must`."""
    values = sorted({lo, hi, *[v for v in must if lo < v < hi]})
    out = []
    for a, b in zip(values, values[1:]):
        n = max(1, math.ceil((b - a) / spacing))
        out.extend(a + (b - a) * k / n for k in range(n))
    out.append(values[-1])
    kept = [out[0]]
    for v in out[1:]:
        if v - kept[-1] > 0.004:
            kept.append(v)
    return kept
