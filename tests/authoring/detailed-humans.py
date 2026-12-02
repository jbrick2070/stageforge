"""Run with Blender in background mode from the repository root."""
from pathlib import Path
import runpy
import tempfile
from types import SimpleNamespace
import unittest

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

    @staticmethod
    def vertices(points):
        return [SimpleNamespace(co=Vector(point)) for point in points]


if __name__ == "__main__":
    result = unittest.TextTestRunner(verbosity=2).run(
        unittest.defaultTestLoader.loadTestsFromTestCase(HumanAuthoringTests))
    if not result.wasSuccessful():
        raise RuntimeError("Detailed human authoring regressions failed")
