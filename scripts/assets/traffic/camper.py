"""The living box of a camper, with its bed over the cab."""
from mesh import Mesh, both, decal, ellipsoid, tube
from rears import camper_tail


def module(far):
    """The living box of a camper, with its bed over the cab."""
    m = Mesh()
    n = (16, 9) if far else (44, 26)
    m.add(ellipsoid((0, -1.17, 1.80), (1.09, 1.84, 1.02), 'white', *n, .16))
    m.add(ellipsoid((0, 1.05, 2.40), (1.07, .72, .40), 'white', *n, .3))
    tree = m.bvh()
    for z0, z1, part in ((1.20, 1.29, 'accent'), (1.32, 1.345, 'caliper')):
        stripe = decal(tree, '+x', [(-2.8, z0), (0.4, z0), (0.4, z1), (-2.8, z1)], part, 12, 1, .006)
        m.add(both(stripe))
    windows = [('+x', -2.45, -1.55, 1.72, 2.18), ('+x', -0.75, 0.30, 1.78, 2.22), ('-x', -2.2, -1.2, 1.72, 2.18)]
    for axis, a, b, c, d in windows:
        outer = [(a - .035, c - .035), (b + .035, c - .035), (b + .035, d + .035), (a - .035, d + .035)]
        m.add(decal(tree, axis, outer, 'plastic', 8, 4, .007, .12))
        m.add(decal(tree, axis, [(a, c), (b, c), (b, d), (a, d)], 'glass', 8, 4, .012, .15))
    door = [('-x', -0.55, 0.22, 0.95, 2.45)]
    for axis, a, b, c, d in door:
        for q in ([(a, c), (a + .012, c), (a + .012, d), (a, d)], [(b, c), (b + .012, c), (b + .012, d), (b, d)],
                  [(a, d), (b, d), (b, d + .012), (a, d + .012)]):
            m.add(decal(tree, axis, q, 'seam', 4, 8, .008))
        m.add(ellipsoid((-1.10, b - .12, 1.55), (.018, .06, .03), 'chrome'))
    m.add(decal(tree, '+x', [(.75, 2.30), (1.45, 2.30), (1.45, 2.58), (.75, 2.58)], 'glass', 8, 4, .012, .2))
    m.add(decal(tree, '-x', [(.75, 2.30), (1.45, 2.30), (1.45, 2.58), (.75, 2.58)], 'glass', 8, 4, .012, .2))
    m.add(camper_tail(tree, far))
    m.add(ellipsoid((0, -1.5, 2.85), (.36, .30, .075), 'white', 14, 8, .35))
    m.add(ellipsoid((.35, -.35, 2.85), (.22, .22, .07), 'plastic', 12, 6, .5))
    if not far:
        m.add(tube([(1.125, -2.5, 2.58), (1.125, -.1, 2.58)], .07, 'plastic', 10))
        for x in (.35, .75):
            m.add(tube([(x, -3.04, .85), (x, -3.04, 2.75), (x, -2.88, 2.86)], .017, 'chrome', 6))
        for i in range(7):
            z = 1.0 + i * .27
            m.add(tube([(.35, -3.04, z), (.75, -3.04, z)], .012, 'chrome', 5))
    return m
