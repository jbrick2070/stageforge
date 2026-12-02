# SPDX-License-Identifier: GPL-3.0-or-later
"""Render the near exports in both poses, front and three-quarter, using Eevee."""
import argparse
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Quaternion, Vector


def layout(exports):
    entries = json.loads((exports / "manifest.json").read_text(encoding="utf-8"))["variants"]
    characters = {}
    for entry in entries:
        if entry["lod"] == "near":
            poses = characters.setdefault(entry["characterId"], {})
            if entry["poseId"] in poses:
                raise ValueError("Repeated pose in contact sheet manifest")
            poses[entry["poseId"]] = exports / entry["file"]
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


def render(exports, output, engine):
    panels = layout(exports)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    rows = len(panels) // 4
    pitch_x, pitch_z = 1.45, 2.4
    for character, pose, path, row, column, angle in panels:
        x, z = (column - 1.5) * pitch_x, (rows - row - 1) * pitch_z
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

        label = bpy.data.curves.new("Panel caption", 'FONT')
        label.body = f"{character}  {pose}\n" + ("Front" if angle == 0 else "Three-quarter")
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
    camera.data.ortho_scale = max(pitch_x * 4, pitch_z * rows)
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
    scene.render.resolution_x = 1160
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
    parser.add_argument("--cycles-preview", action="store_true", help="Use Cycles CPU for review on a host without Eevee")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    render(args.exports, args.output, 'CYCLES' if args.cycles_preview else 'BLENDER_EEVEE')
