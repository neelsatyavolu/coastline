"""Renders Poly Haven plant models into alpha-cut cards for the foliage atlas.

Each card is the plant's own colour map, shaded by depth and height so that
clumps keep their volume once flattened.

Run after `node scripts/assets/vegetation.mjs`:
    blender -b -P scripts/assets/render-foliage.py
"""
import math
import os

import bpy
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RAW = os.path.join(ROOT, "assets-raw", "vegetation")
CELLS = os.path.join(RAW, "cards")
SIZE = 512

# name, source asset, object name prefixes, view, copies, spread
# view: "front", "top" or "tilt" (35 degrees from above).
CARDS = [
    ("grassA", "grass_medium_01", ("grass_medium_01_large_b", "grass_medium_01_mid_a"), "front", 3, 0.55),
    ("grassB", "grass_medium_01", ("grass_medium_01_tall",), "front", 3, 0.45),
    ("grassDry", "grass_medium_02", ("grass_medium_02_c", "grass_medium_02_d", "grass_medium_02_e"), "front", 3, 0.5),
    ("brush", "shrub_02", ("shrub_02",), "front", 3, 0.16),
    ("sage", "wild_rooibos_bush", ("wild_rooibos_bush_a", "wild_rooibos_bush_b", "wild_rooibos_bush_c"), "front", 4, 0.45),
    ("toyon", "searsia_lucida", ("searsia_lucida_e", "searsia_lucida_f"), "front", 3, 0.4),
    ("fern", "fern_02", ("fern_02",), "tilt", 2, 0.35),
    ("ursinia", "flower_ursinia", ("flower_ursinia_a", "flower_ursinia_b", "flower_ursinia_c"), "tilt", 2, 0.55),
    ("periwinkle", "periwinkle_plant", ("periwinkle_plant",), "front", 2, 0.5),
    ("shrubLow", "shrub_04", ("shrub_04",), "front", 3, 0.2),
    ("pineClump", "pine_sapling_small", ("pine_sapling_small_a",), "top", 1, 0.0),
    ("firSpray", "fir_sapling", ("fir_sapling_a",), "top", 2, 0.25),
    ("oakClump", "searsia_lucida", ("searsia_lucida_a",), "top", 2, 0.22),
    ("oakSide", "searsia_lucida", ("searsia_lucida_b", "searsia_lucida_c"), "front", 2, 0.35),
]


def alpha_file(asset_dir, material_name):
    names = ["alpha.png", "opacity.png"]
    if "twig" in material_name:
        names = ["twigs_alpha.png", "twig_alpha.png"] + names
    elif "sapling" in material_name:
        return None
    for name in names:
        path = os.path.join(asset_dir, name)
        if os.path.exists(path):
            return path
    return None


def diffuse_of(material):
    images = [n.image for n in material.node_tree.nodes if n.type == "TEX_IMAGE" and n.image]
    for image in images:
        if "diff" in (image.name + image.filepath).lower():
            return image
    return images[0] if images else None


def ramp(nodes, links, source, low, high, out_low, out_high):
    node = nodes.new("ShaderNodeMapRange")
    node.inputs["From Min"].default_value = low
    node.inputs["From Max"].default_value = high
    node.inputs["To Min"].default_value = out_low
    node.inputs["To Max"].default_value = out_high
    links.new(source, node.inputs["Value"])
    return node.outputs["Result"]


def shade(material, asset_dir, low, high, view):
    """Emission of colour x depth shade x height shade, cut out by the leaf alpha."""
    diffuse = diffuse_of(material)
    if diffuse is None:
        return
    tree = material.node_tree
    nodes, links = tree.nodes, tree.links
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    colour = nodes.new("ShaderNodeTexImage")
    colour.image = diffuse
    geometry = nodes.new("ShaderNodeNewGeometry")
    split = nodes.new("ShaderNodeSeparateXYZ")
    links.new(geometry.outputs["Position"], split.inputs[0])
    height = ramp(nodes, links, split.outputs["Z"], low.z, high.z, 0.55 if view != "top" else 0.42, 1.12)
    if view == "top":
        factor = height
    else:
        # The camera looks along +Y, so smaller Y is nearer and brighter.
        depth = ramp(nodes, links, split.outputs["Y"], low.y, high.y, 1.12, 0.55)
        mul = nodes.new("ShaderNodeMath")
        mul.operation = "MULTIPLY"
        links.new(height, mul.inputs[0])
        links.new(depth, mul.inputs[1])
        factor = mul.outputs[0]
    scaled = nodes.new("ShaderNodeVectorMath")
    scaled.operation = "SCALE"
    links.new(colour.outputs["Color"], scaled.inputs[0])
    links.new(factor, scaled.inputs["Scale"])
    emit = nodes.new("ShaderNodeEmission")
    links.new(scaled.outputs["Vector"], emit.inputs["Color"])
    alpha_path = alpha_file(asset_dir, material.name)
    if alpha_path is None:
        links.new(emit.outputs["Emission"], out.inputs["Surface"])
        return
    alpha = nodes.new("ShaderNodeTexImage")
    alpha.image = bpy.data.images.load(alpha_path)
    alpha.image.colorspace_settings.name = "Non-Color"
    clear = nodes.new("ShaderNodeBsdfTransparent")
    mix = nodes.new("ShaderNodeMixShader")
    links.new(alpha.outputs["Color"], mix.inputs["Fac"])
    links.new(clear.outputs["BSDF"], mix.inputs[1])
    links.new(emit.outputs["Emission"], mix.inputs[2])
    links.new(mix.outputs["Shader"], out.inputs["Surface"])
    material.blend_method = "HASHED"


def arrange(scene, objects, copies, spread):
    """Stacks several variants, plus turned copies, into one bushy clump."""
    bpy.context.view_layer.update()
    placed = []
    total = len(objects) * copies
    for index in range(total):
        obj = objects[index % len(objects)]
        copy = obj.copy()
        scene.collection.objects.link(copy)
        corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
        base = sum(corners, Vector()) / 8
        base.z = min(c.z for c in corners)
        size = max(max(c.x for c in corners) - min(c.x for c in corners), 0.05)
        copy.parent = None
        turned = Matrix.Rotation(index * 2.4, 4, "Z") if copies > 1 else Matrix.Identity(4)
        t = (index + 0.5) / total - 0.5
        offset = Vector((t * 2 * spread * size, math.sin(index * 4.1) * spread * size * 0.6, 0))
        copy.matrix_world = Matrix.Translation(offset) @ turned @ Matrix.Translation(-base) @ obj.matrix_world
        placed.append(copy)
    for obj in objects:
        obj.hide_render = True
    return placed


def render_card(name, asset, wanted, view, copies, spread):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    asset_dir = os.path.join(RAW, asset)
    bpy.ops.import_scene.gltf(filepath=os.path.join(asset_dir, asset + ".gltf"))
    scene = bpy.context.scene
    meshes = [o for o in scene.objects if o.type == "MESH"]
    chosen = [o for o in meshes if o.name.startswith(wanted)] or meshes[:1]
    for obj in meshes:
        obj.hide_render = obj not in chosen
    source = {s.material for o in chosen for s in o.material_slots if s.material}
    chosen = arrange(scene, chosen, copies, spread)

    bpy.context.view_layer.update()
    points = [o.matrix_world @ Vector(c) for o in chosen for c in o.bound_box]
    low = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    high = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    centre, extent = (low + high) / 2, high - low
    for material in source:
        shade(material, asset_dir, low, high, view)

    camera_data = bpy.data.cameras.new("card")
    camera_data.type = "ORTHO"
    camera = bpy.data.objects.new("card", camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    reach = extent.length + 10
    if view == "top":
        camera.location = centre + Vector((0, 0, reach))
        camera.rotation_euler = (0, 0, 0)
        camera_data.ortho_scale = max(extent.x, extent.y) * 1.02
    else:
        tilt = math.radians(35) if view == "tilt" else 0.0
        forward = Vector((0, math.cos(tilt), -math.sin(tilt)))
        up = Vector((0, math.sin(tilt), math.cos(tilt)))
        camera.rotation_euler = (math.pi / 2 - tilt, 0, 0)
        ups = [p.dot(up) for p in points]
        rights = [p.x for p in points]
        width, tall = max(rights) - min(rights), max(ups) - min(ups)
        scale = max(width, tall) * 1.0
        camera_data.ortho_scale = scale
        # Sit the plant on the bottom edge of its cell.
        middle_up = min(ups) + scale / 2 - tall * 0.01
        base = Vector(((max(rights) + min(rights)) / 2, 0, 0)) + up * middle_up
        camera.location = base - forward * reach
    camera_data.clip_end = 1000

    engines = [i.identifier for i in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engines else "BLENDER_EEVEE"
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    scene.render.resolution_x = scene.render.resolution_y = SIZE
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = os.path.join(CELLS, name + ".png")
    bpy.ops.render.render(write_still=True)
    print("CARD", name, len(chosen), tuple(round(v, 2) for v in extent))


os.makedirs(CELLS, exist_ok=True)
for card in CARDS:
    render_card(*card)
