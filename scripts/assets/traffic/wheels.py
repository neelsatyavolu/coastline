"""Wheels with the axle along X and the outer face towards +X, radius 1 nominal 0.34."""
import math

from mesh import Mesh, ellipsoid, revolve, tube

R, W = 0.34, 0.23
STYLES = ('multispoke', 'fivespoke', 'steel')


def tyre(segments, rim, far):
    h = W / 2
    if far:
        profile = [(-h, rim), (-h, R - .035), (-h + .035, R), (h - .035, R), (h, R - .035), (h, rim)]
        return revolve(profile, 'tyre', segments)
    profile = [(-h + .02, rim), (-h - .004, rim + .035), (-h, R - .05), (-h + .022, R - .012), (-h + .045, R)]
    for g in (-.045, 0.0, .045):
        profile += [(g - .012, R), (g - .006, R - .009), (g + .006, R - .009), (g + .012, R)]
    profile += [(h - .045, R), (h - .022, R - .012), (h, R - .05), (h + .004, rim + .035), (h - .02, rim)]
    return revolve(profile, 'tyre', segments)


def spoke(m, angle, spread_in, spread_out, r0, r1, face_in, face_out, part):
    """A tapered bar from the hub to the lip."""
    def at(r, a, x):
        return m.vert((x, r * math.cos(a), r * math.sin(a)))

    rows = []
    for i in range(5):
        t = i / 4
        r = r0 + (r1 - r0) * t
        half = (spread_in + (spread_out - spread_in) * t) / 2 / r
        x = face_in + (face_out - face_in) * t - 0.012 * math.sin(math.pi * t)
        rows.append((at(r, angle - half, x - .022), at(r, angle - half * .7, x),
                     at(r, angle + half * .7, x), at(r, angle + half, x - .022)))
    for a, b in zip(rows, rows[1:]):
        for k in range(3):
            m.face((a[k], b[k], b[k + 1], a[k + 1]), part)


def wheel(style, far=False):
    m = Mesh()
    segments = 10 if far else 36
    rim = R * (0.70 if style != 2 else 0.64)
    h = W / 2
    m.add(tyre(segments, rim, far))
    part = ('rim', 'rim', 'white')[style]
    if far:
        m.add(revolve([(h - .03, rim), (h - .012, rim * .45), (h - .015, .001)], part, segments))
        m.add(revolve([(-h + .01, rim), (-h + .01, .001)], 'well', segments))
        return m
    lip = [(h - .02, rim), (h - .008, rim * .985), (h - .02, rim * .93), (h - .035, rim * .90), (-h + .02, rim * .95)]
    m.add(revolve(lip, lambda i: 'well' if i == 3 else ('chrome' if style == 0 and i < 1 else part), segments))
    m.add(revolve([(-h + .01, rim), (-h + .01, .001)], 'well', segments))
    if style == 2:
        dish = [(h - .035, rim * .90), (h - .075, rim * .76), (h - .03, rim * .62), (h - .028, rim * .42)]
        m.add(revolve(dish, 'white', segments))
        m.add(revolve([(h - .028, rim * .42), (h + .002, rim * .30), (h + .012, rim * .12), (h + .014, .001)], 'chrome', segments))
        for i in range(8):
            a = 2 * math.pi * i / 8
            m.add(ellipsoid((h - .048, rim * .70 * math.cos(a), rim * .70 * math.sin(a)), (.012, .024, .024), 'well', 8, 6))
        return m
    m.add(revolve([(-.03, rim * .80), (-.01, rim * .78), (-.005, .05)], 'disc', segments))
    for i in range(10 if style == 0 else 5):
        if style == 0:
            spoke(m, 2 * math.pi * i / 10, .046, .040, .06, rim * .94, h - .008, h - .026, part)
        else:
            for off in (-.13, .13):
                spoke(m, 2 * math.pi * i / 5 + off, .040, .048, .062, rim * .94, h - .006, h - .028, part)
    hub = [(h - .06, .085), (h - .006, .075), (h + .002, .045), (h + .004, .001)]
    m.add(revolve(hub, part, segments // 2))
    m.add(ellipsoid((h + .004, 0, 0), (.008, .026, .026), 'chrome', 10, 6))
    for i in range(5):
        a = 2 * math.pi * i / 5 + 0.6
        m.add(tube([(h - .012, .052 * math.cos(a), .052 * math.sin(a)), (h + .008, .052 * math.cos(a), .052 * math.sin(a))], .009, 'chrome', 6))
    return m
