"""Everything fitted to the bare shell: lamps, grille, trim, mirrors and cabin."""
import math

from mathutils import Vector

from loft import pchip
from mesh import Mesh, both, box, decal, ellipsoid, tube
from rears import bumper, mud_flaps, van_tail


class Details:
    """Methods of `Car` that dress it; they use its spec and cross-sections."""

    def patch(self, tree, axis, x0, x1, z0, z1, part, lift, skew=0.0, round_=0.35, nu=14, nv=6):
        if self.far:
            nu, nv = 3, 2
            lift *= 1.7
        quad = [(x0, z0), (x1, z0 + skew), (x1, z1 + skew * 0.4), (x0, z1)]
        return decal(tree, axis, quad, part, nu, nv, lift, round_)

    def blade(self, tree, x0, x1, z0, z1, part, lift, nu=16, nv=5):
        """A swept lamp shape, higher at its outer end."""
        if self.far:
            nu, nv, lift = 4, 2, lift * 2.2
        tall = z1 - z0
        quad = [(x0, z0 + tall * .16), (x1, z0 + tall * .34), (x1 - .012, z1 + tall * .22), (x0 + .02, z1 - tall * .1)]
        return decal(tree, '+y', quad, part, nu, nv, lift, .16)

    def lamps(self, tree):
        s = self.s
        x0, x1, z0, z1 = s['lamp_front']
        x1 -= 0.035
        trim = (z1 - z0) * .2
        z0, z1 = z0 + trim, z1 - trim * .6
        front = Mesh()
        front.add(self.blade(tree, x0 - .018, x1 + .016, z0 - .013, z1 + .013, 'black', .012))
        front.add(self.blade(tree, x0, x1, z0, z1, 'headlamp', .020))
        if not self.far:
            tall = z1 - z0
            front.add(decal(tree, '+y', [(x0 + .015, z0 + tall * .2), (x1 - .01, z0 + tall * .38), (x1 - .012, z0 + tall * .52),
                                         (x0 + .018, z0 + tall * .32)], 'drl', 18, 1, .027))
            for t in (.62, .8):
                x = x0 + (x1 - x0) * t
                z = z0 + tall * (.66 + .12 * t)
                hit = tree.ray_cast(Vector((x, 8, z)), Vector((0, -1, 0)))[0]
                if hit is not None:
                    front.add(ellipsoid(hit + Vector((0, .019, 0)), (.024, .011, .019), 'mirror', 10, 6))
        x0, x1, z0, z1 = s['lamp_rear']
        x1 -= 0.02
        if s.get('van') and not self.far:
            # The tall clusters come with the rest of the tail.
            return both(front)
        front.add(self.patch(tree, '-y', x0 - .015, x1 + .015, z0 - .015, z1 + .015, 'black', .011))
        front.add(self.patch(tree, '-y', x0, x1, z0, z1, 'taillamp', .019))
        tall = z1 - z0 > 0.22
        if tall:
            front.add(self.patch(tree, '-y', x0 + .015, x1 - .015, z0 + .02, z0 + .09, 'amber', .025, 0, .2, 6, 4))
        else:
            front.add(self.patch(tree, '-y', x0 + .02, x0 + .11, z0 + .02, z1 - .02, 'amber', .025, 0, .2, 5, 4))
        return both(front)

    def front_and_back(self, tree):
        s = self.s
        m = Mesh()
        gx, gz0, gz1 = s['grille']
        narrow = .74 if not s['cladding'] else .86
        gz0, gz1 = gz0 + .012, gz1 - .012
        shape = [(-gx * narrow, gz0), (gx * narrow, gz0), (gx, gz1), (-gx, gz1)]
        rim = [(-gx * narrow - .022, gz0 - .018), (gx * narrow + .022, gz0 - .018), (gx + .024, gz1 + .018), (-gx - .024, gz1 + .018)]
        n = (4, 2) if self.far else (24, 6)
        lift = .018 if self.far else .010
        m.add(decal(tree, '+y', rim, 'chrome' if s['cladding'] else 'black', *n, lift, .1))
        m.add(decal(tree, '+y', shape, 'black', *n, lift + .006, .1))
        floor = pchip(s['body'], 2, s['body'][-1][0])
        m.add(self.patch(tree, '+y', -gx - .2, gx + .2, floor + .04, floor + .13, 'black', .012, 0, .5, 20, 3))
        back = s['body'][0][2]
        m.add(self.patch(tree, '-y', -0.7, 0.7, back + .01, back + .16, 'plastic', .012, 0, .2, 16, 3))
        if not self.far:
            bars = 4 if s['cladding'] else 3
            for i in range(bars):
                t = (i + 0.7) / (bars + .4)
                z = gz0 + (gz1 - gz0) * t
                half = gx * (narrow + (1 - narrow) * t) * .94
                m.add(decal(tree, '+y', [(-half, z), (half, z), (half, z + .008), (-half, z + .008)],
                            'chrome' if i == bars - 1 else 'rimDark', 24, 1, .021))
            m.add(ellipsoid(self.surface(tree, 0, gz1 - .03, 1) + Vector((0, .012, 0)), (.06, .012, .036), 'chrome'))
        if s.get('van') and not self.far:
            flaps = s['axles'][1] - self.arch - .07
            if s.get('module'):
                m.add(bumper(s['body'][0][0] - .02, s['body'][0][2] + .05, 1.0))
                m.add(mud_flaps(s['track'] / 2, flaps))
            else:
                whole = Mesh().add(self.shell).add(self.glass).bvh()
                m.add(van_tail(whole, s, s['cabin'][0][1] - .18, s['body'][0][3], flaps))
        # Number plates stand proud of whatever is behind them.
        for sign, z in ((1, gz0 - .03 if not s.get('van') else gz0 - .05), (-1, s['lamp_rear'][2] - .08)):
            if sign > 0:
                z = max(z, floor + .12)
            elif s.get('module'):
                # The camper's plate hangs on the living box, not the chassis.
                m.add(self.plate(-3.045, .93, sign))
                continue
            elif s.get('van'):
                z = s['body'][0][3] - .27
            reach = max(self.surface(tree, x, z + dz, sign).y * sign for x in (-.16, 0, .16) for dz in (-.075, .075))
            y = (reach + 0.032) * sign
            m.add(self.plate(y, z, sign))
        if not self.far:
            floor = pchip(s['body'], 2, s['body'][0][0])
            for x in s['exhaust']:
                tip = s['body'][0][0] + .12
                for side in (x, -x) if s['name'] in ('sedan', 'suv') else (x,):
                    m.add(tube([(side, tip + .25, floor - .02), (side, tip - .17, floor - .02)], .045, 'chrome', 10, False))
                    m.add(tube([(side, tip - .12, floor - .02), (side, tip - .13, floor - .02)], .038, 'well', 10))
        return m

    def surface(self, tree, x, z, sign):
        hit = tree.ray_cast(Vector((x, 8 * sign, z)), Vector((0, -sign, 0)))[0]
        return hit if hit is not None else Vector((x, self.s['body'][-1 if sign > 0 else 0][0], z))

    def plate(self, y, z, sign):
        m = Mesh()
        m.add(box((0, y - 0.012 * sign, z), (0.335, 0.014, 0.18), 'black'))
        right = -0.1525 * sign
        ids = [m.vert(p) for p in ((-right, y, z - .0765), (right, y, z - .0765), (right, y, z + .0765), (-right, y, z + .0765))]
        uvs = [(0, 1), (1, 1), (1, 0), (0, 0)]
        m.face(ids, 'plate', uvs)
        return m

    def sides(self, tree):
        s = self.s
        m = Mesh()
        if self.far:
            return m
        f = pchip(s['body'], 2, 0)
        for y in s['doors']:
            top = pchip(s['body'], 3, y) - .006
            low = max(f + .11, (self.arch_height(y) or 0) + .03)
            m.add(decal(tree, '+x', [(y - .004, low), (y + .004, low), (y + .004, top), (y - .004, top)],
                        'seam', 1, 12, .0035))
        inner = (s['axles'][1] + self.arch + .08, s['axles'][0] - self.arch - .08)
        m.add(decal(tree, '+x', [(inner[0], f + .115), (inner[1], f + .115), (inner[1], f + .123), (inner[0], f + .123)],
                    'seam', 14, 1, .0035))
        # Bonnet and boot shut lines.
        spans = [(s['cabin'][-1][0] - .04, s['body'][-1][0] - .16)]
        if s['name'] == 'sedan':
            spans.append((s['body'][0][0] + .10, s['cabin'][0][0] + .04))
        for y0, y1 in spans:
            x0 = pchip(s['body'], 1, y0) * .72
            x1 = pchip(s['body'], 1, y1) * .66
            m.add(decal(tree, '+z', [(x0 - .0035, y0), (x0 + .0035, y0), (x1 + .0035, y1), (x1 - .0035, y1)], 'seam', 1, 16, .004))
        if self.bed:
            path = [(pchip(s['body'], 1, y) - .075, y, pchip(s['body'], 3, y) + .018)
                    for y in (self.bed[0] + (self.bed[1] - self.bed[0]) * i / 8 for i in range(9))]
            m.add(tube(path, .032, 'plastic', 8))
        for y in s['handles']:
            z = pchip(s['body'], 3, y) - .125
            hit = tree.ray_cast(Vector((8, y, z)), Vector((-1, 0, 0)))[0]
            if hit is not None:
                m.add(ellipsoid(hit + Vector((.006, 0, 0)), (.016, .085, .019), 'chrome' if not s['cladding'] else 'black', 10, 6, .75))
        if s['cladding']:
            for axle in s['axles']:
                path = []
                for i in range(17):
                    a = math.pi * i / 16
                    y = axle + (self.arch + .018) * math.cos(a)
                    z = self.radius + (self.arch + .018) * math.sin(a)
                    hit = tree.ray_cast(Vector((8, y, max(z, pchip(s['body'], 2, y) + .02) + .01)), Vector((-1, 0, 0)))[0]
                    x = hit.x if hit is not None else pchip(s['body'], 1, y)
                    path.append((x - .006, y, z))
                m.add(tube(path, .030, 'plastic', 6))
        return both(m)

    def mirrors(self):
        s = self.s
        y = s['cabin'][-1][0] - (0.30 if not s.get('van') else 0.28)
        belt = pchip(s['body'], 3, y)
        base = pchip(s['cabin'], 3, y)
        tall = 1.9 if s.get('van') or s['name'] == 'pickup' else 1.0
        x = base + 0.17
        z = belt + 0.075 + 0.05 * (tall - 1)
        m = Mesh()
        n = (8, 6) if self.far else (14, 9)
        m.add(ellipsoid((x, y, z), (.115, .062, .068 * tall), 'black' if tall > 1 else 'paint', *n, .72))
        if not self.far:
            m.add(ellipsoid((x + .004, y - .055, z), (.092, .012, .052 * tall), 'mirror', 12, 7, .6))
            m.add(tube([(base - .02, y + .02, belt + .005), (x - .07, y + .005, z - .02)], .022, 'black', 8))
        return both(m)

    def extras(self, tree, cabin_tree):
        s = self.s
        m = Mesh()
        if self.far:
            return m
        screen0, screen1 = s['screen']
        for x0, x1 in ((-.62, -.02), (.06, .62)):
            path = []
            for i in range(6):
                t = i / 5
                x = x0 + (x1 - x0) * t
                y = screen1 - 0.015 - 0.07 * t
                hit = cabin_tree.ray_cast(Vector((x, y, 8)), Vector((0, 0, -1)))[0]
                if hit is not None:
                    path.append((x, y, hit.z + .018))
            if len(path) > 2:
                m.add(tube(path, .009, 'black', 5))
        # Bright line along the foot of the side windows.
        if not s['cladding']:
            span = (min(r[0] for r in s['side']), max(r[1] for r in s['side']))
            path = []
            for i in range(15):
                y = span[0] + (span[1] - span[0]) * i / 14
                base = self.cabin_section(y)[1]
                path.append((base.x + .006, y, base.y))
            strip = tube(path, .008, 'chrome', 6)
            m.add(strip).add(strip.mirrored())
        if s['rails']:
            for side in (1, -1):
                path = []
                for i in range(13):
                    y = -1.95 + 2.0 * i / 12
                    p = self.cabin_section(y)[4]
                    path.append((side * (p.x - .05), y, p.y + .075 - (.065 if i in (0, 12) else 0)))
                m.add(tube(path, .019, 'black', 7))
                for i in (2, 6, 10):
                    q = path[i]
                    m.add(tube([(q[0], q[1], q[2] - .08), (q[0], q[1], q[2])], .016, 'black', 6))
        if not s.get('van'):
            y = s['rear'][1] - 0.14 if s['rear'][0] < 5 else -0.4
            roof = self.cabin_section(y)[6].y
            m.add(ellipsoid((0, y, roof + .014), (.022, .13, .035), 'black', 10, 6, 1.0, -0.12))
        return m

    def interior(self):
        s = self.s
        if self.far:
            return Mesh()
        m = Mesh()
        cowl = s['screen'][1]
        belt = pchip(s['body'], 3, s['seat'])
        roof = pchip(s['cabin'], 1, s['seat'])
        width = pchip(s['cabin'], 3, s['seat']) - 0.08
        m.add(ellipsoid((0, cowl - .27, belt + .005), (width, .19, .075), 'interior', 20, 8, .55))
        head = min(roof - .17, belt + .50)
        for x in (-.37, .37):
            m.add(ellipsoid((x, s['seat'] - .13, belt + .09), (.215, .065, .26), 'leather', 12, 8, .6, 0.2))
            m.add(ellipsoid((x, s['seat'] - .19, min(head - .02, belt + .40)), (.105, .045, .085), 'leather', 10, 6, .7))
        rows = [s['seat'] - .98] if s['name'] in ('sedan', 'suv', 'hatchback') else []
        for y in rows:
            m.add(ellipsoid((0, y, belt + .03), (width - .08, .09, .21), 'leather', 18, 8, .5, 0.22))
            for x in (-.42, .42):
                under = pchip(s['cabin'], 1, y - .09)
                if under - belt > .30:
                    m.add(ellipsoid((x, y - .08, min(belt + .22, under - .14)), (.10, .045, .06), 'leather', 8, 6, .7))
        if s.get('van') or s['name'] == 'pickup':
            # A bulkhead, so the view does not run straight through the vehicle.
            y = s['seat'] - .32
            top = pchip(s['cabin'], 1, y) - .07
            low = pchip(s['body'], 3, y) - .02
            if top > low:
                half = pchip(s['cabin'], 2, y) - .07
                m.add(box((0, y, (top + low) / 2), (half * 2, .04, top - low), 'interior'))
        # The driver.
        x, y = -.37, s['seat']
        m.add(ellipsoid((x, y - .02, belt + .10), (.20, .115, .24), 'cloth', 12, 9, .8, 0.12))
        m.add(ellipsoid((x, y + .035, head - .02), (.078, .09, .10), 'skin', 12, 9))
        m.add(ellipsoid((x, y + .022, head + .015), (.086, .095, .085), 'well', 12, 8))
        wheel_y = y + .40
        for side in (-1, 1):
            m.add(tube([(x + side * .17, y, belt + .24), (x + side * .22, y + .17, belt + .07),
                        (x + side * .13, wheel_y - .02, belt + .12)], [.055, .042, .03], 'cloth', 7))
        ring = [(x + .17 * math.cos(a), wheel_y - .06 * math.sin(a), belt + .075 + .15 * math.sin(a))
                for a in (2 * math.pi * i / 20 for i in range(21))]
        m.add(tube(ring, .017, 'black', 6, False))
        return m
