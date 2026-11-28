"""
Reduced copies of the player's cars, for rare supercars in traffic. Reads the
texture-free copies `traffic.mjs` writes and sorts their triangles into the
shared part list by node and material name; the wheels by distance from the axle.
"""
import math

import bpy
from mathutils import Matrix, Vector

from imports import ancestors, assemble, finish, gather, load

# Triangle budgets for (near, far); the four wheels add WHEEL_BUDGET each.
BUDGET = {
    'paint': (15000, 1300), 'black': (4500, 200), 'glass': (1800, 160), 'interior': (1200, 0),
    'headlamp': (1200, 60), 'taillamp': (1000, 60), 'chrome': (300, 0), 'mirror': (60, 0),
}
WHEEL_BUDGET = {'rim': 2000, 'tyre': 900, 'disc': 200}
SKIP = ('steering', 'screen', 'overhead')
WHEELS = ('hub_FL', 'hub_FR', 'hub_RL', 'hub_RR')

# First match wins, on the lower-cased material name.
KEYWORDS = (
    (('glass', 'window', 'windscreen'), 'glass'),
    (('tyre', 'tire'), 'tyre'),
    (('rotor', 'disc', 'disk'), 'disc'),
    (('chrome',), 'chrome'),
    (('int_', 'interior', 'tela', 'seat', 'leather', 'cab1', 'velvet', 'carpet'), 'interior'),
    (('light', 'lamp'), 'headlamp'),
    (('carbon', 'grille', 'grid', 'black', 'badge', 'chassis', 'misc', 'mechan', 'plastic', 'detail'), 'black'),
)


def material_part(name):
    low = name.lower()
    for words, part in KEYWORDS:
        if any(w in low for w in words):
            return part
    return 'paint'


def convert(path):
    """Returns {0: near, 1: far} each as (opaque, glass, centres, radius), plus the wheel."""
    meshes = load(path)
    bpy.context.view_layer.update()
    centres = {}
    for obj in bpy.context.scene.objects:
        name = obj.name
        if name in WHEELS:
            points = [child.matrix_world @ Vector(c) for child in obj.children_recursive if child.type == 'MESH'
                      for c in child.bound_box]
            lo = Vector([min(p[i] for p in points) for i in range(3)])
            hi = Vector([max(p[i] for p in points) for i in range(3)])
            centres[name] = (lo + hi) / 2
    if len(centres) != 4:
        raise RuntimeError(f'{path}: expected four wheels, found {sorted(centres)}')
    forward = (centres['hub_FL'] + centres['hub_FR'] - centres['hub_RL'] - centres['hub_RR']) / 2
    turn = Matrix.Rotation(math.atan2(forward.x, forward.y), 4, 'Z')
    centres = {n: turn @ c for n, c in centres.items()}
    right = max(('hub_RL', 'hub_RR'), key=lambda n: centres[n].x)
    hub = centres[right]

    body_groups, wheel_groups = {}, {}
    for obj in meshes:
        chain = list(ancestors(obj))
        # Calipers hang off the hub, not the spinning wheel: left out.
        if any(n in SKIP for n in chain) or obj.name.split('.')[0] in WHEELS:
            continue
        owner = next((n for n in chain if n in WHEELS), None)
        matrix = turn @ obj.matrix_world
        if owner is None:
            node = next((n for n in chain if n in ('lamps_head', 'lamps_brake', 'mirrors')), None)
            fixed = {'lamps_head': 'headlamp', 'lamps_brake': 'taillamp', 'mirrors': 'paint'}.get(node)
            gather(obj, matrix, body_groups, lambda o, m, fixed=fixed: fixed or material_part(m))
        elif owner == right:
            local = Matrix.Translation(-hub) @ matrix
            gather(obj, local, wheel_groups, lambda o, m: 'all')
    # The wheel's own parts, by how far each triangle is from the axle.
    verts, faces = wheel_groups.pop('all')
    outer = max(math.hypot(v.y, v.z) for v in verts)
    for f in faces:
        mid = sum((verts[i] for i in f), Vector()) / 3
        r = math.hypot(mid.y, mid.z)
        part = 'tyre' if r > outer * 0.78 else 'rim' if abs(mid.x) > 0.04 or r > outer * 0.5 else 'disc'
        out_verts, out_faces = wheel_groups.setdefault(part, ([], []))
        base = len(out_verts)
        out_verts.extend(verts[i] for i in f)
        out_faces.append((base, base + 1, base + 2))
    wheel = assemble(wheel_groups, WHEEL_BUDGET, 0, Vector())
    ordered = [centres[n] for n in sorted(centres)]
    levels = {level: finish(assemble(body_groups, BUDGET, level, Vector()), wheel, ordered, level) for level in (0, 1)}
    return levels, wheel
