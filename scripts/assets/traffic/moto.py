"""A sports tourer with its rider, or (sport=True) a faired sports bike."""
import math

from mesh import Mesh, ellipsoid, revolve, tube
from rider import rider

R = 0.31
AXLES = (0.72, -0.70)


def build(far=False, sport=False):
    m = Mesh()
    glass = Mesh()
    n = (8, 6) if far else (16, 11)
    sides = 5 if far else 10

    def blob(c, r, part, power=1.0, tilt=0.0):
        m.add(ellipsoid(c, r, part, *n, power, tilt))

    def pipe(path, radius, part, both_sides=False):
        t = tube(path, radius, part, sides)
        m.add(t)
        if both_sides:
            m.add(t.mirrored())

    if sport:
        # A full fairing down to a belly pan, a tall tail and a low, short screen.
        blob((0, .50, .66), (.20, .34, .26), 'paint', .7, 0.45)
        blob((0, .12, .38), (.16, .42, .10), 'paint', .6, 0.0)
        blob((0, -.70, .93), (.09, .30, .085), 'paint', .7, -0.35)
        blob((0, -.62, .86), (.12, .18, .05), 'accent', .7, -0.3)
        glass.add(ellipsoid((0, .66, .93), (.12, .05, .08), 'glass', *n, .8, 0.9))
    blob((0, .17, .80), (.17, .30, .14), 'paint', .85, -0.12)
    blob((0, -.30, .76), (.13, .36, .055), 'black', .7, 0.04)
    blob((0, -.66, .82), (.10, .28, .07), 'paint', .75, -0.24)
    blob((0, -.915, .885), (.055, .04, .028), 'taillamp', .7, -0.24)
    for side in (-1, 1):
        blob((side * .135, .42, .60), (.055, .29, .14), 'paint', .85, 0.55)
        blob((side * .12, -.44, .70), (.035, .30, .09), 'black', .6, 0.22)
    pipe([(0, AXLES[0] + .36 * math.cos(a), R + .36 * math.sin(a)) for a in (0.45, 0.9, 1.4, 1.9, 2.35)],
         [.012, .03, .038, .032, .012], 'paint')
    blob((0, .52, .74), (.20, .22, .19), 'paint', .8, 0.35)
    blob((0, .20, .46), (.17, .40, .13), 'paint', .6, 0.05)
    blob((0, .08, .40), (.145, .24, .15), 'rimDark', .55)
    blob((0, .73, .82), (.085, .035, .045), 'headlamp', .7, 0.3)
    if not sport:
        glass.add(ellipsoid((0, .58, 1.01), (.135, .05, .13), 'glass', *n, .8, 0.62))
    pipe([(.095, .72, R), (.095, .55, .72), (.09, .46, .96)], .028, 'chrome', True)
    pipe([(.09, .46, .96), (.20, .41, .98), (.31, .37, .97)], .017, 'black', True)
    pipe([(.31, .37, .97), (.37, .36, .965)], .025, 'tyre', True)
    pipe([(.22, .44, .99), (.36, .46, 1.09)], .008, 'black', True)
    m.add(ellipsoid((.38, .46, 1.10), (.065, .015, .035), 'black', *n, .7))
    m.add(ellipsoid((-.38, .46, 1.10), (.065, .015, .035), 'black', *n, .7))
    pipe([(.10, -.10, .45), (.12, -.70, R)], .030, 'black', True)
    # A dark exhaust with a bright collar and an open tip.
    pipe([(.10, .25, .36), (.17, -.05, .28), (.19, -.45, .33), (.21, -.82, .45)], [.028, .032, .048, .055], 'rimDark')
    pipe([(.2085, -.795, .4425), (.2115, -.84, .4565)], .058, 'rim')
    pipe([(.2117, -.842, .4572), (.2123, -.851, .46)], .051, 'well')
    pipe([(0, .72, .62), (0, .90, .52), (0, .96, .44)], .055, 'paint')
    pipe([(0, -.55, .70), (0, -.98, .62)], .045, 'black')
    for y, w in ((AXLES[0], .12), (AXLES[1], .17)):
        h = w / 2
        profile = [(-h * .5, .215), (-h, .25), (-h * .85, .288), (-h * .4, R), (h * .4, R), (h * .85, .288), (h, .25), (h * .5, .215)]
        m.add(revolve(profile, 'tyre', 12 if far else 32), (0, y, R))
        for ring in ([(-h * .5, .215), (-.02, .195), (.02, .195), (h * .5, .215)],
                     [(h * .5, .215), (.021, .185)], [(-.021, .185), (-h * .5, .215)]):
            m.add(revolve(ring, 'rimDark', 12 if far else 32), (0, y, R))
        if far:
            continue
        for i in range(6):
            a = 2 * math.pi * i / 6
            pipe([(0, y, R), (0, y + .2 * math.cos(a), R + .2 * math.sin(a))], .013, 'rimDark')
        m.add(revolve([(.05, .14), (.05, .07)], 'disc', 24), (0, y, R))
        m.add(revolve([(-.05, .07), (-.05, .14)], 'disc', 24), (0, y, R))
    m.add(rider(far))
    plate_y, z, x = -1.005, .62, .09
    ids = [m.vert(p) for p in ((-x, plate_y, z - .055), (x, plate_y, z - .055), (x, plate_y, z + .055), (-x, plate_y, z + .055))]
    m.face(ids, 'plate', [(0, 1), (1, 1), (1, 0), (0, 0)])
    return m, glass
