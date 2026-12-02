# SPDX-License-Identifier: GPL-3.0-or-later
"""Build locally authored standing crowd GLBs with the pinned Blender and MPFB releases."""
import argparse
import hashlib
import importlib
import inspect
import json
import math
from pathlib import Path
import struct
import sys
import tomllib
from zipfile import ZipFile

import bpy
from mathutils import Quaternion, Vector

RELEASE = "https://extensions.blender.org/add-ons/mpfb/versions/"
CORE_LICENSE = "https://github.com/makehumancommunity/mpfb2/blob/master/LICENSE.ASSETS.md"
PACK = "https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip"
PACK_LICENSE = "https://static.makehumancommunity.org/assets/assetpacks.html"
BAKE_DEVICE = "CPU"
PACK_SHA = "b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def select(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def fields(path):
    return dict(line.split(maxsplit=1) for line in path.read_text(encoding="utf-8").splitlines()
                if line.strip() and not line.lstrip().startswith("#") and len(line.split(maxsplit=1)) == 2)


def preflight(config, pack_file):
    if bpy.app.version != (5, 3, 0) or bpy.app.build_hash != b"02f0899d78e3":
        raise RuntimeError("Blender 5.3.0 build 02f0899d78e3 is required.")
    names = [name for name in bpy.context.preferences.addons.keys() if name.rsplit(".", 1)[-1] == "mpfb"]
    if len(names) != 1:
        raise RuntimeError("Enable one official MPFB 2.0.18 installation.")
    name = names[0]
    module = importlib.import_module(name)
    root = Path(module.__file__).parent
    manifest = root / "blender_manifest.toml"
    version = (tomllib.loads(manifest.read_text(encoding="utf-8"))["version"] if manifest.is_file()
               else ".".join(map(str, getattr(module, "VERSION", ()))))
    if version != "2.0.18" or module.BUILD_INFO != "20261010":
        raise RuntimeError("MPFB 2.0.18 is required.")
    human = importlib.import_module(name + ".services.humanservice").HumanService
    targets = importlib.import_module(name + ".services.targetservice").TargetService
    location = importlib.import_module(name + ".services.locationservice").LocationService
    data = Path(location.get_user_data())
    print("MPFB preflight", name, root.name, version,
          sorted(folder.name for folder in data.iterdir() if folder.is_dir()), flush=True)
    for method in ("create_human", "add_builtin_rig", "set_character_skin", "add_mhclo_asset",
                   "deserialize_from_dict", "deserialize_from_mhm"):
        print(method, inspect.signature(getattr(human, method)), flush=True)
    with pack_file.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != PACK_SHA:
            raise RuntimeError("The system pack archive digest does not match the approved release.")
    core = root / "data"
    core_paths = [core / "3dobjs/base.obj", core / "mesh_metadata/basemesh_vertex_groups.json",
                  *sorted((core / "mesh_metadata").glob("hm08*")),
                  *sorted((core / "targets/macrodetails").rglob("*.target.gz")),
                  core / "rigs/standard/rig.default.json", core / "rigs/standard/weights.default.json"]
    evidence = {
        "dedication": {"date": "2026-11-30", "words": "Yes, CC0", "scope": "StageForge poses, body settings and edits"},
        "blender": {"version": bpy.app.version_string, "hash": bpy.app.build_hash.decode()},
        "generation": {"bakeEngine": "Cycles", "bakeDevice": BAKE_DEVICE},
        "mpfb": {"version": version, "build": "20261010", "release": RELEASE, "license": CORE_LICENSE},
        "core": {p.relative_to(root).as_posix(): sha(p.read_bytes()) for p in core_paths},
        "systemPack": {"source": PACK, "license": PACK_LICENSE, "sha256": PACK_SHA},
        "characters": {},
    }
    with ZipFile(pack_file) as archive:
        for character in config["characters"]:
            inputs = {}

            def verify(path, descriptor=False):
                relative = path.resolve().relative_to(data.resolve()).as_posix()
                content = path.read_bytes()
                if archive.read(relative) != content:
                    raise RuntimeError("Installed input differs from the official system pack: " + relative)
                if descriptor:
                    header = content.lower()
                    conflicts = (b"cc-by", b"all rights reserved", b"non-commercial")
                    if b"explicitly released as cc0" not in header or any(marker in header for marker in conflicts):
                        raise RuntimeError("Missing or conflicting CC0 declaration: " + relative)
                inputs[relative] = sha(content)
                return path

            skin = verify(data / character["skin"], True)
            verify(skin.parent / fields(skin)["diffuseTexture"])
            for source in character["parts"]:
                part = verify(data / source, True)
                props = fields(part)
                verify(part.parent / props["obj_file"])
                material = verify(part.parent / props["material"], True)
                verify(material.parent / fields(material)["diffuseTexture"])
            evidence["characters"][character["id"]] = inputs
    pinned = Path(__file__).with_name("provenance.json")
    expected = json.loads(pinned.read_text(encoding="utf-8"))
    for key in ("core", "characters"):
        if expected[key] != evidence[key]:
            raise RuntimeError("An input differs from the pinned CC0 inventory: " + key)
    return human, targets, data, evidence


def colour_material(obj, descriptor):
    image = bpy.data.images.load(str((descriptor.parent / fields(descriptor)["diffuseTexture"]).resolve()),
                                 check_existing=True)
    material = bpy.data.materials.new(obj.name)
    material.use_nodes = True
    tree = material.node_tree
    source = tree.nodes.new('ShaderNodeTexImage')
    source.image = image
    tree.links.new(source.outputs['Color'], tree.nodes.get("Principled BSDF").inputs["Base Color"])
    obj.data.materials.clear()
    obj.data.materials.append(material)


def collapse(obj, ratio):
    select(obj)
    mod = obj.modifiers.new("Triangle reduction", 'DECIMATE')
    mod.ratio = min(1, ratio)
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)


def clear():
    # Use all objects so hidden or deselected helpers cannot retain prior assets.
    bpy.data.batch_remove(list(bpy.data.objects))
    bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)


def is_footwear(path):
    return any(line.strip().casefold() == "tag shoes"
               for line in path.read_text(encoding="utf-8").splitlines())


def foot_center(body_vertices, shoe_vertices):
    feet = shoe_vertices
    if not feet:
        bottom = min(vertex.co.z for vertex in body_vertices)
        feet = [vertex for vertex in body_vertices if vertex.co.z <= bottom + 0.10]
    return [(min(v.co[axis] for v in feet) + max(v.co[axis] for v in feet)) / 2 for axis in (0, 1)]


def build(human, targets, data, character, pose, work, out):
    clear()
    macro = targets.get_default_macro_info_dict()
    macro.update(character["macro"])
    body = human.create_human(macro_detail_dict=macro)
    rig = human.add_builtin_rig(body, "default")
    colour_material(body, data / character["skin"])
    objects = [body]
    footwear = set()
    for source in character["parts"]:
        path = data / source
        part = human.add_mhclo_asset(str(path), body, asset_type=source.split("/")[0], subdiv_levels=0,
                                    material_type="NONE", import_subrig=False, import_weights=False)
        colour_material(part, path.parent / fields(path)["material"])
        objects.append(part)
        if is_footwear(path):
            footwear.add(part)
    for index, side in enumerate(("L", "R")):
        for prefix, axis, degrees in (("upperarm01", (0, 1, 0), pose["arms"][index]),
                                      ("lowerarm01", (1, 0, 0), pose["elbows"][index])):
            bone = rig.pose.bones[prefix + "." + side]
            local_axis = bone.bone.matrix_local.to_3x3().inverted() @ Vector(axis)
            bone.rotation_mode = "QUATERNION"
            bone.rotation_quaternion = Quaternion(local_axis, math.radians(degrees))
    key = character["id"] + "-" + pose["id"]
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(work / (key + ".blend")))
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    copies = []
    shoe_vertices = []
    for obj in objects:
        evaluated = obj.evaluated_get(graph)
        mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=graph)
        mesh.transform(evaluated.matrix_world)
        part = bpy.data.objects.new(obj.name + " export", mesh)
        bpy.context.collection.objects.link(part)
        copies.append(part)
        mesh.calc_loop_triangles()
        allocation = 1740 if obj == body else (760 if obj == objects[1] else 350)
        collapse(part, allocation / len(mesh.loop_triangles))
        if obj in footwear:
            shoe_vertices.extend(part.data.vertices)
    center = foot_center(copies[0].data.vertices, shoe_vertices)
    joined = copies[0]
    select(joined)
    for part in copies:
        part.select_set(True)
    bpy.ops.object.join()
    mesh = joined.data
    bottom = min(v.co.z for v in mesh.vertices)
    height = max(v.co.z for v in mesh.vertices) - bottom
    for vertex in mesh.vertices:
        vertex.co.x -= center[0]
        vertex.co.y -= center[1]
        vertex.co.z -= bottom
        vertex.co *= character["height"] / height
    mesh.uv_layers[0].name = "Source"
    atlas = mesh.uv_layers.new(name="Atlas", do_init=False)
    mesh.uv_layers.active = atlas
    atlas.active_render = True
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.012, margin_method='FRACTION')
    bpy.ops.object.mode_set(mode='OBJECT')

    baked = bpy.data.images.new(key, width=1024, height=1024, alpha=False)
    for material in mesh.materials:
        tree = material.node_tree
        source = next(node for node in tree.nodes if node.type == 'TEX_IMAGE')
        uv = tree.nodes.new('ShaderNodeUVMap')
        uv.uv_map = "Source"
        tree.links.new(uv.outputs['UV'], source.inputs['Vector'])
        target = tree.nodes.new('ShaderNodeTexImage')
        target.image = baked
        tree.nodes.active = target
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = BAKE_DEVICE
    scene.cycles.samples = 1
    scene.render.bake.use_pass_direct = False
    scene.render.bake.use_pass_indirect = False
    bpy.ops.object.bake(type='DIFFUSE', uv_layer="Atlas", margin=4)
    baked.filepath_raw = str(work / (key + ".png"))
    baked.file_format = 'PNG'
    baked.save()
    baked.pack()
    mesh.uv_layers.remove(mesh.uv_layers["Source"])
    mesh.materials.clear()
    material = bpy.data.materials.new("Crowd atlas")
    material.use_nodes = True
    tree = material.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.86
    texture = tree.nodes.new('ShaderNodeTexImage')
    texture.image = baked
    tree.links.new(texture.outputs['Color'], shader.inputs['Base Color'])
    mesh.materials.append(material)
    for poly in mesh.polygons:
        poly.material_index = 0
        poly.use_smooth = True
    entries = []
    for lod in ("near", "far"):
        if lod == "far":
            mesh.calc_loop_triangles()
            collapse(joined, 610 / len(mesh.loop_triangles))
            mesh = joined.data
            # Retain the original ground plane after collapse.
            bottom = min(v.co.z for v in mesh.vertices)
            for vertex in mesh.vertices:
                vertex.co.z -= bottom
        filename = key + "-" + lod + ".glb"
        target = out / filename
        bpy.ops.export_scene.gltf(filepath=str(target), use_selection=True, export_yup=True,
                                  export_image_format='AUTO', export_all_vertex_colors=False,
                                  export_animations=False, export_skins=False, export_morph=False)
        raw = target.read_bytes()
        doc = json.loads(raw[20:20 + struct.unpack_from("<I", raw, 12)[0]])
        primitive, = doc["meshes"][0]["primitives"]
        position = doc["accessors"][primitive["attributes"]["POSITION"]]
        triangles = doc["accessors"][primitive["indices"]]["count"] // 3
        radius = max(math.hypot(vertex.co.x, vertex.co.y) for vertex in mesh.vertices)
        entries.append({
            "id": key + "-" + lod, "characterId": character["id"], "poseId": pose["id"], "lod": lod,
            "license": "CC0-1.0", "file": filename, "sha256": sha(raw), "byteLength": len(raw),
            "triangles": triangles, "vertices": position["count"], "materialCount": 1, "primitiveCount": 1,
            "alphaMode": "OPAQUE", "baseColorSize": [1024, 1024], "normalSize": None,
            "aabb": {"min": position["min"], "max": position["max"]}, "maxXzRadiusM": radius,
        })
    return entries


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--pack", type=Path,
                        default=Path.home() / "blender-assets/mpfb-packs/makehuman_system_assets_cc0.zip")
    parser.add_argument("--preflight", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    config = json.loads(args.config.read_text(encoding="utf-8"))
    work = args.config.resolve().parent / "work"
    out = work / "exports"
    out.mkdir(parents=True, exist_ok=True)
    human, targets, data, evidence = preflight(config, args.pack)
    if args.preflight:
        return
    entries = []
    for character in config["characters"]:
        for pose in config["poses"]:
            entries.extend(build(human, targets, data, character, pose, work, out))
    (out / "manifest.json").write_text(json.dumps({"variants": entries}, indent=2) + "\n", encoding="utf-8")
    evidence["exports"] = {entry["id"]: entry["sha256"] for entry in entries}
    (work / "provenance.json").write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
