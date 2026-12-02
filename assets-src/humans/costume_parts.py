"""StageForge CC0 costume meshes in Blender coordinates, with the face toward -Y."""
import math

import bpy
from mathutils import Matrix, Vector


def fitted_parts(figure, design):
    body = figure[0]
    bounds = [v.co for v in body.data.vertices]
    heights = [v.co.z for obj in figure for v in obj.data.vertices]
    unit = (max(heights) - min(heights)) / 1.72
    head_top = max(v.z for v in bounds)
    head = [v for v in bounds if v.z > head_top - .19 * unit]
    center_y = (min(v.y for v in head) + max(v.y for v in head)) / 2
    horizon = head_top - .105 * unit
    parts = []
    materials = {}
    ink, white, grey = '222222', 'dedede', '888888'

    def point(x, y, z):
        return (unit * x, center_y + unit * y, horizon + unit * z)

    def material(color):
        if color not in materials:
            rgb = [int(color[i:i+2], 16) / 255 for i in (0, 2, 4)]
            rgb = [((v + .055) / 1.055) ** 2.4 if v > .04045 else v / 12.92 for v in rgb]
            mat = bpy.data.materials.new('Costume fabric ' + color)
            mat.use_nodes = True
            tree = mat.node_tree
            noise = tree.nodes.new('ShaderNodeTexNoise')
            noise.inputs['Scale'].default_value = 13
            ramp = tree.nodes.new('ShaderNodeValToRGB')
            # The dark end of the fabric ramp supplies baked crease shading.
            for element, shade in zip(ramp.color_ramp.elements, (.72, 1.08), strict=True):
                element.color = (*[min(1, v * shade) for v in rgb], 1)
            tree.links.new(noise.outputs['Fac'], ramp.inputs[0])
            tree.links.new(ramp.outputs[0], tree.nodes.get('Principled BSDF').inputs['Base Color'])
            materials[color] = mat
        return materials[color]

    def keep(name, color, size, tilt=0):
        obj = bpy.context.object
        obj.name = name
        obj.scale = tuple(unit * value for value in size)
        obj.rotation_euler.y = tilt
        obj.data.materials.append(material(color))
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        parts.append(obj)

    def oval(name, color, pos, size, tilt=0, segments=8, rings=5):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, location=point(*pos))
        keep(name, color, size, tilt)

    def box(name, color, pos, size, tilt=0):
        bpy.ops.mesh.primitive_cube_add(size=2, location=point(*pos))
        keep(name, color, size, tilt)

    def tube(name, color, a, b, start, end, sides=7):
        a, b = Vector(point(*a)), Vector(point(*b))
        bpy.ops.mesh.primitive_cone_add(vertices=sides, radius1=start * unit, radius2=end * unit,
                                       depth=(b-a).length, location=(a+b)/2)
        obj = bpy.context.object
        obj.name = name
        obj.rotation_euler = (b-a).to_track_quat('Z', 'Y').to_euler()
        obj.data.materials.append(material(color))
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        parts.append(obj)

    def cap(color, radius, tall=.065):
        tube('Cap crown', color, (0, 0, .095), (0, 0, .095+tall), radius, radius*.88, 10)
        oval('Visor', ink, (0, -.10, .096), (radius*.85, .092, .013))

    def mask(color, size=(.137, .126, .144)):
        oval('Mask shell', color, (0, 0, .02), size, segments=12, rings=7)
        for vertex in parts[-1].data.vertices:
            if vertex.co.z < horizon:
                vertex.co.z = horizon + (vertex.co.z - horizon) * 1.45

    def eyes(color=ink, y=-.113, spacing=.055, length=.031):
        for side in (-1, 1):
            oval('Eye mesh', color, (side*spacing, y, .035), (.024, .013, length), side*.2, 6, 4)

    def tail(color, tip, width=.032):
        tube('Tail base', color, (0, .10, -.74), (0, .24, -.88), width, width*.8)
        tube('Tail tip', tip, (0, .24, -.88), (.035, .33, -.78), width*.8, .009)

    def breast(color, width=.19, depth=.115, center=-.47):
        oval('Padded chest', color, (0, -.067, center), (width, depth, .28), segments=12, rings=7)

    def wings(color, reach=.29, length=.30, back=.13):
        for side in (-1, 1):
            oval('Folded wing', color, (side*reach*.73, back, -.51),
                 (reach*.46, .046, length), side*.26, 9, 6)

    def ears(color, round_ear=False, wide=False):
        for side in (-1, 1):
            if round_ear:
                oval('Round ear', color, (side*.126, .017, .125), (.076, .027, .076))
            else:
                tube('Ear', color, (side*.09, .012, .065),
                     (side*(.215 if wide else .145), .025, .164), .047, .004, 5)

    if design == 'fox':
        fur, cream = 'b55832', 'dcc4a5'
        mask(fur)
        ears(fur)
        for side in (-1, 1):
            tube('Pale inner ear', cream, (side*.096, -.018, .082),
                 (side*.133, -.006, .149), .022, .001, 4)
        oval('Pale muzzle', cream, (0, -.123, -.035), (.094, .108, .055))
        oval('Nose', ink, (0, -.219, -.019), (.029, .019, .021), segments=6)
        eyes(y=-.12)
        oval('Hood', fur, (0, .035, -.141), (.154, .123, .08), segments=10, rings=6)
        tail(fur, cream, .070)
    elif design == 'moth':
        oval('Fuzzy ruff', 'd2d2d2', (0, 0, -.153), (.169, .137, .061), segments=14, rings=6)
        for side in (-1, 1):
            for i in range(4):
                x = side*(.061+i*.025)
                tube('Ruff tuft', 'bdbdbd', (x, -.09, -.134), (x*1.19, -.123, -.199), .031, .007, 5)
            tube('Antenna', 'd2d2d2', (side*.064, 0, .10), (side*.15, -.036, .25), .012, .002, 5)
        oval('Antenna band', '545454', (0, .012, .079), (.097, .105, .028), segments=10)
        wings('545454', .29, .366)
    elif design == 'robot':
        shell, panel, accent = 'a9bac3', '445363', '9dd6dc'
        box('Box helmet', shell, (0, 0, .004), (.129, .122, .151))
        box('Visor panel', panel, (0, -.127, .043), (.100, .019, .045))
        for side in (-1, 1):
            box('Visor light', accent, (side*.052, -.148, .046), (.027, .005, .017))
            tube('Ear housing', panel, (side*.124, 0, .021), (side*.15, 0, .021), .046, .038, 10)
            box('Chest plate', '748697', (side*.088, -.133, -.374), (.081, .039, .11))
            for i in range(4):
                box('Vent', panel, (side*.088, -.174, -.325-i*.031), (.050, .005, .006))
        box('Chest backing', panel, (0, -.111, -.43), (.173, .035, .18))
        box('Belt plate', accent, (0, -.136, -.65), (.092, .019, .035))
    elif design == 'alien':
        mask('9cb6a1', (.123, .145, .189))
        for side in (-1, 1):
            oval('Obsidian eye', '162129', (side*.059, -.135, .052), (.042, .020, .043), -side*.37)
        oval('Chin inset', '697f65', (0, -.112, -.081), (.056, .039, .044))
        oval('Neck seal', '5c7769', (0, 0, -.164), (.112, .10, .04))
        breast('637f70', .146, .064, -.43)
    elif design == 'ticket-taker':
        cap('6a6a6a', .105, .051)
        for side in (-1, 1):
            box('Lapels', 'acacac', (side*.072, -.133, -.29), (.032, .015, .107), side*.38)
            box('Pocket welts', 'a2a2a2', (side*.111, -.127, -.53), (.046, .011, .012))
        for z in (-.35, -.43, -.51, -.59):
            tube('Jacket button', '333333', (0, -.118, z), (0, -.141, z), .014, .012, 10)
        box('Ticket', 'd8d8d8', (.119, -.142, -.509), (.034, .008, .026), -.19)
    elif design in ('mickey-capped', 'mickey-bare', 'minnie', 'minnie-with-ukulele', 'pete', 'galley-cat'):
        mouse = design.startswith(('mickey', 'minnie'))
        minnie = design.startswith('minnie')
        mask(ink, (.151, .128, .136) if design == 'pete' else (.136, .118, .134))
        ears(ink, round_ear=mouse)
        oval('Muzzle', white if minnie else grey, (0, -.116, -.044), (.084, .09, .051))
        oval('Nose', ink, (0, -.199, -.031), (.031, .023, .023))
        eyes(white, -.107, .046)
        for side in (-1, 1):
            oval('Pupil', ink, (side*.045, -.122, .037), (.009, .005, .019), segments=6, rings=3)
        if design in ('mickey-capped', 'pete'):
            cap(white, .101 if mouse else .136, .087)
        if minnie:
            tube('Flower-pot hat', white, (0, 0, .095), (0, 0, .118), .111, .098, 10)
            tube('Flower stem', ink, (.018, -.015, .12), (.045, -.028, .26), .011, .006, 5)
            for i in range(5):
                angle = i*2*math.pi/5
                oval('Flower petal', white, (.045+.026*math.cos(angle), -.031, .26+.026*math.sin(angle)),
                     (.018, .01, .017), segments=4, rings=3)
            tube('Flared skirt', '555555', (0, 0, -.96), (0, 0, -.71), .246, .156, 14)
            if design.endswith('ukulele'):
                tilt = 1.43
                center = Vector((-.065, -.246, -.569))
                axis = Vector((math.sin(tilt), 0, math.cos(tilt)))
                oval('Ukulele soundbox', grey, center, (.071, .029, .084), tilt, 7, 4)
                box('Ukulele neck', grey, center + .150 * axis, (.016, .013, .083), tilt)
                oval('Soundhole', ink, center + .025 * axis + Vector((0, -.029, 0)),
                     (.023, .004, .023), segments=7, rings=3)
        elif mouse:
            for side in (-1, 1):
                oval('Shorts button', white, (side*.063, -.146, -.792), (.024, .012, .029))
        elif design == 'pete':
            breast('424242', .21, .122)
        else:
            breast(white, .137, .066)
        if design != 'pete':
            tail(ink, ink, .013)
    elif design in ('cow-thin', 'cow-round', 'goat'):
        cow = design.startswith('cow')
        mask('eeeeee', (.137, .132, .146))
        ears(grey, wide=True)
        oval('Muzzle', '444444' if cow else grey, (0, -.134, -.048), (.10, .08, .063))
        eyes(y=-.122)
        for side in (-1, 1):
            elbow = (side*.158, .026, .148 if cow else .175)
            tube('Horn base', '444444', (side*.093, .02, .078), elbow, .034, .020)
            tube('Horn tip', ink, elbow, (side*.164, .065 if cow else .111, .222), .020, .004)
        if not cow:
            tube('Beard', 'eeeeee', (0, -.14, -.074), (0, -.128, -.212), .042, .003)
        breast('eeeeee', .22 if design == 'cow-round' else .164, .14 if design == 'cow-round' else .071)
        if cow:
            oval('Hide patch', grey, (.088, -.149, -.38), (.061, .026, .095), -.46)
            oval('Hide patch', grey, (-.081, -.147, -.59), (.074, .031, .063), .55)
        tail('888888', ink, .022)
    elif design in ('sow', 'piglet-light', 'piglet-dark'):
        color = '303030' if design.endswith('dark') else 'd4d4d4'
        detail = '5a5a5a' if design.endswith('dark') else 'a0a0a0'
        mask(color)
        ears(color)
        oval('Snout disk', detail, (0, -.151, -.027), (.086, .060, .049))
        for side in (-1, 1):
            oval('Nostril', ink, (side*.028, -.204, -.027), (.015, .008, .014), segments=6)
        eyes(white if design.endswith('dark') else ink, -.117)
        breast(color, .21 if design == 'sow' else .158, .113 if design == 'sow' else .076)
        tube('Tail curl', detail, (0, .116, -.735), (0, .195, -.708), .015, .015)
        tube('Tail curl', detail, (0, .195, -.708), (.023, .206, -.657), .015, .013)
        tube('Tail curl', detail, (.023, .206, -.657), (.062, .184, -.666), .013, .007)
    elif design in ('parrot', 'waterfowl', 'dock-bird-upright', 'dock-bird-leaning'):
        parrot, duck = design == 'parrot', design == 'waterfowl'
        lean = design.endswith('leaning')
        shade = grey if parrot else 'eeeeee'
        mask(shade, (.123, .131 if lean else .117, .139))
        eyes(y=-.105)
        if duck:
            oval('Broad bill', grey, (0, -.166, -.034), (.091, .103, .028))
            oval('Bill seam', '535353', (0, -.189, -.042), (.083, .072, .008))
        else:
            tube('Upper bill', ink, (0, -.099, -.011), (0, -.277 if lean else -.242, -.063 if parrot else -.036),
                 .059 if parrot else .038, .009, 6)
            if parrot:
                tube('Hooked tip', ink, (0, -.219, -.051), (0, -.231, -.095), .030, .004)
        if lean:
            pivot = Vector(point(0, 0, -.08))
            pitch = Matrix.Translation(pivot) @ Matrix.Rotation(.18, 4, 'X') @ Matrix.Translation(-pivot)
            for part in parts:
                part.data.transform(pitch)
        breast(white, .163, .087)
        wings('505050' if parrot else grey, .247, .264)
        tube('Tail feathers', shade, (0, .117, -.66), (0, .253, -.96 if parrot else -.795), .072, .012, 7)

    else:
        raise ValueError(f'Unknown costume design: {design}')

    for obj in parts:
        obj.data.calc_loop_triangles()
    triangle_count = sum(len(obj.data.loop_triangles) for obj in parts)
    if triangle_count < 300:
        # Subdivide the largest pieces once to preserve their outlines at atlas seams.
        largest = max(parts, key=lambda obj: len(obj.data.loop_triangles))
        bpy.ops.object.select_all(action='DESELECT')
        largest.select_set(True)
        bpy.context.view_layer.objects.active = largest
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.subdivide(number_cuts=1)
        bpy.ops.object.mode_set(mode='OBJECT')
    for obj in parts:
        obj.data.calc_loop_triangles()
    triangle_count = sum(len(obj.data.loop_triangles) for obj in parts)
    if not 300 <= triangle_count <= 900:
        raise ValueError(f'{design} has {triangle_count} costume triangles')
    return parts, horizon - .135*unit, triangle_count
