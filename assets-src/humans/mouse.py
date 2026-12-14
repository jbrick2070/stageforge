"""Hand-model the 1928 film mouse as a mascot costume (public-domain design: no gloves, two-button shorts).

blender --background --factory-startup --disable-autoexec --python mouse.py -- --out dir --name m-mouse-capped [--no-cap]
Writes the near (3200 triangle) and far (520) file for both poses. Z is up, the figure faces -Y, units are metres.
"""
import argparse
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

parser = argparse.ArgumentParser()
parser.add_argument("--out", type=Path, required=True)
parser.add_argument("--no-cap", action="store_true")
parser.add_argument("--name", required=True)
parser.add_argument("--height", type=float, default=1.82)
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
args.out.mkdir(parents=True, exist_ok=True)

SHADES = {"black": 30, "white": 232, "light": 188, "mid": 130, "dark": 78}
ORDER = list(SHADES)
DETAIL = 1.0


def scaled(value, least):
    return max(least, round(value * DETAIL))


def mesh_object(shade, verts, faces):
    data = bpy.data.meshes.new(shade)
    data.from_pydata(verts, [], faces)
    data.update()
    clean = bmesh.new()
    clean.from_mesh(data)
    bmesh.ops.recalc_face_normals(clean, faces=clean.faces)
    for face in clean.faces:
        face.smooth = True
    clean.to_mesh(data)
    clean.free()
    layer = data.uv_layers.new(name="UVMap")
    u = (ORDER.index(shade) + 0.5) / len(ORDER)
    for loop in layer.data:
        loop.uv = (u, 0.5)
    obj = bpy.data.objects.new(shade, data)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def rings_to_mesh(shade, rings):
    """Join successive rings of equal length and close both ends with a fan."""
    count = len(rings[0])
    verts = [v for ring in rings for v in ring]
    faces = []
    for r in range(len(rings) - 1):
        for i in range(count):
            a, b = r * count + i, r * count + (i + 1) % count
            faces.append((a, b, b + count, a + count))
    for r, flip in ((0, True), (len(rings) - 1, False)):
        centre = sum((Vector(v) for v in rings[r]), Vector()) / count
        index = len(verts)
        verts.append(tuple(centre))
        for i in range(count):
            a, b = r * count + i, r * count + (i + 1) % count
            faces.append((b, a, index) if flip else (a, b, index))
    return mesh_object(shade, verts, faces)


def ball(shade, centre, radii, seg=16, rings=10, floor=None):
    seg, rings = scaled(seg, 5), scaled(rings, 4)
    loops = []
    for r in range(1, rings):
        phi = math.pi * r / rings - math.pi / 2
        loop = []
        for i in range(seg):
            theta = 2 * math.pi * i / seg
            z = centre[2] + radii[2] * math.sin(phi)
            loop.append((centre[0] + radii[0] * math.cos(phi) * math.cos(theta),
                         centre[1] + radii[1] * math.cos(phi) * math.sin(theta),
                         z if floor is None else max(z, floor)))
        loops.append(loop)
    return rings_to_mesh(shade, loops)


def lathe(shade, profile, x=0.0, y=0.0, seg=18):
    """profile: (z, radius_x, radius_y) from bottom to top."""
    seg = scaled(seg, 6)
    return rings_to_mesh(shade, [[(x + rx * math.cos(2 * math.pi * i / seg), y + ry * math.sin(2 * math.pi * i / seg), z)
                                  for i in range(seg)] for z, rx, ry in profile])


def tube(shade, points, radius, seg=8):
    path = [Vector(p) for p in points]
    seg = scaled(seg, 4)
    if DETAIL < 1 and len(path) > 3:
        path = path[:-1:3] + [path[-1]]
    loops = []
    for n, point in enumerate(path):
        along = (path[min(n + 1, len(path) - 1)] - path[max(n - 1, 0)]).normalized()
        side = along.orthogonal().normalized() if n == 0 else (side - along * side.dot(along)).normalized()
        up = along.cross(side)
        loops.append([tuple(point + (side * math.cos(2 * math.pi * i / seg) + up * math.sin(2 * math.pi * i / seg))
                            * radius) for i in range(seg)])
    return rings_to_mesh(shade, loops)


def spline(points, steps=4):
    path = [Vector(p) for p in points]
    path = [path[0]] + path + [path[-1]]
    out = []
    for i in range(1, len(path) - 2):
        a, b, c, d = path[i - 1], path[i], path[i + 1], path[i + 2]
        for s in range(steps):
            t = s / steps
            out.append(0.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - 3 * c + d - a) * t ** 3))
    out.append(path[-2])
    return out


def arm(sign, elbow, wrist):
    shoulder = Vector((sign * 0.115, 0.0, 1.105))
    elbow = Vector((sign * elbow[0], elbow[1], elbow[2]))
    wrist = Vector((sign * wrist[0], wrist[1], wrist[2]))
    tube("black", spline([shoulder, elbow, wrist]), 0.040)
    along = (wrist - elbow).normalized()
    if DETAIL == 1:
        tube("black", [wrist - along * 0.035, wrist + along * 0.012], 0.056, seg=12)
    palm = wrist + along * 0.075
    turn = Vector((0, 0, -1)).rotation_difference(along).to_matrix().to_4x4()
    fingers = [((0, 0, 0), (0.042, 0.058, 0.078)), ((-sign * 0.02, -0.052, 0.018), (0.022, 0.024, 0.046))]
    for centre, radii in fingers[:2 if DETAIL == 1 else 1]:
        piece = ball("black", centre, radii, seg=12, rings=8)
        piece.data.transform(Matrix.Translation(palm) @ turn)


def build(pose, lod):
    global DETAIL
    DETAIL, limit, size = (1.0, 3200, 1024) if lod == "near" else (0.45, 520, 256)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # Head: black ball, round ears, white face, muzzle, eyes, nose, open mouth.
    ball("black", (0, 0, 1.345), (0.213, 0.190, 0.192), seg=22, rings=14)
    for sign in (-1, 1):
        ball("black", (sign * 0.222, 0.01, 1.508), (0.118, 0.042, 0.118), seg=18, rings=10)
        ball("white", (sign * 0.060, -0.150, 1.352), (0.092, 0.060, 0.118), seg=14, rings=10)
        ball("black", (sign * 0.048, -0.211, 1.362), (0.022, 0.013, 0.052), seg=10, rings=8)
    ball("white", (0, -0.146, 1.305), (0.074, 0.056, 0.064), seg=12, rings=8)
    ball("black", (0, -0.190, 1.464), (0.024, 0.022, 0.050), seg=8, rings=6)
    ball("white", (0, -0.150, 1.232), (0.200, 0.110, 0.082), seg=20, rings=10)
    ball("black", (0, -0.268, 1.292), (0.042, 0.038, 0.033), seg=12, rings=8)
    smile = []
    for i in range(9):
        x = -0.108 + 0.027 * i
        z = 1.214 - 0.044 * (1 - (x / 0.108) ** 2)
        depth = math.sqrt(max(0.0, 1 - (x / 0.200) ** 2 - ((z - 1.232) / 0.082) ** 2))
        smile.append((x, -0.150 - 0.110 * depth - 0.002, z))
    if DETAIL == 1:
        tube("black", smile, 0.008, seg=6)
    ball("black", (0, -0.222, 1.186), (0.058, 0.028, 0.024), seg=14, rings=8)
    if DETAIL == 1:
        ball("mid", (0, -0.246, 1.176), (0.032, 0.010, 0.011), seg=10, rings=6)
    if not args.no_cap:
        lathe("light", [(1.515, 0.074, 0.070), (1.54, 0.082, 0.078), (1.56, 0.070, 0.066), (1.70, 0.080, 0.076)], seg=16)
        lathe("dark", [(1.69, 0.082, 0.078), (1.715, 0.105, 0.100), (1.77, 0.102, 0.097), (1.805, 0.070, 0.066),
                       (1.82, 0.020, 0.019)], seg=16)
        if DETAIL == 1:
            ball("mid", (0, -0.074, 1.625), (0.030, 0.010, 0.046), seg=10, rings=8)
    # Body: black top, light shorts with two oval buttons.
    lathe("black", [(0.84, 0.150, 0.122), (0.93, 0.158, 0.128), (1.03, 0.138, 0.110), (1.12, 0.122, 0.096),
                    (1.19, 0.070, 0.062)])
    lathe("light", [(0.55, 0.150, 0.110), (0.60, 0.210, 0.160), (0.70, 0.216, 0.172), (0.80, 0.196, 0.160),
                    (0.875, 0.168, 0.138), (0.895, 0.140, 0.112)], seg=22)
    for sign in (-1, 1):
        lathe("light", [(0.44, 0.094, 0.098), (0.47, 0.098, 0.104), (0.62, 0.108, 0.120)], x=sign * 0.100, seg=14)
        ball("white", (sign * 0.090, -0.167, 0.778), (0.040, 0.018, 0.058), seg=12, rings=8)
        # Legs and big rounded shoes.
        tube("black", [(sign * 0.100, 0, 0.50), (sign * 0.108, 0.004, 0.33), (sign * 0.120, 0, 0.17)], 0.046, seg=10)
        if DETAIL == 1:
            lathe("light", [(0.145, 0.072, 0.072), (0.175, 0.082, 0.082), (0.200, 0.064, 0.064)], x=sign * 0.122, seg=14)
        ball("light", (sign * 0.172, -0.055, 0.074), (0.122, 0.168, 0.090), seg=18, rings=12, floor=0.0)
    if pose == "relaxed":
        arm(1, (0.232, 0.015, 0.915), (0.300, -0.020, 0.745))
        arm(-1, (0.225, 0.020, 0.915), (0.292, -0.010, 0.740))
    else:
        arm(1, (0.245, -0.010, 0.905), (0.215, -0.215, 0.975))
        arm(-1, (0.228, 0.018, 0.915), (0.296, -0.012, 0.742))
    tube("black", spline([(0.01, 0.15, 0.62), (0.04, 0.29, 0.40), (0.07, 0.27, 0.16), (0.15, 0.24, 0.10),
                          (0.21, 0.19, 0.18)]), 0.013, seg=6)

    parts = list(bpy.context.scene.collection.objects)
    bpy.ops.object.select_all(action="DESELECT")
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    figure = bpy.context.view_layer.objects.active
    figure.data.calc_loop_triangles()
    if len(figure.data.loop_triangles) > limit:
        cut = figure.modifiers.new("cut", "DECIMATE")
        cut.ratio = (limit - 2) / len(figure.data.loop_triangles)
        cut.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier="cut")

    figure.data.transform(figure.matrix_world)
    figure.matrix_world = Matrix()
    points = [v.co for v in figure.data.vertices]
    low = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    high = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    figure.data.transform(Matrix.Scale(args.height / (high.z - low.z), 4)
                          @ Matrix.Translation((-(low.x + high.x) / 2, -(low.y + high.y) / 2, -low.z)))

    image = bpy.data.images.new(f"{args.name}-palette", size, size, alpha=False)
    row = []
    for x in range(size):
        value = SHADES[ORDER[min(x * len(ORDER) // size, len(ORDER) - 1)]] / 255
        row.extend((value, value, value, 1.0))
    image.pixels.foreach_set(row * size)
    image.file_format = "PNG"
    image.pack()
    material = bpy.data.materials.new(f"{args.name}-{size}")
    material.use_nodes = True
    tree = material.node_tree
    principled = tree.nodes.get("Principled BSDF")
    principled.inputs["Metallic"].default_value = 0.0
    principled.inputs["Roughness"].default_value = 0.9
    texture = tree.nodes.new("ShaderNodeTexImage")
    texture.image = image
    tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
    material.use_backface_culling = False
    figure.data.materials.clear()
    figure.data.materials.append(material)
    for polygon in figure.data.polygons:
        polygon.material_index = 0
    figure.name = args.name
    bpy.ops.export_scene.gltf(filepath=str(args.out / f"{args.name}-{pose}-{lod}.glb"), export_format="GLB",
                              use_selection=True, export_animations=False, export_skins=False, export_morph=False,
                              export_yup=True, export_image_format="AUTO")
    figure.data.calc_loop_triangles()
    print(f"MOUSE {pose} {lod}: tris={len(figure.data.loop_triangles)}")


for name in ("relaxed", "attentive"):
    for level in ("near", "far"):
        build(name, level)
