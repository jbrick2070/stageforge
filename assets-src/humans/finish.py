"""Pose a Meshy-rigged figure into the two crowd stances and export static near and far GLBs.

blender --background --factory-startup --disable-autoexec --python finish.py -- --input rigged.glb --out dir
    --name person01 --height 1.95 [--arm-in 10]
"""
import argparse
import array
import json
import math
import struct
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

parser = argparse.ArgumentParser()
parser.add_argument("--input", required=True)
parser.add_argument("--out", type=Path, required=True)
parser.add_argument("--name", required=True)
parser.add_argument("--height", type=float, required=True)
parser.add_argument("--arm-in", type=float, default=10.0, help="degrees the arms come down from the A-pose")
parser.add_argument("--wrist", type=float, default=0.0, help="degrees each forearm turns about its own length")
parser.add_argument("--weld", action="store_true", help="weld split vertices and rebuild smooth normals (for cracked-looking meshes)")
parser.add_argument("--foliage", type=float, default=0.0, help="thicken what is above this fraction of the height in the far version")
parser.add_argument("--static", action="store_true", help="input is a folder of already-posed relaxed.glb / attentive.glb")
parser.add_argument("--lean", type=float, default=0.0, help="degrees the upper body tips sideways")
parser.add_argument("--ukulele", action="store_true", help="bend the arms and put a ukulele in them")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
if args.static and (args.lean or args.ukulele):
    parser.error("--lean and --ukulele require a rigged input and cannot be used with --static")
args.out.mkdir(parents=True, exist_ok=True)

X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
a = args.arm_in
# (bone, world axis, degrees). The figure faces -Y and its left arm is on +X. Parents come before children.
POSES = {
    "relaxed": [
        ("Spine", Y, 1.5), ("Neck", Y, -2), ("Head", Z, 7),
        ("LeftArm", Y, a), ("RightArm", Y, -a),
        ("LeftForeArm", Y, a * 0.9), ("RightForeArm", Y, -a * 0.9),
        ("LeftForeArm", X, -10), ("RightForeArm", X, -6),
    ],
    "attentive": [
        ("Spine1", X, 2), ("Neck", X, -4), ("Head", Z, -5),
        ("LeftArm", Y, a * 0.7), ("RightArm", Y, -a),
        ("LeftArm", X, -8),
        ("LeftForeArm", X, -55), ("LeftForeArm", Y, a * 0.6),
        ("RightForeArm", Y, -a * 0.9), ("RightForeArm", X, -8),
    ],
}


def load():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=args.input)
    armature = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    mesh = max((o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: len(o.data.polygons))
    return armature, mesh


def rotate(armature, name, axis, degrees):
    bone = armature.pose.bones.get("mixamorig:" + name)
    if bone is None:
        raise ValueError(f"missing bone {name}")
    basis = armature.matrix_world.to_3x3().inverted()
    local_axis = (basis @ axis).normalized()
    pivot = bone.head.copy()
    turn = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(degrees), 4, local_axis) @ Matrix.Translation(-pivot)
    bone.matrix = turn @ bone.matrix
    bpy.context.view_layer.update()


def twist(armature, name, degrees):
    bone = armature.pose.bones["mixamorig:" + name]
    along = (armature.matrix_world.to_3x3() @ (bone.tail - bone.head)).normalized()
    rotate(armature, name, along, degrees)


FIT = []


def bake(mesh):
    graph = bpy.context.evaluated_depsgraph_get()
    data = bpy.data.meshes.new_from_object(mesh.evaluated_get(graph), depsgraph=graph)
    data.transform(mesh.matrix_world)
    if args.weld:
        clean = bmesh.new()
        clean.from_mesh(data)
        bmesh.ops.remove_doubles(clean, verts=clean.verts, dist=1e-5)
        bmesh.ops.recalc_face_normals(clean, faces=clean.faces)
        for face in clean.faces:
            face.smooth = True
        clean.to_mesh(data)
        clean.free()
    result = bpy.data.objects.new(args.name, data)
    bpy.context.scene.collection.objects.link(result)
    if args.weld and data.has_custom_normals:
        with bpy.context.temp_override(object=result, active_object=result):
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
    for obj in list(bpy.data.objects):
        if obj != result:
            bpy.data.objects.remove(obj, do_unlink=True)
    points = [v.co for v in data.vertices]
    low = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    high = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    scale = args.height / (high.z - low.z)
    FIT[:] = [Matrix.Scale(scale, 4) @ Matrix.Translation((-(low.x + high.x) / 2, -(low.y + high.y) / 2, -low.z))]
    data.transform(FIT[0])
    result.vertex_groups.clear()
    return result


def flatten_material(obj, size):
    """One opaque material with only a base colour texture, resized to size x size."""
    source = obj.data.materials[0]
    image = None
    shader = next(n for n in source.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    link = shader.inputs["Base Color"].links
    if link and link[0].from_node.type == "TEX_IMAGE":
        image = link[0].from_node.image
    if image is None:
        raise ValueError("no base colour texture")
    copy = image.copy()
    copy.scale(size, size)
    copy.file_format = "PNG"
    copy.pack()
    material = bpy.data.materials.new(f"{args.name}-{size}")
    material.use_nodes = True
    tree = material.node_tree
    principled = tree.nodes.get("Principled BSDF")
    principled.inputs["Metallic"].default_value = 0.0
    principled.inputs["Roughness"].default_value = 0.9
    texture = tree.nodes.new("ShaderNodeTexImage")
    texture.image = copy
    tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
    material.use_backface_culling = False
    obj.data.materials.clear()
    obj.data.materials.append(material)


def rebake(source, target, size):
    """Give the shrunken mesh its own UVs and paint them from the near model, so collapsed seams cannot show."""
    scene = bpy.context.scene
    bpy.ops.object.select_all(action="DESELECT")
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    while target.data.uv_layers:
        target.data.uv_layers.remove(target.data.uv_layers[0])
    target.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.02)
    bpy.ops.object.mode_set(mode="OBJECT")
    image = bpy.data.images.new(f"{args.name}-far", size, size, alpha=False)
    material = bpy.data.materials.new(f"{args.name}-{size}")
    material.use_nodes = True
    tree = material.node_tree
    principled = tree.nodes.get("Principled BSDF")
    principled.inputs["Metallic"].default_value = 0.0
    principled.inputs["Roughness"].default_value = 0.9
    texture = tree.nodes.new("ShaderNodeTexImage")
    texture.image = image
    tree.nodes.active = texture
    target.data.materials.clear()
    target.data.materials.append(material)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 4
    bake_settings = scene.render.bake
    bake_settings.use_selected_to_active = True
    bake_settings.cage_extrusion = 0.04
    bake_settings.max_ray_distance = 0.12
    bake_settings.margin = 8
    source.select_set(True)
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"})
    tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
    image.file_format = "PNG"
    image.pack()
    material.use_backface_culling = False


def apply(obj, modifier):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=modifier.name)


def surface(obj):
    obj.data.calc_loop_triangles()
    return BVHTree.FromPolygons([v.co.copy() for v in obj.data.vertices],
                                [tuple(t.vertices) for t in obj.data.loop_triangles])


def strays(points, tree):
    """99th percentile distance, in metres, from the points to the surface."""
    found = sorted(tree.find_nearest(point)[3] for point in points)
    return found[int(len(found) * 0.99)] if found else 9.0


def shrink_far(source, target=520):
    """Try several ways down to about 520 triangles and keep the one that stays closest to the near figure."""
    near = surface(source)
    points = [v.co.copy() for v in source.data.vertices]
    best = None
    for label, weld, voxel in (("seams", 1e-4, 0), ("weld", 4e-3, 0), ("voxel12", 0, 0.012), ("voxel22", 0, 0.022)):
        candidate = source.copy()
        candidate.data = source.data.copy()
        bpy.context.scene.collection.objects.link(candidate)
        if voxel:
            if args.foliage:
                # Thin leaves vanish when shrunk; push them outwards so they survive as solid shapes.
                normals = [n.vector.copy() for n in candidate.data.vertex_normals]
                for vertex, normal in zip(candidate.data.vertices, normals):
                    if vertex.co.z > args.foliage * args.height:
                        vertex.co += normal * 0.022
            remesh = candidate.modifiers.new("voxel", "REMESH")
            remesh.mode = "VOXEL"
            remesh.voxel_size = voxel
            apply(candidate, remesh)
        else:
            # The glTF importer splits vertices along texture seams; weld them or collapsing tears the surface.
            welded = bmesh.new()
            welded.from_mesh(candidate.data)
            bmesh.ops.remove_doubles(welded, verts=welded.verts, dist=weld)
            welded.to_mesh(candidate.data)
            welded.free()
        candidate.data.calc_loop_triangles()
        if not candidate.data.loop_triangles:
            bpy.data.objects.remove(candidate)
            continue
        decimate = candidate.modifiers.new("far", "DECIMATE")
        decimate.ratio = target / len(candidate.data.loop_triangles)
        decimate.use_collapse_triangulate = True
        apply(candidate, decimate)
        candidate.data.calc_loop_triangles()
        count = len(candidate.data.loop_triangles)
        error = max(strays(points, surface(candidate)), strays([v.co for v in candidate.data.vertices], near))
        print(f"FAR {args.name} {label}: tris={count} error={error:.3f}")
        if 300 <= count <= 700 and (best is None or error < best[0]):
            if best:
                bpy.data.objects.remove(best[1])
            best = (error, candidate, label)
        else:
            bpy.data.objects.remove(candidate)
    if best is None:
        raise SystemExit(f"Error: no far version of {args.name} fits 300-700 triangles")
    print(f"FAR {args.name} picked {best[2]} error={best[0]:.3f}")
    return best[1]


def swatch(image, wanted):
    """UV of the flattest 8x8 patch whose brightness is nearest to wanted."""
    width, height = image.size
    pixels = array.array("f", [0.0]) * (width * height * 4)
    image.pixels.foreach_get(pixels)
    best = None
    for y in range(0, height - 8, 8):
        for x in range(0, width - 8, 8):
            values = [pixels[((y + j) * width + x + i) * 4] for j in range(0, 8, 2) for i in range(0, 8, 2)]
            mean = sum(values) / len(values)
            score = abs(mean - wanted) + (max(values) - min(values)) * 2
            if best is None or score < best[0]:
                best = (score, (x + 4) / width, (y + 4) / height)
    return best[1], best[2]


def add_ukulele(figure, left, right):
    """A small four-string shape held between the hands, painted with patches of the figure's own texture."""
    image = next(n for n in figure.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE").image
    paint = {name: swatch(image, value) for name, value in (("light", 0.82), ("dark", 0.06))}
    along = (left - right).normalized()
    body = right.lerp(left, 0.22) + Vector((0, -0.055, 0.01))
    across = along.cross(Y).normalized()
    turn = Matrix((along, Y, along.cross(Y))).transposed().to_4x4()
    parts = []

    def piece(shade, build):
        data = bpy.data.meshes.new("uke")
        work = bmesh.new()
        build(work)
        work.to_mesh(data)
        work.free()
        layer = data.uv_layers.new(name=figure.data.uv_layers.active.name)
        for loop in layer.data:
            loop.uv = paint[shade]
        data.materials.append(figure.data.materials[0])
        obj = bpy.data.objects.new("uke", data)
        bpy.context.scene.collection.objects.link(obj)
        parts.append(obj)

    def disc(centre, radius, depth, shade):
        piece(shade, lambda work: bmesh.ops.create_cone(
            work, cap_ends=True, segments=14, radius1=radius, radius2=radius, depth=depth,
            matrix=Matrix.Translation(centre) @ turn @ Matrix.Rotation(math.radians(90), 4, "X")))

    def bar(start, end, width, depth, shade):
        middle, line = (start + end) / 2, end - start
        frame = Matrix((line.normalized(), Y, line.normalized().cross(Y))).transposed().to_4x4()
        piece(shade, lambda work: bmesh.ops.create_cube(
            work, size=1, matrix=Matrix.Translation(middle) @ frame @ Matrix.Diagonal((line.length, depth, width, 1))))

    disc(body - along * 0.035, 0.095, 0.050, "light")
    disc(body + along * 0.065, 0.070, 0.048, "light")
    disc(body + along * 0.015 + Vector((0, -0.027, 0)), 0.030, 0.006, "dark")
    bar(body + along * 0.110, body + along * 0.330, 0.038, 0.026, "dark")
    bar(body + along * 0.320, body + along * 0.400, 0.062, 0.030, "light")
    bpy.ops.object.select_all(action="DESELECT")
    for obj in parts + [figure]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = figure
    bpy.ops.object.join()


def export(obj, path):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", use_selection=True, export_animations=False,
                              export_skins=False, export_morph=False, export_yup=True, export_image_format="AUTO")


def describe(path):
    blob = path.read_bytes()
    length = struct.unpack_from("<I", blob, 12)[0]
    gltf = json.loads(blob[20:20 + length])
    primitives = [p for m in gltf["meshes"] for p in m["primitives"]]
    vertices = sum(gltf["accessors"][p["attributes"]["POSITION"]]["count"] for p in primitives)
    triangles = sum(gltf["accessors"][p["indices"]]["count"] // 3 for p in primitives)
    normal_maps = sum(1 for m in gltf.get("materials", []) if "normalTexture" in m)
    print(f"FINISH {path.name}: tris={triangles} verts={vertices} primitives={len(primitives)} "
          f"materials={len(gltf.get('materials', []))} normal_maps={normal_maps} bytes={len(blob)}")


for pose, steps in POSES.items():
    if args.static:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(Path(args.input) / f"{pose}.glb"))
        mesh, steps = next(o for o in bpy.data.objects if o.type == "MESH"), []
    else:
        armature, mesh = load()
    for bone, axis, degrees in steps:
        rotate(armature, bone, axis, degrees)
    if args.lean:
        rotate(armature, "Spine", Y, args.lean)
        rotate(armature, "Spine1", Y, args.lean * 0.5)
    if args.ukulele:
        for bone, axis, degrees in (("LeftForeArm", X, -62), ("RightForeArm", X, -62), ("LeftForeArm", Z, -38),
                                    ("RightForeArm", Z, 46)):
            rotate(armature, bone, axis, degrees)
    if args.wrist and not args.static:
        twist(armature, "LeftForeArm", args.wrist)
        twist(armature, "RightForeArm", -args.wrist)
    hands = [armature.matrix_world @ armature.pose.bones[f"mixamorig:{side}Hand"].head
             for side in ("Left", "Right")] if args.ukulele else []
    figure = bake(mesh)
    flatten_material(figure, 1024)
    if args.ukulele:
        add_ukulele(figure, *[FIT[0] @ hand for hand in hands])
    near = args.out / f"{args.name}-{pose}-near.glb"
    export(figure, near)
    describe(near)
    far_figure = shrink_far(figure)
    rebake(figure, far_figure, 256)
    far = args.out / f"{args.name}-{pose}-far.glb"
    export(far_figure, far)
    describe(far)
