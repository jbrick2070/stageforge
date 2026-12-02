# SPDX-License-Identifier: GPL-3.0-or-later
"""Low-poly StageForge crowd accessories fitted to the posed MPFB mesh."""
import math

import bmesh
import bpy
from mathutils import Vector

PI = math.pi
HEADWEAR = {"dastar", "hijab", "head-wrap", "kippah"}
PIECES = HEADWEAR | {"beard", "blade", "glasses", "hearing-aid", "tunic", "cardigan-hem"}
COLOURS = {
    "dastar": (0.12, 0.22, 0.39), "hijab": (0.32, 0.21, 0.24),
    "head-wrap": (0.43, 0.29, 0.15), "kippah": (0.14, 0.18, 0.27),
    "beard": (0.17, 0.13, 0.11), "blade": (0.16, 0.17, 0.18),
    "glasses": (0.20, 0.14, 0.11), "hearing-aid": (0.64, 0.55, 0.47),
    "tunic": (0.14, 0.36, 0.32), "cardigan-hem": (0.31, 0.22, 0.25),
}


def cut(mesh, hidden):
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if hidden(v.co)], context='VERTS')
        bm.to_mesh(mesh)
    finally:
        bm.free()


def make_piece(name, surfaces):
    vertices, faces, coordinates = [], [], []
    for rings, close_start, close_end in surfaces:
        start = len(vertices)
        count = len(rings[0])
        vertices.extend(point for ring in rings for point in ring)
        for row in range(len(rings) - 1):
            a = start + row * count
            v0, v1 = row / (len(rings) - 1), (row + 1) / (len(rings) - 1)
            for i in range(count):
                j = (i + 1) % count
                faces.append((a + i, a + j, a + count + j, a + count + i))
                coordinates.append(((i / count, v0), ((i + 1) / count, v0),
                                    ((i + 1) / count, v1), (i / count, v1)))
        for end, cap in ((0, close_start), (len(rings) - 1, close_end)):
            if cap:
                indices = tuple(start + end * count + i for i in range(count))
                faces.append(indices[::-1] if end == 0 else indices)
                coordinates.append(((0.5, float(end > 0)),) * count)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    # Recalculation can reverse face loops. Recover the intended UV by vertex index.
    uv = mesh.uv_layers.new(name="Source")
    for face, indices, polygon_uv in zip(mesh.polygons, faces, coordinates, strict=True):
        mapping = dict(zip(indices, polygon_uv, strict=True))
        for index in face.loop_indices:
            uv.data[index].uv = mapping[mesh.loops[index].vertex_index]
    material = bpy.data.materials.new(name)
    tree = material.node_tree
    image = bpy.data.images.new(name + " colour", width=8, height=64, alpha=False)
    folds = name in HEADWEAR or name in {"tunic", "cardigan-hem"}
    pixels = []
    for row in range(64):
        shade = 1 - (0.38 * (0.5 + 0.5 * math.cos(row * 6 * PI / 63)) ** 5 if folds else 0)
        pixels.extend([(*(value * shade for value in COLOURS[name]), 1)] * 8)
    image.pixels[:] = [channel for pixel in pixels for channel in pixel]
    image.pack()
    source = tree.nodes.new('ShaderNodeTexImage')
    source.image = image
    tree.links.new(source.outputs['Color'], tree.nodes.get('Principled BSDF').inputs['Base Color'])
    mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def ellipse(cx, cy, z, rx, ry, count=20, lift=lambda _angle: 0):
    return [(cx + rx * math.sin(a), cy - ry * math.cos(a), z + lift(a))
            for a in (2 * PI * i / count for i in range(count))]


def tube(path, radius, *, closed=False, sides=6):
    points = [Vector(point) for point in path]
    rings = []
    for i, point in enumerate(points):
        prev = points[(i - 1) % len(points)] if closed or i else point
        after = points[(i + 1) % len(points)] if closed or i + 1 < len(points) else point
        tangent = (after - prev).normalized()
        reference = Vector((0, 1, 0)) if abs(tangent.y) < 0.85 else Vector((1, 0, 0))
        first = tangent.cross(reference).normalized()
        second = tangent.cross(first)
        rings.append([point + radius * (first * math.cos(a) + second * math.sin(a))
                      for a in (2 * PI * j / sides for j in range(sides))])
    if closed:
        rings.append(rings[0])
    return rings, not closed, not closed


def fitted_parts(body, clothing, footwear, hair, names):
    if not names:
        return []
    vertices = [v.co.copy() for v in body.data.vertices]
    top = max(v.z for v in vertices)
    forehead = [v for v in vertices if top - .085 < v.z < top - .045]
    front, back = min(v.y for v in forehead), max(v.y for v in forehead)
    cy = (front + back) / 2
    rx, ry = max(abs(v.x) for v in forehead), (back - front) / 2
    result = []
    for name in names:
        if name == "kippah":
            # High at the rear crown, open at the rim where it meets the hair.
            rings = [ellipse(0, cy + .033, top + z, rx * x, ry * y, 24,
                             lambda a: .029 * math.cos(a) * x)
                     for z, x, y in [(-.034, .82, .69), (-.020, .70, .63), (-.008, .53, .50),
                                     (.001, .32, .33), (.005, .13, .14)]]
            surfaces = [(rings, False, True)]
            def under_cap(v):
                return v.z > top - .022 and (v.x / (rx * .66)) ** 2 + ((v.y - cy - .033) / (ry * .53)) ** 2 < 1
            cut(body.data, under_cap)
            for obj in hair:
                cut(obj.data, under_cap)
        elif name in {"dastar", "head-wrap"}:
            dastar = name == "dastar"
            def edge(angle):
                if dastar:
                    frontal = max(0, 1 - min(angle, 2 * PI - angle) / .9)
                    return .050 * frontal + .012 * abs(math.cos(angle))
                return .019 * math.cos(angle - .24)
            rings = [ellipse(0, cy, top + z, rx * x, ry * y, 24,
                             lambda a: edge(a) * lift)
                     for z, x, y, lift in [(-.111, 1.24, 1.07, 1), (-.087, 1.28, 1.17, .83),
                                           (-.057, 1.22, 1.18, .70), (-.025, 1.11, 1.09, .58),
                                           (.004, .80, .81, .45), (.020, .38, .42, .23)]]
            surfaces = [(rings, False, True)]
            if not dastar:
                tuck = [ellipse(.053, cy - ry * .58, top + z, x, y, 8)
                        for z, x, y in [(-.064, .010, .009), (-.045, .028, .022), (-.022, .019, .015)]]
                surfaces.append((tuck, True, True))
            cut(body.data, lambda v: v.z > top - .060)
        elif name == "hijab":
            # The open oval frames the face and closes into a drape at the collar.
            rings = []
            for radius, y, flare, chin in [(1, front - .012, 0, .036), (1.12, front + .005, .018, .022),
                                            (1.29, cy, .048, 0), (1.26, back, .055, 0),
                                            (1.06, back + .016, .025, 0), (.66, back + .018, .010, 0)]:
                ring = []
                for i in range(24):
                    a = 2 * PI * i / 24
                    lower = max(0, -math.cos(a))
                    ring.append((math.sin(a) * (rx * .88 * radius + flare * lower), y + .025 * lower,
                                 top - .126 + math.cos(a) * .100 * radius + (chin - flare) * lower))
                rings.append(ring)
            surfaces = [(rings, False, True)]
            def under_drape(v):
                return (v.z > top - .046 or v.z > top - .18 and
                        (v.y > cy or abs(v.x) > rx * .68 and v.y > front + .025))
            cut(body.data, under_drape)
        elif name == "beard":
            rings = [ellipse(0, front + y, top + z, rx * x, depth, 16)
                     for z, y, x, depth in [(-.226, .022, .32, .026), (-.206, .020, .65, .036),
                                             (-.176, .029, .90, .043), (-.150, .040, .95, .026)]]
            surfaces = [(rings, True, False)]
        elif name == "glasses":
            y, z = front - .023, top - .106
            rims = [[(side * rx * .53 + .025 * math.cos(a), y, z + .017 * math.sin(a))
                     for a in (2 * PI * i / 12 for i in range(12))] for side in (-1, 1)]
            surfaces = [tube(rim, .0023, closed=True, sides=5) for rim in rims]
            bridge = rx * .53 - .024
            surfaces.append(tube([(-bridge, y, z), (0, y, z + .007), (bridge, y, z)], .0026))
            for side in (-1, 1):
                x = side * (rx * .53 + .025)
                surfaces.append(tube([(x, y, z), (side * (rx + .009), cy, z),
                                      (side * (rx + .006), cy + .035, z - .014)], .0026))
        elif name == "hearing-aid":
            x = rx + .014
            surfaces = [tube([(x, cy + .027, top - .143), (x, cy + .030, top - .113),
                              (x, cy + .020, top - .102), (x + .002, cy + .007, top - .106)], .006),
                        tube([(x + .002, cy + .007, top - .106), (x + .003, cy - .005, top - .115),
                              (x, cy - .006, top - .132)], .002)]
        elif name == "blade":
            shoe_vertices = [v.co for obj in footwear for v in obj.data.vertices]
            bottom = min(v.z for v in shoe_vertices)
            knee = bottom + top * .30
            leg = [v.co for obj in [body, *clothing] for v in obj.data.vertices if v.co.x > 0]
            shin = sorted(leg, key=lambda v: abs(v.z - knee))[:24]
            x = sum(v.x for v in shin) / len(shin)
            y = sum(v.y for v in shin) / len(shin)
            socket = [ellipse(x, y, z, rx, ry, 14) for z, rx, ry in [
                (knee - .105, .024, .029), (knee - .068, .045, .042), (knee + .028, .052, .052)]]
            spring = [ellipse(x, y + dy, z, width, depth, 10) for z, dy, width, depth in [
                (bottom + .015, -.140, .036, .025), (bottom + .009, -.080, .037, .024),
                (bottom + .023, -.020, .037, .026), (bottom + .075, .033, .034, .018),
                (bottom + .162, .048, .030, .015), (knee - .093, .005, .023, .020)]]
            surfaces = [(socket, True, True), (spring, True, True)]
            for obj in [body, *clothing, *footwear]:
                cut(obj.data, lambda v: v.x > 0 and v.z < knee)
        elif name in {"tunic", "cardigan-hem"}:
            middle = [v.co for obj in clothing for v in obj.data.vertices
                      if top * .49 < v.co.z < top * .56 and abs(v.co.x) < .21]
            lo, hi = min(v.y for v in middle), max(v.y for v in middle)
            width = max(abs(v.x) for v in middle)
            bottom = .365 if name == "tunic" else .43
            rings = [ellipse(0, (lo + hi) / 2, top * (bottom + span * (.565 - bottom)),
                             width * ease, (hi - lo) / 2 * ease, 24)
                     for span, ease in [(0, 1.09), (.2, 1.10), (.44, 1.06), (.67, 1.02), (.85, .98), (1, .91)]]
            surfaces = [(rings, False, False)]
        else:
            raise ValueError("Unknown StageForge-modelled piece: " + name)
        result.append(make_piece(name, surfaces))
    return result
