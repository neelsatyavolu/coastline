"""
Tail ends of the van and the camper: the faces a driver sits behind longest, so
glazing, lamps, hinges and shut lines are modelled rather than painted flat.
"""
import math

from mathutils import Vector

from mesh import Mesh, both, decal, ellipsoid, tube


def back_of(tree, x, z):
    """The rearmost point of the surfaces in `tree` at (x, z), or None."""
    return tree.ray_cast(Vector((x, -8, z)), Vector((0, 1, 0)))[0]


def panel(tree, x0, x1, z0, z1, part, lift, round_=0.0):
    return decal(tree, '-y', [(x0, z0), (x1, z0), (x1, z1), (x0, z1)], part, 8, 6, lift, round_)


def framed_window(tree, x0, x1, z0, z1, round_=0.14):
    """Glass inside a rubber seal inside a pressed surround."""
    m = Mesh()
    for grow, part, lift in ((.045, 'seam', .007), (.032, 'plastic', .012), (.0, 'chrome', .016), (-.006, 'black', .019),
                             (-.026, 'glass', .022)):
        m.add(panel(tree, x0 - grow, x1 + grow, z0 - grow, z1 + grow, part, lift, round_))
    return m


def line(tree, a, b, width=.007, part='seam', lift=.006):
    """A shut line between two points given as (x, z)."""
    (x0, z0), (x1, z1) = a, b
    if abs(x1 - x0) < abs(z1 - z0):
        quad = [(x0 - width / 2, z0), (x0 + width / 2, z0), (x1 + width / 2, z1), (x1 - width / 2, z1)]
        return decal(tree, '-y', quad, part, 1, 14, lift)
    quad = [(x0, z0 - width / 2), (x1, z1 - width / 2), (x1, z1 + width / 2), (x0, z0 + width / 2)]
    return decal(tree, '-y', quad, part, 14, 1, lift)


def fitting(tree, x, z, radii, part, proud=.0, power=.45):
    """A small solid part seated on the tail."""
    hit = back_of(tree, x, z)
    if hit is None:
        return Mesh()
    return ellipsoid(hit + Vector((0, -proud, 0)), radii, part, 10, 6, power)


def lamp_cluster(tree, x, z0, z1, half):
    """A tall housing with bevelled lenses standing out of it: brake, indicator, reversing."""
    m = Mesh()
    middle = (z0 + z1) / 2
    surface = [back_of(tree, x, z0 + (z1 - z0) * t) for t in (.05, .5, .95)]
    ys = [p.y for p in surface if p is not None]
    if not ys:
        return m
    y = min(ys)
    m.add(ellipsoid((x, y, middle), (half + .016, .045, (z1 - z0) / 2 + .016), 'black', 14, 10, .28))
    for low, high, part in ((.0, .34, 'taillamp'), (.36, .55, 'amber'), (.57, .68, 'mirror'), (.70, 1.0, 'taillamp')):
        a, b = z0 + (z1 - z0) * low, z0 + (z1 - z0) * high
        m.add(ellipsoid((x, y - .033, (a + b) / 2), (half, .032, (b - a) / 2), part, 12, 6, .35))
    return m


def bumper(y, z, half):
    """A textured step bumper with ribbed tread and end caps."""
    m = Mesh()
    m.add(ellipsoid((0, y, z), (half, .13, .085), 'plastic', 20, 8, .22))
    for i in range(5):
        m.add(ellipsoid((0, y - .105 + i * .028, z + .084), (.46, .006, .005), 'black', 8, 3, .3))
    for side in (-1, 1):
        m.add(ellipsoid((side * (half - .13), y - .115, z), (.075, .022, .032), 'taillamp', 12, 8, .4))
    return m


def mud_flaps(x, y):
    flap = ellipsoid((x, y, .30), (.15, .012, .19), 'plastic', 8, 6, .18)
    flap.add(ellipsoid((x, y - .014, .20), (.11, .004, .012), 'chrome', 10, 4, .3))
    return both(flap)


def van_tail(tree, spec, top, belt, flap_y):
    """Twin rear doors with glazed uppers."""
    m = Mesh()
    sill = belt - .56
    pane = both(framed_window(tree, .085, .66, belt + .36, top - .02))
    m.add(pane)
    m.add(line(tree, (0, sill), (0, top + .10), .012))
    for x in (-.755, .755):
        m.add(line(tree, (x, sill), (x, top + .08), .008))
    m.add(line(tree, (-.755, top + .08), (.755, top + .08)))
    m.add(line(tree, (-.755, sill), (.755, sill), .01))
    # Pressed swage lines below the glass.
    for z in (belt + .22, belt - .30):
        m.add(both(line(tree, (.07, z), (.69, z), .014, 'paint', .014)))
        m.add(both(line(tree, (.07, z - .012), (.69, z - .012), .006)))
    for z in (sill + .14, belt + .20, top - .08):
        m.add(both(fitting(tree, .765, z, (.020, .028, .065), 'black', .012)))
    m.add(fitting(tree, .13, belt + .09, (.095, .022, .048), 'black', .004, .35))
    m.add(fitting(tree, .13, belt + .092, (.068, .016, .016), 'chrome', .028, .5))
    m.add(fitting(tree, -.12, belt + .09, (.022, .010, .022), 'chrome', .006, 1.0))
    m.add(fitting(tree, -.50, belt - .17, (.075, .008, .017), 'chrome', .008, .5))
    # High-level brake lamp over the doors.
    m.add(fitting(tree, 0, top + .13, (.14, .024, .022), 'black', .006, .35))
    m.add(fitting(tree, 0, top + .13, (.115, .022, .014), 'taillamp', .022, .35))
    x0, x1, z0, z1 = spec['lamp_rear']
    m.add(both(lamp_cluster(tree, (x0 + x1) / 2 - .035, z0 - .05, z1 + .12, .058)))
    tail = spec['body'][0][0]
    m.add(bumper(tail - .035, spec['body'][0][2] + .045, .99))
    m.add(mud_flaps(spec['track'] / 2, flap_y))
    return m


def spare_wheel(x, y, z):
    """A mounted spare: tyre, pressed steel face, hub and nuts."""
    m = Mesh()
    # Two segments of overlap hide the seam where the tube closes.
    ring = [(x + .255 * math.cos(a), y, z + .255 * math.sin(a)) for a in (2 * math.pi * i / 20 for i in range(23))]
    m.add(tube(ring, .095, 'tyre', 8, False))
    m.add(ellipsoid((x, y - .02, z), (.19, .05, .19), 'rim', 24, 8, .75))
    m.add(ellipsoid((x, y - .066, z), (.075, .026, .075), 'rimDark', 16, 8, .7))
    m.add(ellipsoid((x, y - .092, z), (.032, .018, .032), 'chrome', 10, 6))
    for i in range(6):
        a = 2 * math.pi * i / 6 + .3
        m.add(ellipsoid((x + .128 * math.cos(a), y - .064, z + .128 * math.sin(a)), (.034, .012, .034), 'well', 10, 6))
    m.add(tube([(x, y + .12, z), (x, y, z)], .05, 'black', 8))
    return m


def camper_tail(tree, far):
    """Window, lockers, lamp clusters, spare and bumper on the living box."""
    m = Mesh()
    if far:
        m.add(framed_window(tree, -.52, .26, 1.82, 2.30))
        m.add(both(panel(tree, .78, .95, 1.0, 1.46, 'taillamp', .02, .1)))
        return m
    m.add(framed_window(tree, -.56, .24, 1.83, 2.34, .2))
    m.add(line(tree, (-.16, 1.83), (-.16, 2.34), .02, 'black', .026))
    # Moulded joins, a storage locker and the corner trims.
    for z in (1.64, 2.54):
        m.add(line(tree, (-.96, z), (.96, z), .009))
    m.add(line(tree, (-.95, 1.575), (.95, 1.575), .05, 'accent', .008))
    for x in (-.985, .985):
        m.add(line(tree, (x, .98), (x, 2.55), .028, 'chrome', .009))
    for a, b in (((-.04, 1.0), (.30, 1.0)), ((-.04, 1.46), (.30, 1.46)), ((-.04, 1.0), (-.04, 1.46)), ((.30, 1.0), (.30, 1.46))):
        m.add(line(tree, a, b))
    m.add(fitting(tree, .24, 1.23, (.022, .018, .055), 'black', .006))
    for z in (1.08, 1.38):
        m.add(fitting(tree, -.025, z, (.02, .016, .035), 'chrome', .004))
    m.add(both(lamp_cluster(tree, .85, .96, 1.50, .062)))
    for x in (-.82, 0, .82):
        m.add(fitting(tree, x, 2.62, (.06, .022, .022), 'black', .004, .35))
        m.add(fitting(tree, x, 2.62, (.045, .02, .014), 'taillamp', .018, .35))
    hit = back_of(tree, -.52, 1.25)
    if hit is not None:
        m.add(spare_wheel(-.52, hit.y - .085, 1.25))
    return m


def concept_tail(tree):
    """Lamp band, number plate recess, diffuser and exhausts for the concept coupe."""
    m = Mesh()
    centre = back_of(tree, .0, .62)
    if centre is None:
        return m
    # Everything is placed relative to the width and height actually found.
    probes = [x / 20 for x in range(0, 24) if back_of(tree, x / 20, .62) is not None]
    half = max(probes)
    for grow, part, lift in ((.02, 'black', .008), (.0, 'taillamp', .016)):
        z0, z1 = .685 - grow, .715 + grow
        m.add(both(panel(tree, .26 - grow, half * .86 + grow, z0, z1, part, lift, .1)))
    m.add(panel(tree, -.28, .28, .675, .725, 'black', .014, .1))
    m.add(panel(tree, -.22, .22, .47, .64, 'seam', .008, .15))
    m.add(panel(tree, -.20, .20, .49, .62, 'black', .014, .12))
    plate = back_of(tree, 0, .555)
    if plate is not None:
        y = plate.y - .028
        ids = [m.vert(p) for p in ((-.15, y, .49), (.15, y, .49), (.15, y, .62), (-.15, y, .62))]
        m.face(ids, 'plate', [(0, 1), (1, 1), (1, 0), (0, 0)])
    m.add(panel(tree, -half * .84, half * .84, .27, .43, 'plastic', .012, .2))
    for x in (-.36, -.12, .12, .36):
        m.add(panel(tree, x - .009, x + .009, .27, .41, 'black', .024))
    for side in (-1, 1):
        hit = back_of(tree, side * .55, .40)
        if hit is None:
            continue
        m.add(ellipsoid(hit + Vector((0, -.012, 0)), (.085, .03, .05), 'chrome', 14, 8, .6))
        m.add(ellipsoid(hit + Vector((0, -.036, 0)), (.062, .012, .032), 'well', 12, 6, .6))
    return m
