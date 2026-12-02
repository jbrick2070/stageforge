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

import bmesh
import bpy
from mathutils import Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import modelled_parts
import costume_parts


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
        "modelled": {},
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
            names = character.get("modelled", [])
            if len(set(names)) != len(names) or not set(names) <= modelled_parts.PIECES:
                raise RuntimeError("Invalid StageForge-modelled piece list")
            if set(names) & (modelled_parts.HEADWEAR - {"kippah"}) and any(
                    source.startswith("hair/") for source in character["parts"]):
                raise RuntimeError("Remove the hair input on full-coverage headwear")
            if names:
                source = Path(modelled_parts.__file__)
                evidence["modelled"][character["id"]] = {
                    name: {"author": "StageForge", "license": "CC0-1.0", "source": source.name,
                           "sha256": sha(source.read_text(encoding="utf-8").encode("utf-8"))}
                    for name in names
                }
    pinned = Path(__file__).with_name("provenance.json")
    expected = json.loads(pinned.read_text(encoding="utf-8"))
    for key in ("core", "characters", "modelled"):
        if expected.get(key, {}) != evidence[key]:
            raise RuntimeError("An input differs from the pinned CC0 inventory: " + key)
    return human, targets, data, evidence


def colour_material(obj, descriptor, tint=None, garments=None):
    image = bpy.data.images.load(str((descriptor.parent / fields(descriptor)["diffuseTexture"]).resolve()),
                                 check_existing=True)
    material = bpy.data.materials.new(obj.name)
    material.use_nodes = True
    tree = material.node_tree
    source = tree.nodes.new('ShaderNodeTexImage')
    source.image = image
    output = source.outputs['Color']
    if tint is not None:
        wash = tree.nodes.new('ShaderNodeMixRGB')
        wash.blend_type = 'MIX'
        wash.inputs[0].default_value = tint[0]
        wash.inputs[2].default_value = (*tint[1:], 1)
        tree.links.new(output, wash.inputs[1])
        output = wash.outputs[0]
    if garments:
        # Use the final standing height to separate textile colour washes at the waist.
        top, trousers, waist, knee = garments
        location = tree.nodes.new('ShaderNodeNewGeometry')
        axis = tree.nodes.new('ShaderNodeSeparateXYZ')
        tree.links.new(location.outputs['Position'], axis.inputs[0])
        upper = tree.nodes.new('ShaderNodeMath')
        upper.operation = 'GREATER_THAN'
        tree.links.new(axis.outputs['Z'], upper.inputs[0])
        upper.inputs[1].default_value = waist
        palette = tree.nodes.new('ShaderNodeMixRGB')
        tree.links.new(upper.outputs[0], palette.inputs[0])
        palette.inputs[1].default_value = (*trousers, 1)
        palette.inputs[2].default_value = (*top, 1)
        if knee is not None:
            lower = tree.nodes.new('ShaderNodeMath')
            lower.operation = 'LESS_THAN'
            tree.links.new(axis.outputs['Z'], lower.inputs[0])
            lower.inputs[1].default_value = knee
            shorts = tree.nodes.new('ShaderNodeMixRGB')
            tree.links.new(lower.outputs[0], shorts.inputs[0])
            tree.links.new(palette.outputs[0], shorts.inputs[1])
            shorts.inputs[2].default_value = (*top, 1)
            palette = shorts
        wash = tree.nodes.new('ShaderNodeMixRGB')
        wash.inputs[0].default_value = .83
        tree.links.new(output, wash.inputs[1])
        tree.links.new(palette.outputs[0], wash.inputs[2])
        output = wash.outputs[0]
    tree.links.new(output, tree.nodes.get("Principled BSDF").inputs["Base Color"])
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


def reduce_parts(copies, roles, modelled):
    weights = {"body": 46, "clothes": 29, "footwear": 10, "hair": 12, "eyes": 3}

    def triangles(obj):
        obj.data.calc_loop_triangles()
        return len(obj.data.loop_triangles)

    reserved = sum(triangles(obj) for obj in modelled)
    cap = 3390 - reserved
    weight_total = sum(weights[role] for role in roles)
    if cap < 1500:
        raise RuntimeError("StageForge-modelled parts exceed the near geometry budget")
    for obj, role in zip(copies, roles, strict=True):
        allocation = cap * weights[role] / weight_total
        count = triangles(obj)
        if count > allocation:
            collapse(obj, allocation / count)


def build(human, targets, data, character, pose, work, out, costume=None):
    clear()
    macro = targets.get_default_macro_info_dict()
    macro.update(character["macro"])
    body = human.create_human(macro_detail_dict=macro)
    rig = human.add_builtin_rig(body, "default")
    colour_material(body, data / character["skin"], character.get("skinTint"))
    objects = [body]
    roles = ["body"]
    footwear = set()
    for source in character["parts"]:
        path = data / source
        part = human.add_mhclo_asset(str(path), body, asset_type=source.split("/")[0], subdiv_levels=0,
                                    material_type="NONE", import_subrig=False, import_weights=False)
        role = "footwear" if is_footwear(path) else source.split("/")[0]
        palette = character.get("garments")
        garments = None
        if palette and role == "clothes":
            waist = character["height"] * palette[2]
            knee = None
            if costume and costume["design"].startswith("mickey"):
                # Bake shorts and dark leggings onto the fitted layer under the waist fasteners.
                height = character["height"]
                waist, knee = height * .53, height * .31
            garments = (*palette[:2], waist, knee)
        colour_material(part, path.parent / fields(path)["material"], character.get("tints", {}).get(role), garments)
        objects.append(part)
        roles.append(role)
        if role == "footwear":
            footwear.add(part)
    for index, side in enumerate(("L", "R")):
        for prefix, axis, degrees in (("upperarm01", (0, 1, 0), pose["arms"][index]),
                                      ("lowerarm01", (1, 0, 0), pose["elbows"][index])):
            bone = rig.pose.bones[prefix + "." + side]
            local_axis = bone.bone.matrix_local.to_3x3().inverted() @ Vector(axis)
            bone.rotation_mode = "QUATERNION"
            bone.rotation_quaternion = Quaternion(local_axis, math.radians(degrees))
    key = character["id"] + "-" + pose["id"]
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    copies = []
    for obj in objects:
        evaluated = obj.evaluated_get(graph)
        mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=graph)
        mesh.transform(evaluated.matrix_world)
        part = bpy.data.objects.new(obj.name + " export", mesh)
        bpy.context.collection.objects.link(part)
        copies.append(part)
    clothing = [obj for obj, role in zip(copies, roles) if role == "clothes"]
    shoes = [obj for obj, role in zip(copies, roles) if role == "footwear"]
    if character.get("wideLeg"):
        top = max(v.co.z for v in copies[0].data.vertices)
        for outfit in clothing:
            for vertex in outfit.data.vertices:
                x, y, z = vertex.co
                below_knee = max(0, min(1, (.37 - z / top) / .2))
                if below_knee:
                    center_x = math.copysign(.13, x)
                    vertex.co.x += (x - center_x) * .40 * below_knee
                    vertex.co.y += (y + .06) * .46 * below_knee
    shoes_center = foot_center(copies[0].data.vertices, [v for obj in shoes for v in obj.data.vertices])
    hair = [obj for obj, role in zip(copies, roles) if role == "hair"]
    modelled = modelled_parts.fitted_parts(copies[0], clothing, shoes, hair, character.get("modelled", []))
    costume_record = None
    if costume:
        pieces, cutoff, triangle_count = costume_parts.fitted_parts(copies, costume["design"])
        if costume["design"] in {"moth", "ticket-taker"}:
            cutoff = None
        if cutoff is not None:
            edit = bmesh.new()
            edit.from_mesh(copies[0].data)
            bmesh.ops.delete(edit, geom=[v for v in edit.verts if v.co.z > cutoff], context='VERTS')
            edit.to_mesh(copies[0].data)
            edit.free()
        modelled.extend(pieces)
        source = Path(costume_parts.__file__)
        costume_record = {
            "modelId": costume["modelId"], "sourceReference": costume["sourceReference"],
            "base": costume["base"], "triangles": triangle_count, "masked": cutoff is not None,
            "pieces": sorted({piece.name.split(".")[0] for piece in pieces}),
            "author": "StageForge", "license": "CC0-1.0", "source": source.name,
            "sha256": sha(source.read_text(encoding="utf-8").encode("utf-8")),
        }
    for part in copies:
        part.hide_set(True)
    bpy.ops.file.pack_all()
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(work / (key + ".blend")))
    for part in copies:
        part.hide_set(False)
    reduce_parts(copies, roles, modelled)
    copies.extend(modelled)
    center = shoes_center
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
        source = next((node for node in tree.nodes if node.type == 'TEX_IMAGE'), None)
        if source:
            uv = tree.nodes.new('ShaderNodeUVMap')
            uv.uv_map = "Source"
            tree.links.new(uv.outputs['UV'], source.inputs['Vector'])
        if costume and (costume["modelId"].startswith("stageforge-steamboat-") or costume["design"] in {"moth", "ticket-taker"}):
            base = tree.nodes.get("Principled BSDF").inputs["Base Color"]
            output = base.links[0].from_socket
            mono = tree.nodes.new('ShaderNodeRGBToBW')
            tree.links.new(output, mono.inputs[0])
            tree.links.new(mono.outputs[0], base)
        target = tree.nodes.new('ShaderNodeTexImage')
        target.image = baked
        tree.nodes.active = target
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = BAKE_DEVICE
    scene.cycles.samples = 1
    if costume:
        scene.render.threads_mode = 'FIXED'
        scene.render.threads = 4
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
        size = 1024
        if lod == "far":
            size = 256
            # Keep the near atlas and UV layout, with a smaller image for the far mesh.
            baked.unpack(method='REMOVE')
            baked.scale(size, size)
            baked.filepath_raw = str(work / (key + "-far.png"))
            baked.save()
            baked.pack()
            mesh.calc_loop_triangles()
            collapse(joined, 610 / len(mesh.loop_triangles))
            mesh = joined.data
            # Retain the original ground plane after collapse.
            bottom = min(v.co.z for v in mesh.vertices)
            for vertex in mesh.vertices:
                vertex.co.z -= bottom
        mesh.validate(clean_customdata=False)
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
            "alphaMode": "OPAQUE", "baseColorSize": [size, size], "normalSize": None,
            "aabb": {"min": position["min"], "max": position["max"]}, "maxXzRadiusM": radius,
        })
    return (entries, costume_record) if costume else entries


def build_costumes(config, human, targets, data, work, out, evidence):
    roster = json.loads(Path(__file__).with_name("costumes.json").read_text(encoding="utf-8"))
    bases = {character["id"]: character for character in config["characters"]}
    pose = next(pose for pose in config["poses"] if pose["id"] == "relaxed")
    entries = []
    evidence["costumes"] = {}
    for costume in roster:
        base = bases[costume["base"]]
        parts = [part for part in base["parts"] if part.startswith("clothes/") or
                 costume["design"] in {"moth", "ticket-taker"}]
        if base.get("modelled") and set(base["modelled"]) - {"glasses"}:
            raise ValueError("Costumes require a base without modelled accessories")
        colors = [[(int(value[i:i+2], 16) / 255) ** 2.2 for i in (0, 2, 4)] for value in costume["colors"]]
        character = {**base, "id": "costume-" + costume["modelId"], "height": costume["height"],
                     "parts": parts, "modelled": [], "garments": [*colors, .51], "wideLeg": False}
        if costume["design"].endswith("ukulele"):
            costume_pose = {**pose, "arms": [88, -94], "elbows": [-72, -60]}
        else:
            costume_pose = pose
        result, record = build(human, targets, data, character, costume_pose, work, out, costume)
        entries.extend(result)
        evidence["costumes"][character["id"]] = record
    return entries


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--pack", type=Path,
                        default=Path.home() / "blender-assets/mpfb-packs/makehuman_system_assets_cc0.zip")
    parser.add_argument("--work", type=Path, help="Directory for intermediate files and candidate exports")
    pool = parser.add_mutually_exclusive_group()
    pool.add_argument("--costumes", action="store_true")
    pool.add_argument("--all-pools", action="store_true")
    parser.add_argument("--preflight", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    config = json.loads(args.config.read_text(encoding="utf-8"))
    work = args.work.resolve() if args.work else args.config.resolve().parent / "work"
    out = work / "exports"
    out.mkdir(parents=True, exist_ok=True)
    human, targets, data, evidence = preflight(config, args.pack)
    if args.preflight:
        return
    entries = []
    if not args.costumes:
        for character in config["characters"]:
            for pose in config["poses"]:
                entries.extend(build(human, targets, data, character, pose, work, out))
    if args.costumes or args.all_pools:
        entries.extend(build_costumes(config, human, targets, data, work, out, evidence))
    (out / "manifest.json").write_text(json.dumps({"variants": entries}, indent=2) + "\n", encoding="utf-8")
    evidence["exports"] = {entry["id"]: entry["sha256"] for entry in entries}
    (work / "provenance.json").write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
