"""
Blender entry point: `blender -b -P build.py -- <raw dir> <out dir>`.
Writes triangle soups (position, normal, uv, occlusion, part) plus a manifest.
"""
import json
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from mathutils import Matrix, Vector  # noqa: E402

import heavy  # noqa: E402
import imports  # noqa: E402
import moto  # noqa: E402
import supercar  # noqa: E402
from cars import Car  # noqa: E402
from mesh import PARTS, PART, Mesh, Occlusion, corners  # noqa: E402
from specs import CARS  # noqa: E402
from wheels import R as WHEEL_R, STYLES, wheel  # noqa: E402

SOFT = {PART[n] for n in ('interior', 'leather', 'cloth', 'skin')}
CLEAR = {PART['glass']}

raw_dir, out_dir, supercars = (sys.argv[sys.argv.index('--') + 1:] + [''])[:3]
os.makedirs(out_dir, exist_ok=True)


def placed(wheel_mesh, centres, scale):
    """Four copies of a right-hand wheel, the left pair turned about."""
    m = Mesh()
    for c in centres:
        flip = c[0] < 0
        copy = Mesh()
        copy.verts = [Vector((-v.x if flip else v.x, -v.y if flip else v.y, v.z)) * scale + Vector(c) for v in wheel_mesh.verts]
        copy.faces = wheel_mesh.faces
        m.add(copy)
    return m


def pack(mesh, occlusion, crease, two_sided=False):
    data = bytearray()
    count = 0
    for tri in corners(mesh, crease):
        for p, n, uv, part in tri:
            ao = 1.0 if part in CLEAR else occlusion.at(p, n)
            if two_sided and part not in CLEAR:
                ao = max(ao, occlusion.at(p, -n))
            if part in SOFT:
                ao = max(ao, 0.45)
            # To glTF axes: +Y up, -Z forward.
            data += struct.pack('<10f', p.x, p.z, -p.y, n.x, n.z, -n.y, uv[0], uv[1], ao, part)
            count += 1
    return data, count


def write(name, groups):
    layout = []
    blob = bytearray()
    for group, (data, count) in groups.items():
        layout.append({'name': group, 'offset': len(blob), 'count': count})
        blob += data
    with open(os.path.join(out_dir, f'{name}.bin'), 'wb') as handle:
        handle.write(blob)
    print(f'{name}: ' + ', '.join(f"{g['name']} {g['count'] // 3} tris" for g in layout), flush=True)
    return layout


def bounds(mesh):
    used = {i for f, _, _ in mesh.faces for i in f}
    pts = [mesh.verts[i] for i in used]
    return [max(p[a] for p in pts) - min(p[a] for p in pts) for a in range(3)]


def entry(name, whole, centres, radius, style, layout):
    width, length, _ = bounds(whole)
    return {
        'name': name, 'layout': layout, 'style': style, 'radius': radius,
        'wheels': [[c[0], c[2], -c[1]] for c in centres],
        'length': length, 'width': width, 'height': max(v.z for v in whole.verts),
    }


manifest = {'parts': PARTS, 'vehicles': [], 'wheels': []}

for index, style in enumerate(STYLES):
    mesh = wheel(index)
    layout = write(f'wheel-{style}', {'near': pack(mesh, Occlusion(mesh, 20, 0.2, False), 38)})
    manifest['wheels'].append({'name': style, 'layout': layout, 'radius': WHEEL_R})

for spec in CARS:
    near_car = Car(spec, False)
    opaque, glass, solid = near_car.build()
    far_car = Car(spec, True)
    far_opaque, far_glass, _ = far_car.build()
    centres = near_car.wheel_centres()
    radius, _, style = spec['wheel']
    wheels = placed(wheel(style), centres, radius / WHEEL_R)
    whole = Mesh().add(opaque).add(glass).add(wheels)
    far = Mesh().add(far_opaque).add(far_glass).add(placed(wheel(style, True), centres, radius / WHEEL_R))
    layout = write(spec['name'], {
        'near': pack(opaque, Occlusion(Mesh().add(solid).add(glass).add(wheels)), 40),
        'glass': pack(glass, Occlusion(solid, 1), 50),
        'far': pack(far, Occlusion(Mesh().add(far_car.shell).add(placed(wheel(style, True), centres, radius / WHEEL_R)), 12), 46),
    })
    manifest['vehicles'].append(entry(spec['name'], whole, centres, radius, STYLES[style], layout))

for name, sport in (('motorcycle', False), ('sportbike', True)):
    body, glass = moto.build(False, sport)
    far_body, far_glass = moto.build(True, sport)
    far = Mesh().add(far_body).add(far_glass)
    layout = write(name, {
        'near': pack(body, Occlusion(body, 24, 0.5), 48),
        'glass': pack(glass, Occlusion(body, 1), 55),
        'far': pack(far, Occlusion(far, 10, 0.5), 50),
    })
    manifest['vehicles'].append(entry(name, body, [], moto.R, None, layout))

STEEL = STYLES.index('steel')
for name, make in heavy.BUILDERS.items():
    near_build, far_build = make(False), make(True)
    scale = heavy.R / WHEEL_R
    wheels = placed(wheel(STEEL), near_build.wheels, scale)
    far_wheels = placed(wheel(STEEL, True), near_build.wheels, scale)
    whole = Mesh().add(near_build.m).add(near_build.glass).add(wheels)
    far = Mesh().add(far_build.m).add(far_build.glass).add(far_wheels)
    layout = write(name, {
        'near': pack(near_build.m, Occlusion(Mesh().add(near_build.m).add(wheels), 16, 0.9), 40),
        'glass': pack(near_build.glass, Occlusion(near_build.m, 1), 50),
        'far': pack(far, Occlusion(far, 8, 0.9), 46),
    })
    manifest['vehicles'].append(entry(name, whole, near_build.wheels, heavy.R, 'steel', layout))

for name in filter(None, supercars.split(',')):
    levels, rim = supercar.convert(os.path.join(raw_dir, 'supercars', f'{name}.glb'))
    opaque, glass, centres, radius = levels[0]
    far_opaque, far_glass, _, _ = levels[1]
    wheels = placed(rim, centres, 1.0)
    whole = Mesh().add(opaque).add(glass).add(wheels)
    far = Mesh().add(far_opaque).add(far_glass).add(placed(wheel(1, True), centres, radius / WHEEL_R))
    wheel_layout = write(f'wheel-{name}', {'near': pack(rim, Occlusion(rim, 20, 0.2, False), 40)})
    manifest['wheels'].append({'name': name, 'layout': wheel_layout, 'radius': radius})
    layout = write(name, {
        'near': pack(opaque, Occlusion(whole), 45, True),
        'glass': pack(glass, Occlusion(whole, 1), 55),
        'far': pack(far, Occlusion(far, 12), 50, True),
    })
    manifest['vehicles'].append(entry(name, whole, centres, radius, name, layout))

for name, file, kind in (('coupe', 'ferrari.glb', 'ferrari'), ('concept', 'CarConcept.glb', 'concept')):
    levels, rim = imports.convert(os.path.join(raw_dir, file), kind)
    opaque, glass, centres, radius = levels[0]
    far_opaque, far_glass, _, _ = levels[1]
    wheels = placed(rim, centres, 1.0)
    whole = Mesh().add(opaque).add(glass).add(wheels)
    far_wheel = wheel(1, True)
    far = Mesh().add(far_opaque).add(far_glass).add(placed(far_wheel, centres, radius / WHEEL_R))
    wheel_layout = write(f'wheel-{name}', {'near': pack(rim, Occlusion(rim, 20, 0.2, False), 40)})
    manifest['wheels'].append({'name': name, 'layout': wheel_layout, 'radius': radius})
    layout = write(name, {
        'near': pack(opaque, Occlusion(whole), 45, True),
        'glass': pack(glass, Occlusion(whole, 1), 55),
        'far': pack(far, Occlusion(far, 12), 50, True),
    })
    manifest['vehicles'].append(entry(name, whole, centres, radius, name, layout))

with open(os.path.join(out_dir, 'manifest.json'), 'w') as handle:
    json.dump(manifest, handle)
