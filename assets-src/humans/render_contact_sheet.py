# SPDX-License-Identifier: GPL-3.0-or-later
"""Render the near exports in both poses, front and three-quarter, using Eevee."""
import argparse
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Quaternion, Vector


def layout(exports, costumes=False):
    entries = json.loads((exports / "manifest.json").read_text(encoding="utf-8"))["variants"]
    characters = {}
    for entry in entries:
        if entry["lod"] == "near" and entry["characterId"].startswith("costume-") == costumes:
            poses = characters.setdefault(entry["characterId"], {})
            if entry["poseId"] in poses:
                raise ValueError("Repeated pose in contact sheet manifest")
            poses[entry["poseId"]] = exports / entry["file"]
    if costumes:
        return [
            (character, "relaxed", poses["relaxed"], index // 3, (index % 3)*2 + view, angle)
            for index, (character, poses) in enumerate(characters.items())
            for view, angle in enumerate((0, math.pi / 4))
        ]
    if not characters or any(set(poses) != {"relaxed", "attentive"} for poses in characters.values()):
        raise ValueError("The contact sheet requires both standing poses for every character")
    return [
        (character, pose, poses[pose], row, column, angle)
        for row, (character, poses) in enumerate(characters.items())
        for index, pose in enumerate(("relaxed", "attentive"))
        for column, angle in ((2 * index, 0), (2 * index + 1, math.pi / 4))
    ]


def point_at(obj, position):
    obj.rotation_euler = (Vector(position) - obj.location).to_track_quat('-Z', 'Y').to_euler()


def add_reference(key, reference, location, material):
    data = bpy.data.meshes.new(key)
    positions, indices, colors = (reference[field] for field in ("positions", "indices", "colors"))
    data.from_pydata([(positions[i], -positions[i+2], positions[i+1])
                      for i in range(0, len(positions), 3)], [],
                     [indices[i:i+3] for i in range(0, len(indices), 3)])
    tint = data.color_attributes.new(name="Procedural color", type='FLOAT_COLOR', domain='POINT')
    for i, color in enumerate(tint.data):
        color.color = (*colors[i*3:i*3+3], 1)
    data.materials.append(material)
    obj = bpy.data.objects.new(key, data)
    bpy.context.collection.objects.link(obj)
    obj.location = location


def render(exports, output, engine, costumes=False, references=None):
    panels = layout(exports, costumes)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    columns = (9 if references else 6) if costumes else 4
    if references:
        material = bpy.data.materials.new("Procedural figure color")
        material.use_nodes = True
        tree = material.node_tree
        attribute = tree.nodes.new('ShaderNodeVertexColor')
        attribute.layer_name = "Procedural color"
        tree.links.new(attribute.outputs['Color'], tree.nodes.get('Principled BSDF').inputs['Base Color'])
    rows = max(panel[3] for panel in panels) + 1
    pitch_x, pitch_z = 1.35, 2.4
    for character, pose, path, row, column, angle in panels:
        if references:
            column += column // 2
            if angle == 0:
                start_x = (column - (columns - 1) / 2) * pitch_x
                add_reference(character, references[character], (start_x, 0, (rows - row - 1) * pitch_z), material)
            column += 1
        x, z = (column - (columns - 1) / 2) * pitch_x, (rows - row - 1) * pitch_z
        if angle == 0:
            bpy.ops.import_scene.gltf(filepath=str(path))
            source, = bpy.context.selected_objects
        else:
            figure = source.copy()
            bpy.context.collection.objects.link(figure)
            figure.rotation_mode = 'QUATERNION'
            figure.rotation_quaternion = Quaternion((0, 0, 1), angle) @ source.matrix_basis.to_quaternion()
        if angle == 0:
            figure = source
        figure.location = (x, 0, z)

        name = character.removeprefix("costume-stageforge-").removeprefix("steamboat-1928-").removesuffix("-v1")
        label = bpy.data.curves.new("Panel caption", 'FONT')
        label.body = (f"{name}\n" if costumes else f"{character}  {pose}\n") + ("Front" if angle == 0 else "Three-quarter")
        label.align_x = 'CENTER'
        label.size = 0.085
        caption = bpy.data.objects.new("Caption", label)
        bpy.context.collection.objects.link(caption)
        caption.location = (x, -0.35, z - 0.12)
        caption.rotation_euler.x = math.pi / 2

    center = (0, 0, (rows - 1) * pitch_z / 2 + 0.87)
    bpy.ops.object.camera_add(location=(0, -12, center[2]))
    camera = bpy.context.object
    point_at(camera, center)
    camera.data.type = 'ORTHO'
    camera.data.ortho_scale = max(pitch_x * columns, pitch_z * rows)
    scene.camera = camera
    for name, energy, rotation in [
        ("Key", 2.4, (math.radians(67), 0, math.radians(-30))),
        ("Fill", 0.8, (math.radians(87), 0, math.radians(35))),
    ]:
        light = bpy.data.lights.new(name, 'SUN')
        light.energy = energy
        lamp = bpy.data.objects.new(name, light)
        bpy.context.collection.objects.link(lamp)
        lamp.rotation_euler = rotation
    world = bpy.data.worlds.new("Studio")
    world.use_nodes = True
    world.node_tree.nodes.get("Background").inputs[0].default_value = (0.055, 0.07, 0.09, 1)
    scene.world = world
    scene.render.engine = engine
    if engine == 'CYCLES':
        scene.cycles.device = 'CPU'
        scene.cycles.samples = 4
    scene.render.resolution_x = 290 * columns
    scene.render.resolution_y = 480 * rows
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    output.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(output.resolve())
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--exports", type=Path, default=Path("public/models/humans"))
    parser.add_argument("--output", type=Path, default=Path("assets-src/humans/work/contact-sheet-03c1d.png"))
    parser.add_argument("--costumes", action="store_true")
    parser.add_argument("--references", type=Path, help="Procedural geometry from export_costume_references.mjs")
    parser.add_argument("--cycles-preview", action="store_true", help="Use Cycles CPU for review on a host without Eevee")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    references = json.loads(args.references.read_text(encoding="utf-8")) if args.references else None
    if references and not args.costumes:
        parser.error("--references requires --costumes")
    render(args.exports, args.output, 'CYCLES' if args.cycles_preview else 'BLENDER_EEVEE', args.costumes, references)
