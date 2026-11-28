"""Polygon soup helpers for the traffic models. Axes: +X right, +Y forward, +Z up."""
import math
import random

from mathutils import Vector
from mathutils.bvhtree import BVHTree

PARTS = [
    'paint', 'black', 'plastic', 'chrome', 'rim', 'rimDark', 'tyre', 'glass', 'headlamp',
    'taillamp', 'amber', 'interior', 'well', 'plate', 'white', 'mirror', 'disc', 'caliper',
    'skin', 'cloth', 'seam', 'leather', 'drl', 'accent',
]
PART = {name: index for index, name in enumerate(PARTS)}


class Mesh:
    """Faces are (vertex indices, part id, corner uvs or None)."""

    def __init__(self):
        self.verts = []
        self.faces = []

    def vert(self, p):
        self.verts.append(Vector(p))
        return len(self.verts) - 1

    def face(self, indices, part, uvs=None):
        self.faces.append((tuple(indices), PART[part] if isinstance(part, str) else part, uvs))

    def add(self, other, offset=(0, 0, 0)):
        base = len(self.verts)
        shift = Vector(offset)
        self.verts.extend(v + shift for v in other.verts)
        self.faces.extend((tuple(i + base for i in f), p, uv) for f, p, uv in other.faces)
        return self

    def mirrored(self):
        out = Mesh()
        out.verts = [Vector((-v.x, v.y, v.z)) for v in self.verts]
        out.faces = [(tuple(reversed(f)), p, list(reversed(uv)) if uv else None) for f, p, uv in self.faces]
        return out

    def only(self, wanted):
        """A mesh holding just the faces whose part satisfies `wanted`."""
        out = Mesh()
        out.verts = self.verts
        out.faces = [f for f in self.faces if wanted(f[1])]
        return out

    def bvh(self):
        return BVHTree.FromPolygons(self.verts, [f for f, _, _ in self.faces])


def both(mesh):
    """The mesh together with its mirror image."""
    return Mesh().add(mesh).add(mesh.mirrored())


def newell(points):
    n = Vector((0, 0, 0))
    for i, a in enumerate(points):
        b = points[(i + 1) % len(points)]
        n.x += (a.y - b.y) * (a.z + b.z)
        n.y += (a.z - b.z) * (a.x + b.x)
        n.z += (a.x - b.x) * (a.y + b.y)
    return n


def corners(mesh, crease=42.0):
    """Triangles as [(position, normal, uv, part)] with creased smooth normals."""
    limit = math.cos(math.radians(crease))
    normals = [newell([mesh.verts[i] for i in f]) for f, _, _ in mesh.faces]
    unit = [n.normalized() for n in normals]
    # Weld by position so that seams between patches of one surface stay smooth.
    key = [(round(v.x, 4), round(v.y, 4), round(v.z, 4)) for v in mesh.verts]
    touching = {}
    for index, (f, _, _) in enumerate(mesh.faces):
        for i in f:
            touching.setdefault(key[i], []).append(index)
    triangles = []
    for index, (f, part, uvs) in enumerate(mesh.faces):
        if normals[index].length < 1e-10:
            continue
        shaded = []
        for i in f:
            total = Vector((0, 0, 0))
            for other in touching[key[i]]:
                if unit[index].dot(unit[other]) >= limit:
                    total += normals[other]
            shaded.append(total.normalized() if total.length > 1e-12 else unit[index])
        for k in range(1, len(f) - 1):
            ids = (0, k, k + 1)
            tri = [mesh.verts[f[j]] for j in ids]
            if (tri[1] - tri[0]).cross(tri[2] - tri[0]).length < 1e-8:
                continue
            triangles.append([(mesh.verts[f[j]], shaded[j], uvs[j] if uvs else (0, 0), part) for j in ids])
    return triangles


def hemisphere(count, seed=7):
    rng = random.Random(seed)
    out = []
    for i in range(count):
        a = (i + rng.random()) / count
        b = (i * 0.6180339887) % 1.0
        r = math.sqrt(a)
        t = 2 * math.pi * b
        out.append((r * math.cos(t), r * math.sin(t), math.sqrt(1 - a)))
    return out


class Occlusion:
    """Per-vertex ambient occlusion by casting rays against the whole vehicle."""

    def __init__(self, occluders, rays=28, reach=0.75, ground=True):
        self.tree = occluders.bvh()
        self.samples = hemisphere(rays)
        self.reach = reach
        self.ground = ground
        self.cache = {}

    def at(self, p, n):
        key = (round(p.x, 3), round(p.y, 3), round(p.z, 3), round(n.x, 1), round(n.y, 1), round(n.z, 1))
        found = self.cache.get(key)
        if found is not None:
            return found
        side = n.orthogonal().normalized()
        up = n.cross(side)
        origin = p + n * 0.012
        blocked = 0.0
        for x, y, z in self.samples:
            d = side * x + up * y + n * z
            hit = self.tree.ray_cast(origin, d, self.reach)
            distance = hit[3] if hit[0] is not None else None
            if self.ground and d.z < -1e-3:
                floor = max(0.0, origin.z) / -d.z
                if floor < self.reach and (distance is None or floor < distance):
                    distance = floor
            if distance is not None:
                blocked += 1.0 - 0.6 * distance / self.reach
        value = max(0.08, 1.0 - 0.95 * blocked / len(self.samples))
        self.cache[key] = value
        return value


# ---------------------------------------------------------------- primitives

def ellipsoid(centre, radii, part, around=14, up=9, power=1.0, tilt=0.0):
    """A (super-)ellipsoid; power < 1 gives a rounded box. `tilt` rotates about X."""
    m = Mesh()
    c = Vector(centre)
    cos_t, sin_t = math.cos(tilt), math.sin(tilt)

    def bend(v):
        return math.copysign(abs(v) ** power, v)

    rows = []
    for j in range(up + 1):
        phi = -math.pi / 2 + math.pi * j / up
        ring = []
        for i in range(around):
            theta = 2 * math.pi * i / around
            x = radii[0] * bend(math.cos(phi)) * bend(math.cos(theta))
            y = radii[1] * bend(math.cos(phi)) * bend(math.sin(theta))
            z = radii[2] * bend(math.sin(phi))
            ring.append(m.vert(c + Vector((x, y * cos_t - z * sin_t, y * sin_t + z * cos_t))))
        rows.append(ring)
    for j in range(up):
        for i in range(around):
            k = (i + 1) % around
            m.face((rows[j][i], rows[j][k], rows[j + 1][k], rows[j + 1][i]), part)
    return m


def tube(path, radius, part, sides=8, capped=True):
    """A round tube along a polyline; `radius` may be one number or one per point."""
    m = Mesh()
    points = [Vector(p) for p in path]
    radii = radius if isinstance(radius, (list, tuple)) else [radius] * len(points)
    rings = []
    normal = None
    for i, p in enumerate(points):
        ahead = points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]
        t = ahead.normalized()
        if normal is None:
            normal = t.orthogonal().normalized()
        normal = (normal - t * normal.dot(t)).normalized()
        binormal = t.cross(normal)
        rings.append([
            m.vert(p + (normal * math.cos(a) + binormal * math.sin(a)) * radii[i])
            for a in (2 * math.pi * k / sides for k in range(sides))
        ])
    for i in range(len(points) - 1):
        for k in range(sides):
            n = (k + 1) % sides
            m.face((rings[i][k], rings[i][n], rings[i + 1][n], rings[i + 1][k]), part)
    if capped:
        m.face(tuple(reversed(rings[0])), part)
        m.face(tuple(rings[-1]), part)
    return m


def box(centre, size, part):
    m = Mesh()
    cx, cy, cz = centre
    sx, sy, sz = (s / 2 for s in size)
    v = [m.vert((cx + dx * sx, cy + dy * sy, cz + dz * sz)) for dz in (-1, 1) for dy in (-1, 1) for dx in (-1, 1)]
    for f in ((0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (3, 2, 6, 7), (1, 3, 7, 5), (2, 0, 4, 6)):
        m.face([v[i] for i in f], part)
    return m


def revolve(profile, part_of, segments=36):
    """Revolves (x, radius) points about the X axis. Outward when x increases along the outside."""
    m = Mesh()
    rings = [
        [m.vert((x, r * math.cos(a), r * math.sin(a))) for a in (2 * math.pi * k / segments for k in range(segments))]
        for x, r in profile
    ]
    for i in range(len(profile) - 1):
        part = part_of(i) if callable(part_of) else part_of
        for k in range(segments):
            n = (k + 1) % segments
            m.face((rings[i][k], rings[i][n], rings[i + 1][n], rings[i + 1][k]), part)
    return m


def decal(tree, axis, quad, part, nu=6, nv=3, lift=0.006, round_=0.0, uv=False):
    """
    Drapes a four-cornered patch onto a surface. `axis` is the outward direction
    ('+y' front, '-y' back, '+x' right side, '+z' top). Corners are 2D points in
    the plane facing that axis, ordered bottom-left, bottom-right, top-right,
    top-left as the viewer sees them.
    """
    m = Mesh()
    sign = 1 if axis[0] == '+' else -1
    which = axis[1]
    direction = Vector((0, 0, 0))
    direction['xyz'.index(which)] = -sign
    grid = []
    for j in range(nv + 1):
        row = []
        for i in range(nu + 1):
            a = i / nu * 2 - 1
            b = j / nv * 2 - 1
            a2 = a * (1 - round_ * b * b * 0.5)
            b2 = b * (1 - round_ * a * a * 0.5)
            u, v = (a2 + 1) / 2, (b2 + 1) / 2
            bottom = (quad[0][0] + (quad[1][0] - quad[0][0]) * u, quad[0][1] + (quad[1][1] - quad[0][1]) * u)
            top = (quad[3][0] + (quad[2][0] - quad[3][0]) * u, quad[3][1] + (quad[2][1] - quad[3][1]) * u)
            p = (bottom[0] + (top[0] - bottom[0]) * v, bottom[1] + (top[1] - bottom[1]) * v)
            if which == 'y':
                origin = Vector((p[0], 8 * sign, p[1]))
            elif which == 'x':
                origin = Vector((8 * sign, p[0], p[1]))
            else:
                origin = Vector((p[0], p[1], 8 * sign))
            hit, normal, _, _ = tree.ray_cast(origin, direction)
            if hit is None:
                row.append(None)
                continue
            out = -direction
            if normal.dot(out) < 0:
                normal = -normal
            row.append((m.vert(hit + normal.lerp(out, 0.5).normalized() * lift), (u, 1 - v)))
        grid.append(row)
    for j in range(nv):
        for i in range(nu):
            cell = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]
            if any(c is None for c in cell):
                continue
            ids = [c[0] for c in cell]
            uvs = [c[1] for c in cell]
            n = newell([m.verts[k] for k in ids])
            if n.dot(-direction) < 0:
                ids.reverse()
                uvs.reverse()
            m.face(ids, part, uvs if uv else None)
    return m
