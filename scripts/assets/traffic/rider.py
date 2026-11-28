"""The motorcyclist: shaped helmet, two-tone jacket, gloves and boots."""
from mathutils import Vector

from mesh import Mesh, ellipsoid, tube


def rider(far):
    """Crouched slightly over the tank."""
    m = Mesh()
    n = (8, 6) if far else (16, 11)
    sides = 5 if far else 10

    def blob(c, r, part, power=1.0, tilt=0.0):
        m.add(ellipsoid(c, r, part, *n, power, tilt))

    def pipe(path, radius, part, both_sides=True):
        t = tube(path, radius, part, sides)
        m.add(t)
        if both_sides:
            m.add(t.mirrored())

    hip = Vector((0, -.30, .86))
    chest = Vector((0, .05, 1.20))
    pipe([hip, hip.lerp(chest, .55), chest], [.125, .14, .13], 'cloth', False)
    # Shoulders wider than the waist, in the paint's colour.
    blob((0, .10, 1.265), (.205, .135, .105), 'paint', .75, 0.62)
    blob((0, -.015, 1.19), (.105, .17, .085), 'cloth', .8, 0.75)
    # Helmet: shell, crest stripe, wrap-round visor, chin guard and tail lip.
    blob((0, .215, 1.455), (.125, .150, .125), 'white', .92)
    blob((0, .215, 1.462), (.034, .154, .124), 'paint', .92)
    blob((0, .262, 1.452), (.128, .112, .052), 'black', .8)
    blob((0, .285, 1.385), (.095, .095, .045), 'black', .7)
    blob((0, .085, 1.408), (.085, .055, .020), 'black', .6, 0.35)
    blob((0, .185, 1.355), (.068, .075, .045), 'plastic')
    pipe([(.185, .08, 1.28), (.27, .22, 1.08), (.30, .36, .995)], [.062, .047, .035], 'cloth')
    for x in (.31, -.31):
        blob((x, .385, .99), (.045, .058, .038), 'plastic', .7)
    # Trousers, with sliders at the knees and heeled boots.
    pipe([(.105, -.31, .845), (.215, .09, .745), (.19, -.06, .45)], [.092, .068, .05], 'plastic')
    for x in (.262, -.262):
        blob((x, .085, .74), (.026, .07, .055), 'plastic', .7)
    for x in (.19, -.19):
        blob((x, -.055, .435), (.062, .068, .105), 'black', .55)
        blob((x, -.015, .352), (.058, .13, .035), 'black', .45)
        blob((x, -.015, .316), (.060, .132, .010), 'plastic', .4)
    if far:
        return m
    # Back protector hump, reflective band and belt.
    blob((0, -.01, 1.285), (.075, .15, .045), 'paint', .8, 0.72)
    pipe([(-.12, -.10, 1.145), (0, -.145, 1.16), (.12, -.10, 1.145)], .014, 'mirror', False)
    pipe([(-.12, -.34, .955), (0, -.385, .965), (.12, -.34, .955)], .016, 'plastic', False)
    # Indicators on stalks beside the number plate.
    pipe([(.02, -.95, .74), (.15, -.97, .72)], .009, 'black')
    for x in (.165, -.165):
        blob((x, -.975, .718), (.028, .02, .018), 'amber', .7)
    return m
