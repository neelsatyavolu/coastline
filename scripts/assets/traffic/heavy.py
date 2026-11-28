"""
Trucks and a bus: a semi with its trailer, a box truck, a tanker, a tow truck
and a city bus, built from rounded boxes and tubes. Axes as in mesh.py; each
is centred on y = 0 and stands on z = 0. Glass goes in its own mesh.
"""
from mesh import Mesh, box, ellipsoid, tube

# Wheel radius of every truck, and the tyre width of the shared wheel scaled to it.
R = 0.50


class Build:
    """A body, its glass and its wheel centres, at near or far detail."""

    def __init__(self, far):
        self.far = far
        self.m = Mesh()
        self.glass = Mesh()
        self.wheels = []

    def block(self, x0, x1, y0, y1, z0, z1, part, round_=0.14):
        """A rounded box between the given limits."""
        n = (12, 7) if self.far else (28, 14)
        centre = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
        self.m.add(ellipsoid(centre, ((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2), part, *n, round_))

    def slab(self, x0, x1, y0, y1, z0, z1, part):
        """A sharp-edged box, for trim, lamps and panes."""
        mesh = box(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), (x1 - x0, y1 - y0, z1 - z0), part)
        (self.glass if part == 'glass' else self.m).add(mesh)

    def both(self, x0, x1, y0, y1, z0, z1, part):
        self.slab(x0, x1, y0, y1, z0, z1, part)
        self.slab(-x1, -x0, y0, y1, z0, z1, part)

    def pipe(self, path, radius, part, sides=None):
        self.m.add(tube(path, radius, part, sides or (6 if self.far else 12)))

    def side_window(self, x, y0, y1, z0, z1):
        """A pane on both sides, flush with a flat side at |x|, over a dark surround."""
        self.both(x - 0.004, x + 0.012, y0 - 0.05, y1 + 0.05, z0 - 0.05, z1 + 0.05, 'black')
        self.both(x + 0.010, x + 0.020, y0, y1, z0, z1, 'glass')

    def front_window(self, y, x, z0, z1):
        self.slab(-x - 0.05, x + 0.05, y - 0.012, y + 0.004, z0 - 0.05, z1 + 0.05, 'black')
        self.slab(-x, x, y + 0.002, y + 0.012, z0, z1, 'glass')

    def axle(self, y, track, dual=False):
        for side in (-1, 1):
            self.wheels.append((side * track / 2, y, R))
            if dual:
                self.wheels.append((side * (track / 2 - 0.36), y, R))

    def plate(self, y, z, facing):
        x, h = 0.16, 0.08
        ys = y + facing * 0.004
        ids = [self.m.vert(p) for p in ((-x, ys, z - h), (x, ys, z - h), (x, ys, z + h), (-x, ys, z + h))]
        if facing < 0:
            ids.reverse()
        uvs = [(0, 1), (1, 1), (1, 0), (0, 0)]
        self.m.face(ids, 'plate', uvs if facing > 0 else list(reversed(uvs)))

    def rear_lamps(self, y, half, z0, z1):
        self.both(half - 0.28, half - 0.06, y - 0.03, y + 0.01, z0, z1, 'taillamp')
        self.both(half - 0.28, half - 0.06, y - 0.03, y + 0.01, z0 - 0.17, z0 - 0.04, 'amber')

    def chassis(self, y0, y1, half=0.48):
        self.both(half - 0.12, half, y0, y1, 0.62, 0.95, 'black')
        for y in (y0 + 0.3, (y0 + y1) / 2, y1 - 0.3):
            self.slab(-half, half, y - 0.06, y + 0.06, 0.66, 0.9, 'black')

    def mud_flaps(self, y, half):
        self.both(half - 0.62, half - 0.04, y - 0.02, y, 0.22, 0.78, 'plastic')

    def cab(self, front, half, hood, hood_top, length, roof, sleeper=0.0):
        """
        A conventional cab: bumper and grille at `front`, a hood `hood` long, then
        the cab `length` long up to `roof`, then an optional sleeper. Returns the
        back of the cab.
        """
        back_of_hood = front - 0.18 - hood
        back = back_of_hood - length - sleeper
        # Bumper, grille and hood.
        self.slab(-half + 0.05, half - 0.05, front - 0.24, front, 0.42, 0.78, 'chrome')
        self.block(-half + 0.28, half - 0.28, back_of_hood - 0.1, front - 0.08, 0.72, hood_top, 'paint', 0.2)
        self.slab(-0.52, 0.52, front - 0.2, front - 0.1, 0.84, hood_top - 0.12, 'chrome')
        for z in (0.96, 1.12, 1.28, 1.44):
            if z < hood_top - 0.18:
                self.slab(-0.48, 0.48, front - 0.11, front - 0.08, z, z + 0.05, 'black')
        self.both(half - 0.52, half - 0.26, front - 0.17, front - 0.07, 0.9, 1.08, 'headlamp')
        self.both(half - 0.38, half - 0.26, front - 0.17, front - 0.06, 1.1, 1.17, 'amber')
        # Fenders over the steering wheels.
        self.both(half - 0.42, half, back_of_hood + 0.1, front - 0.4, 0.98, 1.12, 'black')
        # Cab and sleeper.
        self.block(-half, half, back, back_of_hood + 0.06, 0.82, roof, 'paint', 0.1)
        self.front_window(back_of_hood + 0.07, half - 0.2, hood_top + 0.22, roof - 0.28)
        self.side_window(half - 0.02, back_of_hood - length + 0.35, back_of_hood - 0.12, hood_top + 0.2, roof - 0.3)
        self.both(half - 0.02, half + 0.01, back_of_hood - length + 0.2, back_of_hood - 0.08, 0.9, hood_top + 0.12, 'seam')
        self.slab(-half + 0.15, half - 0.15, back_of_hood - 0.1, back_of_hood + 0.08, 0.84, hood_top + 0.06, 'plastic')
        for i in range(5):
            x = (i - 2) * 0.22
            self.slab(x - 0.05, x + 0.05, back_of_hood - 0.05, back_of_hood + 0.05, roof - 0.04, roof + 0.04, 'amber')
        # Mirrors on arms.
        for side in (-1, 1):
            arm_x = side * (half + 0.22)
            self.pipe([(side * (half - 0.05), back_of_hood - 0.05, hood_top + 0.25), (arm_x, back_of_hood + 0.05, hood_top + 0.3)], 0.025, 'black')
            self.slab(min(arm_x, arm_x + side * 0.12), max(arm_x, arm_x + side * 0.12), back_of_hood - 0.05,
                      back_of_hood + 0.08, hood_top + 0.05, hood_top + 0.62, 'black')
        self.plate(front - 0.24, 0.6, 1)
        return back


def semi(far):
    b = Build(far)
    half = 1.27
    front, rear = 7.5, -7.5
    back = b.cab(front, half, 1.75, 1.75, 1.55, 3.05, sleeper=1.25)
    # A raised sleeper roof and fairing up to the trailer's height.
    b.block(-half + 0.05, half - 0.05, back, back + 1.6, 2.7, 3.75, 'paint', 0.25)
    b.chassis(rear + 1.0, front - 0.3)
    # Fuel tanks, steps and two stacks behind the cab.
    for side in (-1, 1):
        b.pipe([(side * (half - 0.3), back + 1.55, 0.85), (side * (half - 0.3), back + 0.35, 0.85)], 0.3, 'chrome')
        b.pipe([(side * (half - 0.15), back - 0.2, 1.1), (side * (half - 0.15), back - 0.2, 4.0)], 0.09, 'chrome')
    # The trailer: a white box on its own wheels.
    t_front = back - 0.9
    b.block(-half, half, rear, t_front, 1.25, 4.05, 'white', 0.06)
    b.both(half - 0.01, half + 0.005, rear + 0.2, t_front - 0.2, 1.25, 1.36, 'accent')
    b.both(half - 0.01, half + 0.005, rear + 0.2, t_front - 0.2, 1.4, 1.43, 'taillamp')
    b.slab(-half + 0.1, half - 0.1, rear - 0.015, rear + 0.01, 1.3, 4.0, 'white')
    b.slab(-0.008, 0.008, rear - 0.03, rear, 1.3, 4.0, 'seam')
    for z in (1.6, 3.7):
        b.both(0.05, half - 0.15, rear - 0.03, rear, z, z + 0.06, 'chrome')
    b.slab(-half + 0.1, half - 0.1, rear + 0.15, rear + 0.35, 0.45, 0.6, 'black')
    b.rear_lamps(rear, half, 1.05, 1.2)
    b.plate(rear, 0.85, -1)
    b.both(0.3, 0.5, -2.5, -2.35, 0.2, 1.25, 'black')
    b.axle(6.55, 2.05)
    for y in (back + 0.15, back - 1.15):
        b.axle(y, 2.05, dual=True)
    for y in (rear + 1.4, rear + 2.7):
        b.axle(y, 2.05, dual=True)
    b.mud_flaps(rear + 0.75, half)
    b.mud_flaps(back - 1.85, half)
    return b


def box_truck(far):
    b = Build(far)
    half = 1.22
    front, rear = 4.1, -4.1
    back = b.cab(front, half, 1.25, 1.55, 1.55, 2.75)
    b.chassis(rear + 0.4, front - 0.3)
    b.block(-half, half, rear, back - 0.15, 1.0, 3.6, 'white', 0.05)
    b.slab(-half + 0.08, half - 0.08, rear - 0.01, rear + 0.01, 1.05, 3.55, 'white')
    for x in (-0.004,):
        b.slab(x, x + 0.008, rear - 0.025, rear, 1.05, 3.55, 'seam')
    b.both(half - 0.01, half + 0.006, rear + 0.3, back - 0.4, 2.2, 2.75, 'accent')
    b.rear_lamps(rear, half, 0.95, 1.1)
    b.slab(-half + 0.1, half - 0.1, rear - 0.05, rear + 0.2, 0.5, 0.65, 'black')
    b.plate(rear, 0.8, -1)
    b.axle(3.15, 1.98)
    b.axle(-2.2, 1.98, dual=True)
    b.mud_flaps(-2.85, half)
    return b


def tanker(far):
    b = Build(far)
    half = 1.25
    front, rear = 5.5, -5.5
    back = b.cab(front, half, 1.45, 1.65, 1.6, 2.85)
    b.chassis(rear + 0.3, front - 0.3)
    n = (14, 8) if far else (40, 18)
    b.m.add(ellipsoid((0, (rear + back) / 2 - 0.1, 2.05), (1.18, (back - rear) / 2 - 0.05, 0.95), 'chrome', *n, 0.45))
    for y in (rear + 1.6, (rear + back) / 2, back - 1.6):
        b.pipe([(-1.15, y, 1.25), (0, y, 0.98), (1.15, y, 1.25)], 0.05, 'black')
    b.slab(-0.35, 0.35, rear + 0.6, back - 0.6, 3.0, 3.06, 'plastic')
    for y in (rear + 1.2, back - 1.0):
        b.m.add(ellipsoid((0, y, 3.02), (0.28, 0.28, 0.08), 'rimDark', 12, 6, 0.6))
    b.both(0.8, half, rear + 0.2, rear + 0.5, 0.75, 1.2, 'black')
    b.rear_lamps(rear + 0.1, half, 0.95, 1.1)
    b.plate(rear + 0.1, 0.8, -1)
    b.axle(4.5, 2.0)
    for y in (-3.0, -4.3):
        b.axle(y, 2.0, dual=True)
    b.mud_flaps(-4.95, half)
    return b


def tow_truck(far):
    b = Build(far)
    half = 1.15
    front, rear = 3.3, -3.3
    back = b.cab(front, half, 1.2, 1.5, 1.55, 2.6)
    b.chassis(rear + 0.2, front - 0.3)
    # The light bar on the roof.
    b.slab(-0.7, 0.7, back + 0.6, back + 0.9, 2.62, 2.74, 'amber')
    # Body boxes either side of a deck, and the boom with its hook.
    b.block(-half, -half + 0.55, rear + 0.6, back - 0.1, 0.85, 1.65, 'paint', 0.08)
    b.block(half - 0.55, half, rear + 0.6, back - 0.1, 0.85, 1.65, 'paint', 0.08)
    b.slab(-half + 0.55, half - 0.55, rear + 0.4, back - 0.1, 0.95, 1.05, 'plastic')
    b.pipe([(0, back - 0.4, 1.1), (0, rear + 1.4, 2.35), (0, rear + 0.3, 2.2)], 0.12, 'black')
    b.pipe([(0, rear + 0.3, 2.2), (0, rear + 0.25, 1.4)], 0.02, 'chrome', 5)
    b.slab(-0.9, 0.9, rear - 0.2, rear + 0.3, 0.38, 0.55, 'black')
    b.both(0.75, 0.9, rear - 0.4, rear - 0.2, 0.35, 0.6, 'black')
    b.rear_lamps(rear + 0.6, half, 1.25, 1.4)
    b.plate(rear + 0.31, 0.7, -1)
    b.axle(2.4, 1.92)
    b.axle(-1.9, 1.92, dual=True)
    return b


def bus(far):
    b = Build(far)
    half = 1.27
    front, rear = 6.1, -6.1
    b.block(-half, half, rear, front, 0.32, 3.15, 'white', 0.08)
    # A painted skirt, then the window band down both sides.
    b.both(half - 0.012, half + 0.006, rear + 0.15, front - 0.15, 0.4, 1.05, 'paint')
    b.side_window(half - 0.012, rear + 0.6, front - 1.6, 1.45, 2.65)
    for i in range(6):
        y = rear + 0.6 + i * (front - 2.2 - rear) / 6
        b.both(half + 0.02, half + 0.026, y - 0.04, y + 0.04, 1.45, 2.65, 'black')
    # Doors on the kerb side, front and middle.
    for y0, y1 in ((front - 1.45, front - 0.3), (-0.4, 0.75)):
        b.slab(half + 0.004, half + 0.02, y0, y1, 0.4, 2.7, 'black')
        b.slab(half + 0.018, half + 0.028, y0 + 0.06, y1 - 0.06, 0.55, 2.6, 'glass')
    b.slab(-half - 0.02, -half - 0.004, front - 1.45, front - 0.3, 1.45, 2.65, 'black')
    b.slab(-half - 0.028, -half - 0.018, front - 1.4, front - 0.35, 1.5, 2.6, 'glass')
    b.front_window(front, half - 0.12, 1.0, 2.7)
    b.slab(-0.9, 0.9, front + 0.005, front + 0.02, 2.78, 3.02, 'amber')
    b.both(half - 0.5, half - 0.15, front - 0.01, front + 0.02, 0.62, 0.82, 'headlamp')
    b.slab(-half + 0.05, half - 0.05, front - 0.05, front + 0.06, 0.3, 0.52, 'black')
    b.slab(-half + 0.25, half - 0.25, rear - 0.02, rear + 0.004, 2.05, 2.8, 'glass')
    b.rear_lamps(rear, half, 1.0, 1.25)
    b.slab(-half + 0.05, half - 0.05, rear - 0.06, rear + 0.05, 0.3, 0.52, 'black')
    b.plate(front + 0.06, 0.42, 1)
    b.plate(rear - 0.06, 0.75, -1)
    b.both(half - 0.1, half + 0.18, front - 0.5, front - 0.4, 2.2, 2.6, 'black')
    b.axle(3.9, 2.08)
    b.axle(-2.6, 2.08, dual=True)
    return b


BUILDERS = {'semi': semi, 'boxtruck': box_truck, 'tanker': tanker, 'towtruck': tow_truck, 'bus': bus}
