"""Reduces the two downloaded cars to the shared part list at game-ready detail."""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from mesh import Mesh, PART, newell
from rears import concept_tail

FERRARI_PARTS = {
    'body': 'paint', 'trim': 'leather', 'lights_red': 'taillamp', 'plastic_gray': 'plastic', 'metal': 'rimDark',
    'lights': 'headlamp', 'leds': 'drl', 'leather': 'leather', 'interior_light': 'interior', 'grills': 'black',
    'glass': 'glass', 'chrome': 'chrome', 'carpet': 'interior', 'carbon_fibre_trim': 'black',
    'carbon fibre': 'black', 'brakes': 'taillamp', 'interior_dark': 'interior', 'wipers': 'black',
    'steering_carbon': 'black', 'steering_leather': 'interior', 'steering_column': 'interior',
}
FERRARI_WHEEL = {'wheel': 'rim', 'tire': 'tyre', 'rim': 'rim', 'centre': 'black', 'brake': 'disc', 'nuts': 'black'}
# Triangle budgets for (near, far).
FERRARI_BUDGET = {
    'paint': (13000, 1100), 'interior': (3600, 60), 'leather': (1800, 80), 'chrome': (2000, 40),
    'plastic': (1300, 60), 'taillamp': (900, 80), 'black': (2600, 120), 'glass': (1600, 160),
    'rimDark': (500, 0), 'headlamp': (350, 40), 'drl': (250, 20),
}

CONCEPT_MATERIALS = {
    'Paint 1': 'paint', 'Paint 2': 'black', 'Glass': 'glass', 'Interior 1': 'interior', 'Interior 2': 'leather',
    'Interior 3': 'leather', 'Panel Sides': 'interior', 'Floormat': 'well', 'Hardware': 'chrome', 'Dashboard': 'interior',
    'License': 'plate', 'Signallight': 'amber', 'Brakelight': 'taillamp', 'Headlight': 'headlamp', 'Mirror': 'mirror',
    'Brake': 'caliper', 'Disc': 'disc', 'Tireside': 'tyre', 'Tiretread': 'tyre', 'Rim1': 'rim', 'Rim2': 'rimDark',
    'Mechanical': 'well',
}
CONCEPT_SKIP = ('Engine', 'InteriorCage', 'InteriorPedal', 'InteriorSteeringCylinder', 'InteriorSteeringBase',
                'InteriorSteeringEmblem', 'InteriorFloormats', 'Axles', 'BodyHoodInterior', 'BodyHoodUnder')
CONCEPT_BUDGET = {
    'paint': (15000, 1100), 'black': (6000, 0), 'glass': (1800, 140), 'interior': (2600, 0), 'leather': (2200, 0),
    'well': (700, 0), 'chrome': (500, 0), 'amber': (200, 0), 'taillamp': (900, 60), 'headlamp': (900, 50),
    'mirror': (200, 0), 'plate': (60, 0),
}
WHEEL_BUDGET = {'rim': 2600, 'rimDark': 1300, 'tyre': 1300, 'disc': 220, 'black': 150, 'caliper': 150}


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.context.scene.objects if o.type == 'MESH']


def ancestors(obj):
    while obj is not None:
        yield obj.name.split('.')[0]
        obj = obj.parent


def gather(obj, matrix, out, part_for):
    """Appends the object's triangles to out[part] = (verts, faces)."""
    data = obj.data
    data.calc_loop_triangles()
    flip = matrix.determinant() < 0
    for tri in data.loop_triangles:
        material = data.materials[tri.material_index] if data.materials else None
        part = part_for(obj, material.name if material else '')
        if part is None:
            continue
        verts, faces = out.setdefault(part, ([], []))
        base = len(verts)
        points = [matrix @ data.vertices[i].co for i in tri.vertices]
        verts.extend(points[::-1] if flip else points)
        faces.append((base, base + 1, base + 2))


def single(verts, faces):
    """Drops back-to-back copies, which would otherwise collapse into holes."""
    seen = set()
    kept = []
    for f in faces:
        key = tuple(sorted(tuple(round(c, 4) for c in verts[i]) for i in f))
        if key not in seen:
            seen.add(key)
            kept.append(f)
    return kept


def reduce(verts, faces, target):
    """Welds then collapses a triangle soup to about `target` triangles."""
    faces = single(verts, faces)
    data = bpy.data.meshes.new('reduce')
    data.from_pydata(verts, [], faces)
    obj = bpy.data.objects.new('reduce', data)
    bpy.context.scene.collection.objects.link(obj)
    weld = obj.modifiers.new('weld', 'WELD')
    weld.merge_threshold = 0.0006
    graph = bpy.context.evaluated_depsgraph_get()
    count = len(obj.evaluated_get(graph).data.polygons)
    if count > target:
        collapse = obj.modifiers.new('collapse', 'DECIMATE')
        collapse.ratio = target / count
        collapse.use_collapse_triangulate = True
        graph = bpy.context.evaluated_depsgraph_get()
    result = obj.evaluated_get(graph).to_mesh()
    shell = bmesh.new()
    shell.from_mesh(result)
    bmesh.ops.recalc_face_normals(shell, faces=shell.faces)
    obj.evaluated_get(graph).to_mesh_clear()
    result = bpy.data.meshes.new('oriented')
    shell.to_mesh(result)
    shell.free()
    points = [v.co.copy() for v in result.vertices]
    polygons = [tuple(p.vertices) for p in result.polygons]
    bpy.data.objects.remove(obj)
    return points, polygons


def assemble(groups, budget, level, shift):
    m = Mesh()
    for part, (verts, faces) in groups.items():
        target = budget.get(part, (400, 0))[level] if isinstance(budget.get(part, (0, 0)), tuple) else budget[part]
        if target <= 0:
            continue
        points, polygons = reduce(verts, faces, target)
        base = len(m.verts)
        m.verts.extend(p + shift for p in points)
        uvs = None
        if part == 'plate':
            xs = [p.x for p in points]
            zs = [p.z for p in points]
            sx, sz = max(xs) - min(xs) or 1, max(zs) - min(zs) or 1
        for f in polygons:
            if part == 'plate':
                centre_y = sum(points[i].y for i in f) / len(f)
                uvs = [((points[i].x - min(xs)) / sx, 1 - (points[i].z - min(zs)) / sz) for i in f]
                if centre_y > 0:
                    uvs = [(1 - u, v) for u, v in uvs]
            m.face(tuple(i + base for i in f), part, uvs)
    return m


def dark_roof(body):
    """Turns the flat glazed roof, which mirrors the whole sky as white, into a dark panel."""
    def part(face):
        indices, kind, _ = face
        if kind != PART['glass']:
            return kind
        up = newell([body.verts[i] for i in indices]).normalized().z
        return PART['well'] if abs(up) > 0.9 else kind

    body.faces = [(face[0], part(face), face[2]) for face in body.faces]
    return body


def finish(body, wheel, centres, level):
    """Splits glass from the body and puts the wheels' axle height at their radius."""
    low = min(v.z for v in wheel.verts)
    radius = -low
    ys = [c.y for c in centres]
    middle = (max(ys) + min(ys)) / 2
    height = sum(c.z for c in centres) / len(centres)
    shift = Vector((0, -middle, radius - height))
    body.verts = [v + shift for v in body.verts]
    placed = [tuple(c + shift) for c in centres]
    opaque = body.only(lambda p: p != PART['glass'])
    glass = body.only(lambda p: p == PART['glass'])
    return opaque, glass, placed, radius


def convert(path, kind):
    """Returns {0: near, 1: far} each as (opaque, glass), plus the wheel and its placement."""
    meshes = load(path)
    bpy.context.view_layer.update()
    centres = {}
    for obj in bpy.context.scene.objects:
        name = obj.name.split('.')[0]
        if (kind == 'ferrari' and name in ('wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr')) or \
           (kind == 'concept' and name in ('WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR')):
            boxes = []
            for child in [obj, *obj.children_recursive]:
                if child.type == 'MESH':
                    boxes += [child.matrix_world @ Vector(c) for c in child.bound_box]
            lo = Vector([min(p[i] for p in boxes) for i in range(3)])
            hi = Vector([max(p[i] for p in boxes) for i in range(3)])
            centres[name] = (lo + hi) / 2
    if len(centres) != 4:
        raise RuntimeError(f'{kind}: expected four wheels, found {sorted(centres)}')
    front = [c for n, c in centres.items() if n.endswith(('fl', 'fr')) or 'Front' in n]
    rear = [c for n, c in centres.items() if n.endswith(('rl', 'rr')) or 'Rear' in n]
    forward = (sum(front, Vector()) - sum(rear, Vector())) / 2
    turn = Matrix.Rotation(math.atan2(forward.x, forward.y), 4, 'Z')
    centres = {n: turn @ c for n, c in centres.items()}
    # The rear wheel on the +X side lends its mesh to all four corners: the
    # concept car ships with its front wheels turned.
    rears = [n for n in centres if n.endswith(('rl', 'rr')) or n.startswith('WheelRear')]
    right_name = max(rears, key=lambda n: centres[n].x)

    body_groups, wheel_groups = {}, {}
    for obj in meshes:
        chain = list(ancestors(obj))
        wheel_owner = next((n for n in chain if n in centres), None)
        name = obj.name.split('.')[0]
        if kind == 'concept':
            if any(n.startswith(CONCEPT_SKIP) for n in chain):
                continue

            def part_for(o, material):
                for key, part in CONCEPT_MATERIALS.items():
                    if material.startswith(key):
                        return part
                return 'black'
        else:
            def part_for(o, material, wheel=wheel_owner is not None, name=name):
                if wheel:
                    return FERRARI_WHEEL.get(name.split('_')[0])
                return FERRARI_PARTS.get(name)
        matrix = turn @ obj.matrix_world
        if wheel_owner is None:
            gather(obj, matrix, body_groups, part_for)
        elif wheel_owner == right_name:
            gather(obj, Matrix.Translation(-centres[right_name]) @ matrix, wheel_groups, part_for)
    wheel = assemble(wheel_groups, WHEEL_BUDGET, 0, Vector())
    budget = FERRARI_BUDGET if kind == 'ferrari' else CONCEPT_BUDGET
    levels = {}
    ordered = [centres[n] for n in sorted(centres)]
    for level in (0, 1):
        body = assemble(body_groups, budget, level, Vector())
        if kind == 'concept':
            body = dark_roof(body)
        if kind == 'concept' and level == 0:
            # Its tail ships as one smooth surface; give it something to read.
            body.add(concept_tail(body.only(lambda p: p != PART['glass']).bvh()))
        levels[level] = finish(body, wheel, ordered, level)
    return levels, wheel
