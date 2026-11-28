"""Builds one car from its spec: shell, glazing, lamps, trim and cabin."""
import math

from mathutils import Vector

from camper import module
from details import Details
from loft import loft, pchip, stations
from mesh import Mesh

ARCH_GAP = 0.055


def within(y, ranges):
    return any(a <= y <= b for a, b in ranges)


class Car(Details):
    def __init__(self, spec, far):
        self.s = spec
        self.far = far
        self.radius, self.width, self.style = spec['wheel']
        self.arch = self.radius + ARCH_GAP
        self.bed = spec.get('bed')
        self.shell = Mesh()
        self.glass = Mesh()
        self.cabin_range = (spec['cabin'][0][0], spec['cabin'][-1][0])

    # ------------------------------------------------------------ lower body
    def arch_height(self, y):
        for axle in self.s['axles']:
            d = abs(y - axle)
            if d < self.arch:
                return self.radius + math.sqrt(self.arch ** 2 - d * d)
        return None

    def in_bed(self, y):
        return self.bed is not None and self.bed[0] < y < self.bed[1]

    def values(self, y):
        return [pchip(self.s['body'], c, y) for c in range(1, 5)]

    def section(self, y):
        w, f, b, d = self.values(y)
        side = b - f
        pts = [
            (0, f), (w - 0.24, f), (w - 0.045, f + 0.012), (w - 0.006, f + 0.105),
            (w, f + side * 0.46), (w - 0.010, f + side * 0.74), (w - 0.022, b - 0.085),
            (w - 0.072, b), (w - 0.15, b + (d - b) * 0.45 + 0.008), (w * 0.55, d - 0.010), (0, d + 0.004),
        ]
        if self.in_bed(y):
            floor = self.bed[2]
            pts[7:] = [(w - 0.025, b + 0.012), (w - 0.125, b + 0.012), (w - 0.14, floor), (0, floor)]
        arch = self.arch_height(y)
        if arch is not None and arch > f:
            top = pts[6][1]
            arch = min(arch, top - 0.03)
            for i in range(1, 6):
                x, z = pts[i]
                pts[i] = (x, arch + max(0.0, z - f) * (top - arch) / (top - f))
            pts[1] = (w - 0.34, pts[1][1] - 0.005)
            # A slight flare around the opening.
            near = min(abs(y - axle) for axle in self.s['axles']) / self.arch
            swell = max(0.0, 1 - near ** 4)
            for i, flare in ((2, 0.05), (3, 0.024), (4, 0.009)):
                pts[i] = (pts[i][0] + flare * swell, pts[i][1])
        return [Vector(p) for p in pts]

    def body_part(self, segment, y):
        arch = self.arch_height(y) is not None
        if segment <= 1:
            return 'well' if arch else 'plastic'
        if segment == 2:
            return 'plastic' if self.s['cladding'] else ('black' if not arch else 'paint')
        if segment >= 7:
            if self.in_bed(y):
                return 'paint' if segment == 7 else 'plastic'
            if segment >= 8 and self.cabin_range[0] + 0.12 < y < self.cabin_range[1] - 0.1:
                return 'interior'
        return 'paint'

    def build_body(self):
        keys = self.s['body']
        must = [k[0] for k in keys]
        arch_steps = 6 if self.far else 18
        for axle in self.s['axles']:
            must += [axle + self.arch * math.cos(math.pi * i / arch_steps) for i in range(arch_steps + 1)]
            must += [axle - self.arch - 0.008, axle + self.arch + 0.008]
        if self.bed:
            must += [self.bed[0] - 0.006, self.bed[0] + 0.006, self.bed[1] - 0.006, self.bed[1] + 0.006]
        must += [self.cabin_range[0] + 0.12, self.cabin_range[1] - 0.1]
        if not self.far:
            for end, step in ((keys[0][0], 0.035), (keys[-1][0], -0.035)):
                must += [end + step * i for i in range(1, 9)]
        ys = stations(keys[0][0], keys[-1][0], must, 0.6 if self.far else 0.13)
        steps = [1] * 10 if self.far else [1, 1, 2, 3, 3, 2, 2, 2, 3, 2]
        self.shell.add(loft(ys, self.section, steps, {1, 2, 7, 8, 9}, self.body_part, cap_part='paint'))

    # ------------------------------------------------------------ glasshouse
    def cabin_section(self, y):
        keys = self.s['cabin']
        roof, wr, wb = (pchip(keys, c, y) for c in (1, 2, 3))
        belt = pchip(self.s['body'], 3, y)
        h = max(roof - belt, 0.012)
        roof = belt + h
        k = min(1.0, h / 0.4)
        mid = h * 0.52
        lean = 0.5
        if self.s.get('van'):
            # Panel vans glaze only the lower part of the tall sides.
            mid = min(h * 0.72, 0.62)
            lean = mid / h
        return [Vector(p) for p in (
            (wb, belt - 0.035), (wb - 0.014, belt + 0.014 * k),
            (wb + (wr - wb) * lean + 0.014, belt + mid), (wr + 0.028 * k, roof - 0.095 * k),
            (wr - 0.055 * k, roof - 0.022 * k), (wr * 0.55, roof - 0.002), (0, roof + 0.016 * k),
        )]

    def cabin_part(self, segment, y):
        s = self.s
        lo, hi = self.cabin_range
        if segment == 0:
            return 'black' if not s.get('van') or within(y, s['side']) else 'paint'
        if segment in (1, 2):
            if within(y, s['side']) and not (s.get('van') and segment == 2):
                return 'glass'
            return 'black' if within(y, s['pillar']) else 'paint'
        if segment >= 4 and (within(y, [s['screen']]) or within(y, [s['rear']])):
            return 'glass'
        return 'paint'

    def build_cabin(self):
        s = self.s
        keys = s['cabin']
        edges = [v for r in [s['screen'], s['rear'], *s['side'], *s['pillar']] for v in r]
        ys = stations(keys[0][0], keys[-1][0], [k[0] for k in keys] + edges, 0.45 if self.far else 0.12)
        steps = [1] * 6 if self.far else [1, 3, 3, 2, 3, 3]
        shell = loft(ys, self.cabin_section, steps, {1, 3}, self.cabin_part, cap_part='paint')
        self.shell.add(shell.only(lambda p: p != 7))
        self.glass.add(shell.only(lambda p: p == 7))

    def wheel_centres(self):
        x = self.s['track'] / 2
        return [(sx * x, axle, self.radius) for axle in self.s['axles'] for sx in (-1, 1)]

    def build(self):
        """Returns (opaque, glass)."""
        self.build_body()
        lower = self.shell.bvh()
        cabin_only = Car(self.s, self.far)
        cabin_only.build_cabin()
        cabin_tree = Mesh().add(cabin_only.shell).add(cabin_only.glass).bvh()
        self.build_cabin()
        extra = Mesh()
        extra.add(self.lamps(lower)).add(self.front_and_back(lower)).add(self.sides(lower))
        extra.add(self.mirrors()).add(self.extras(lower, cabin_tree)).add(self.interior())
        if self.s.get('module'):
            box_ = module(self.far)
            extra.add(box_)
        # Only the large surfaces shade one another; small fittings would leave blotches.
        solid = Mesh().add(self.shell)
        if self.s.get('module'):
            solid.add(box_.only(lambda p: p == 14))
        return Mesh().add(self.shell).add(extra), self.glass, solid
