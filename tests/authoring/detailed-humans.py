"""Run with Blender in background mode from the repository root."""
from pathlib import Path
import runpy
import math
import json
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import bpy
from mathutils import Vector

authoring = runpy.run_path("assets-src/humans/build_mpfb_humans.py")


class HumanAuthoringTests(unittest.TestCase):
    def test_clear_removes_hidden_assets_and_packed_orphans(self):
        mesh = bpy.data.meshes.new("Prior mesh")
        obj = bpy.data.objects.new("Prior object", mesh)
        bpy.context.collection.objects.link(obj)
        obj.hide_set(True)
        material = bpy.data.materials.new("Prior material")
        mesh.materials.append(material)
        material.use_nodes = True
        image = bpy.data.images.new("Prior atlas", width=4, height=4)
        material.node_tree.nodes.new("ShaderNodeTexImage").image = image
        image.pack()

        authoring["clear"]()
        self.assertNotIn("Prior object", bpy.data.objects)
        self.assertNotIn("Prior mesh", bpy.data.meshes)
        self.assertNotIn("Prior material", bpy.data.materials)
        self.assertNotIn("Prior atlas", bpy.data.images)

    def test_feet_center_uses_tagged_footwear_in_any_order_or_the_bare_feet(self):
        with tempfile.TemporaryDirectory() as folder:
            clothes = []
            for name, tag, points in [
                ("top", "Shirt", [(2, 4, 1)]),
                ("pants", "Pants", [(3, 2, 0)]),
                ("footwear", "Shoes", [(1, 2, 0), (3, 4, 0)]),
            ]:
                descriptor = Path(folder, name + ".mhclo")
                descriptor.write_text(f"tag Clothing\ntag {tag}\n", encoding="utf-8")
                clothes.append((descriptor, self.vertices(points)))
            body = self.vertices([(-1, -1, 0), (1, 1, 0.05), (4, 4, 1.75)])
            for outfit in (clothes, list(reversed(clothes)), clothes[:2]):
                shoes = [vertex for path, vertices in outfit if authoring["is_footwear"](path)
                         for vertex in vertices]
                center = authoring["foot_center"](body, shoes)
                self.assertEqual(center, [2, 3] if len(outfit) == 3 else [0, 0])

    def test_headwear_and_accessories_have_uvs_and_low_triangle_counts(self):
        authoring["clear"]()
        pieces = authoring["modelled_parts"]
        for name in sorted(pieces.HEADWEAR):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32, radius=1, location=(0, 0, 1.55))
            body = bpy.context.object
            body.scale = (0.075, 0.095, 0.115)
            bpy.ops.object.transform_apply(location=True, rotation=False, scale=True)
            before = len(body.data.vertices)
            obj, = pieces.fitted_parts(body, [], [], [], [name])
            obj.data.calc_loop_triangles()
            self.assertGreaterEqual(len(obj.data.loop_triangles), 150)
            self.assertLessEqual(len(obj.data.loop_triangles), 350)
            self.assertLess(len(body.data.vertices), before)
            self.assertTrue(obj.data.uv_layers["Source"])
            self.assertTrue(all(math.isfinite(value) for loop in obj.data.uv_layers["Source"].data for value in loop.uv))

    def test_contact_sheet_lays_out_both_poses_front_and_three_quarter(self):
        layout = runpy.run_path("assets-src/humans/render_contact_sheet.py")["layout"]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            manifest = root / "manifest.json"
            rows = [{"characterId": "cap", "poseId": pose, "lod": lod, "file": f"cap-{pose}-{lod}.glb"}
                    for pose in ("relaxed", "attentive") for lod in ("near", "far")]
            manifest.write_text(json.dumps({"variants": rows}), encoding="utf-8")
            panels = layout(root)
            self.assertEqual([(pose, col, angle) for _, pose, _, _, col, angle in panels],
                             [("relaxed", 0, 0), ("relaxed", 1, math.pi / 4),
                              ("attentive", 2, 0), ("attentive", 3, math.pi / 4)])
            self.assertTrue(all(path.name.endswith("-near.glb") for _, _, path, *_ in panels))
            manifest.write_text(json.dumps({"variants": rows[:2]}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "both standing poses"):
                layout(root)

    def test_mickey_cutoffs_use_vertical_position(self):
        authoring["clear"]()
        bpy.ops.mesh.primitive_cube_add()
        body = bpy.context.object
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            image = bpy.data.images.new("Test source", width=4, height=4)
            image.filepath_raw = str(root / "source.png")
            image.file_format = 'PNG'
            image.save()
            descriptor = root / "test.mhmat"
            descriptor.write_text("diffuseTexture source.png\n", encoding="utf-8")
            authoring["colour_material"](body, descriptor, garments=((.02,) * 3, (.25,) * 3, .96, .56))
        nodes = body.data.materials[0].node_tree.nodes
        thresholds = {node.operation: node for node in nodes if node.type == 'MATH'}
        for operation, height in [('GREATER_THAN', .96), ('LESS_THAN', .56)]:
            node = thresholds[operation]
            self.assertEqual(node.inputs[0].links[0].from_socket.name, 'Z')
            self.assertAlmostEqual(node.inputs[1].default_value, height)

    def test_costume_fit_uses_footwear_and_covers_the_jaw(self):
        authoring["clear"]()
        pieces = authoring["costume_parts"]
        body = SimpleNamespace(data=SimpleNamespace(vertices=self.vertices(
            [(0, 0, .86), (0, -.09, 1.52), (0, -.08, 1.65), (0, .09, 1.72)])))
        shoe = SimpleNamespace(data=SimpleNamespace(vertices=self.vertices([(0, 0, 0)])))
        for design in ('cow-round', 'sow', 'parrot', 'waterfowl', 'piglet-dark', 'dock-bird-leaning'):
            parts, cutoff, _ = pieces.fitted_parts([body, shoe], design)
            shell = next(part for part in parts if part.name.startswith('Mask shell'))
            padding = next(part for part in parts if part.name.startswith('Padded chest'))
            self.assertLess(cutoff, 1.52, design)
            self.assertLess(min(vertex.co.z for vertex in shell.data.vertices), cutoff, design)
            self.assertLess(min(vertex.co.z for vertex in padding.data.vertices), .9, design)
        with self.assertRaisesRegex(ValueError, "Unknown costume design"):
            pieces.fitted_parts([body, shoe], 'dock-bird-typo')

    def test_minnie_hat_and_ukulele_geometry(self):
        authoring["clear"]()
        pieces = authoring["costume_parts"]
        body = SimpleNamespace(data=SimpleNamespace(vertices=self.vertices(
            [(0, 0, 0), (0, -.08, 1.65), (0, .08, 1.72)])))
        for design in ('minnie', 'minnie-with-ukulele'):
            parts, _, _ = pieces.fitted_parts([body], design)
            names = {part.name.split('.')[0]: part for part in parts}
            self.assertIn('Flower-pot hat', names)
            self.assertNotIn('Visor', names)
        neck = [vertex.co for vertex in names['Ukulele neck'].data.vertices]
        box_center = sum((vertex.co for vertex in names['Ukulele soundbox'].data.vertices), Vector()) / len(
            names['Ukulele soundbox'].data.vertices)
        neck_center = sum(neck, Vector()) / len(neck)
        axis = (neck_center - box_center).normalized()
        longest_edge = max(names['Ukulele neck'].data.edges,
                           key=lambda edge: (neck[edge.vertices[0]] - neck[edge.vertices[1]]).length)
        a, b = longest_edge.vertices
        self.assertGreater(abs((neck[a] - neck[b]).normalized().dot(axis)), .99)
        self.assertLess(min((vertex - box_center).dot(axis) for vertex in neck), .084)
        soundbox = [vertex.co - box_center for vertex in names['Ukulele soundbox'].data.vertices]
        self.assertGreater(max(vertex.dot(axis) for vertex in soundbox), .08)

    def test_leaning_bird_pitches_the_face_about_x(self):
        authoring["clear"]()
        pieces = authoring["costume_parts"]
        body = SimpleNamespace(data=SimpleNamespace(vertices=self.vertices([(0, 0, 0), (0, 0, 1.72)])))
        upright, _, _ = pieces.fitted_parts([body], 'dock-bird-upright')
        leaning, _, _ = pieces.fitted_parts([body], 'dock-bird-leaning')

        def front_eye_height(parts):
            eyes = [part for part in parts if part.name.startswith('Eye mesh')]
            return [sum(v.co.z for v in eye.data.vertices) / len(eye.data.vertices) for eye in eyes]

        left, right = front_eye_height(leaning)
        self.assertAlmostEqual(left, right, places=5)
        self.assertLess(left, front_eye_height(upright)[0] - .015)
        bill = next(part for part in leaning if part.name.startswith('Upper bill'))
        coordinates = [v.co for v in bill.data.vertices]
        self.assertLess(min(coordinates, key=lambda point: point.y).z, max(coordinates, key=lambda point: point.y).z)

    def test_complete_rebuild_writes_both_pools_and_hashes(self):
        main = authoring["main"]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            config = root / "variants.json"
            config.write_text(json.dumps({"characters": [{}], "poses": [{}]}), encoding="utf-8")
            ordinary = {"id": "person", "sha256": "ordinary-hash"}
            costume = {"id": "costume-fox", "sha256": "costume-hash"}

            def build_costumes(config, human, targets, data, work, out, evidence):
                evidence["costumes"] = {costume["id"]: {}}
                return [costume]

            with patch("sys.argv", ["blender", "--", "--config", str(config), "--all-pools"]), patch.dict(
                main.__globals__, {"preflight": lambda *_: (None, None, None, {}),
                                   "build": lambda *_: [ordinary], "build_costumes": build_costumes},
            ):
                main()
            manifest = json.loads((root / "work/exports/manifest.json").read_text(encoding="utf-8"))
            evidence = json.loads((root / "work/provenance.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["variants"], [ordinary, costume])
            self.assertEqual(evidence["exports"], {"person": "ordinary-hash", "costume-fox": "costume-hash"})
            self.assertIn("costume-fox", evidence["costumes"])

    @staticmethod
    def vertices(points):
        return [SimpleNamespace(co=Vector(point)) for point in points]


if __name__ == "__main__":
    result = unittest.TextTestRunner(verbosity=2).run(
        unittest.defaultTestLoader.loadTestsFromTestCase(HumanAuthoringTests))
    if not result.wasSuccessful():
        raise RuntimeError("Detailed human authoring regressions failed")
