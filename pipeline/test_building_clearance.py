"""Building clearance (pipeline/building_clearance.py, docs/foundation-repair.md P1b): trim, hide, splice, re-run."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np
from shapely import Point, Polygon, box

import building_clearance as clearance
import building_seat as seat
import road_terrain_grade as rtg
from features import building_mesh

CELLS = 65


def world_with(path, polygons, streets, ground=None, level=None):
    """A one-tile pack: buildings [(polygon, base, roof)] and section-0 street paths [(kind, polygon)]."""
    parts = [(poly, (base, roof, 1, 2, 7 + i, Point(poly.representative_point()),
                     [[round((x - poly.representative_point().x) * 100), round((z - poly.representative_point().y) * 100)]
                      for x, z in list(poly.minimum_rotated_rectangle.exterior.coords)[:4]], False))
             for i, (poly, base, roof) in enumerate(polygons)]
    positions, normals, indices, collision = building_mesh(parts, np.array([0.0, 0.0]))
    paths = [[kind, np.rint(np.asarray(poly.exterior.coords)[:-1] * 100).astype(int).tolist()] for kind, poly in streets]
    terrain = (np.full((CELLS, CELLS), 1500) if ground is None else ground).astype('<i2').tobytes()
    water = (np.full((CELLS, CELLS), -32768) if level is None else level).astype('<i2').tobytes()
    body = json.dumps([collision, [paths]], separators=(',', ':')).encode()
    V, I = len(positions) // 6, len(indices) // 4
    data = b'GL04' + struct.pack('<5I', V, I, len(body), 0, 0) + terrain + water + positions + normals + indices + body
    blob = gzip.compress(data, mtime=0)
    (path / '0_0.glc').write_bytes(blob)
    manifest = {'version': 4, 'bakedFixes': ['legacy-hidden'], 'chunks': [{'x': 0, 'z': 0, 'file': '0_0.glc', 'bytes': len(blob)}]}
    (path / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')) + '\n', encoding='utf-8')
    return collision


class ClearanceTest(unittest.TestCase):
    def test_trims_hides_and_keeps_every_other_part(self):
        road = box(0, 20, 256, 30)
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            world_with(world, [(box(10, 10, 30, 22), 150.0, 156.2),   # 2 m of its 12 m depth on the road: trimmed
                               (box(60, 0, 80, 18), 150.0, 153.1),    # clear of the road: untouched
                               (box(100, 19, 110, 31), 150.0, 153.1)],  # almost all road: hidden
                       [(0, road)])
            before = clearance.ClearTile(world, {'x': 0, 'z': 0, 'file': '0_0.glc'})
            old_ranges = seat.vertex_ranges(before.parts, before.positions(), before.normals())
            old_second = before.positions()[slice(*old_ranges[1])].copy()
            report = clearance.run(world, city_upgrade=world / 'none')
            self.assertIn('1 parts trimmed', report)
            self.assertIn('1 hidden', report)
            manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
            self.assertEqual(manifest['chunks'][0]['hiddenParts'], [2])
            self.assertEqual(manifest['buildingClearance'], 2)
            self.assertEqual(manifest['chunks'][0]['bytes'], (world / '0_0.glc').stat().st_size)
            after = clearance.ClearTile(world, manifest['chunks'][0])
            positions, indices = after.positions(), after.indices()
            ranges = seat.vertex_ranges(after.parts, positions, after.normals())
            self.assertLess(int(indices.max()), after.V)
            outline = Polygon([(x / 100, z / 100) for x, z in after.parts[0][2][0]])
            self.assertAlmostEqual(outline.area, 20 * 9.8, places=3)
            self.assertLess(outline.intersection(road).area, 1e-6)
            self.assertTrue(all(z <= 1980 for _, z in after.parts[0][2][0]))
            # the pitched roof rectangle follows the trimmed outline, relative to the anchor
            anchor = after.parts[0][6]
            rect = Polygon([(anchor[0] + x, anchor[1] + z) for x, z in after.parts[0][7]])
            self.assertAlmostEqual(rect.area / 1e4, outline.area, places=1)
            np.testing.assert_array_equal(positions[slice(*ranges[1])], old_second)
            self.assertEqual(after.parts[1], before.parts[1])
            # every triangle still lies inside one part's vertices
            tri = indices.reshape(-1, 3)
            owners = [np.searchsorted([r[0] for r in ranges], tri[:, k], side='right') - 1 for k in range(3)]
            self.assertTrue((owners[0] == owners[1]).all() and (owners[1] == owners[2]).all())
            self.assertEqual(clearance.run(world, city_upgrade=world / 'none'), 'already cleared')

    def test_walls_that_would_reach_into_the_river_give_way(self):
        # bank at 150 m to z = 40 m, a 130 m bed under 144 m water from z = 44 m
        ground = np.full((CELLS, CELLS), 1500)
        ground[11:] = 1300
        level = np.full((CELLS, CELLS), -32768)
        level[11:] = 1440
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            world_with(world, [(box(10, 20, 30, 42), 150.0, 156.2),    # south edge on the bank slope: trimmed
                               (box(60, 48, 70, 60), 150.0, 153.1),    # standing in the river: hidden
                               (box(100, 0, 120, 30), 150.0, 153.1)],  # dry: untouched
                       [], ground, level)
            before = clearance.ClearTile(world, {'x': 0, 'z': 0, 'file': '0_0.glc'})
            report = clearance.run(world, city_upgrade=world / 'none')
            self.assertIn('1 parts trimmed', report)
            self.assertIn('1 hidden', report)
            self.assertIn('2 parts cut back from water', report)
            manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
            self.assertEqual(manifest['chunks'][0]['hiddenParts'], [1])
            after = clearance.ClearTile(world, manifest['chunks'][0])
            outline = Polygon([(x / 100, z / 100) for x, z in after.parts[0][2][0]])
            self.assertAlmostEqual(outline.area, 20 * 20, places=3)  # back to the last dry grid row, z = 40 m
            self.assertEqual(after.parts[2], before.parts[2])

    def test_a_courtyard_wall_into_a_pond_gives_way(self):
        # dry 150 m ground; a pond at 148 m over a 140 m bed inside the courtyard (samples 28..32 = 112..128 m)
        ground = np.full((CELLS, CELLS), 1500)
        level = np.full((CELLS, CELLS), -32768)
        ground[28:33, 28:33] = 1400
        level[28:33, 28:33] = 1480
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            yard = Polygon([(100, 100), (140, 100), (140, 140), (100, 140)], [[(112, 112), (112, 128), (128, 128), (128, 112)]])
            world_with(world, [(yard, 150.0, 156.2)], [], ground, level)
            report = clearance.run(world, city_upgrade=world / 'none')
            self.assertIn('1 parts cut back from water', report)

    def test_each_water_body_is_judged_on_its_own(self):
        # a river at 144 m from z = 44 m, and a raised pond at 152 m by the north edge that the building does not touch
        ground = np.full((CELLS, CELLS), 1500)
        ground[11:] = 1300
        level = np.full((CELLS, CELLS), -32768)
        level[11:] = 1440
        level[0, 38:41] = 1520
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            world_with(world, [(box(150, 6, 170, 41), 150.0, 156.2)], [], ground, level)  # outline stays above 144 m
            report = clearance.run(world, city_upgrade=world / 'none')
            self.assertIn(' 0 parts cut back from water', report)

    def test_a_river_is_compared_with_its_level_beside_the_building(self):
        # one river from z = 44 m: 144 m beside the building, 152 m a little downstream (x >= 176 m) where it is not
        ground = np.full((CELLS, CELLS), 1500)
        ground[11:] = 1300
        level = np.full((CELLS, CELLS), -32768)
        level[11:] = 1440
        level[11:, 44:] = 1520
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            world_with(world, [(box(150, 20, 170, 41), 150.0, 156.2),   # outline stays above 144 m
                               (box(100, 20, 120, 46), 150.0, 156.2)],  # the same river: walls reach into it
                       [], ground, level)
            before = clearance.ClearTile(world, {'x': 0, 'z': 0, 'file': '0_0.glc'})
            report = clearance.run(world, city_upgrade=world / 'none')
            self.assertIn(' 1 parts cut back from water', report)
            after = clearance.ClearTile(world, json.loads((world / 'manifest.json').read_text(encoding='utf-8'))['chunks'][0])
            self.assertEqual(after.parts[0][2], before.parts[0][2])  # the building beside the 144 m reach is kept

    def test_a_sunken_road_is_measured_at_its_drawn_height(self):
        from types import SimpleNamespace
        lowered = np.full((256, 256), -1, np.int8)
        lowered[120:136, 140:240] = 0
        tile = SimpleNamespace(
            ctrl=[150000], drawn_base=lambda x, z, ground: max(150.0, ground), lowered=lowered, step=4,
            wet_edges=(False,) * 4, drawn=np.full((CELLS, CELLS), 1500, np.int16),
            lower=[0, [[0, 128], [256, 128], [256, 140], [0, 140]], [[128, 128, 149.0, 1], [256, 128, 149.0, 1]]])
        tile.ground_at = lambda px, pz: rtg.Tile.ground_at(tile, px, pz)
        tile.path_offset = lambda x, z, kind: rtg.Tile.path_offset(tile, x, z, kind)
        # control level 150 m, drawn 149 m + the carriageway offset: 1 m under a building at 150 m
        self.assertAlmostEqual(clearance.street_level_near(tile, box(140, 121, 200, 135), 150.0), 149.045, places=3)
        self.assertAlmostEqual(clearance.street_level_near(tile, box(20, 121, 60, 135), 150.0), 150.045, places=3)
        # the path's own flag wins over the shared mask: a level road crossing the sunken one stays at 150 m
        self.assertAlmostEqual(clearance.street_level_near(tile, box(140, 121, 200, 135), 150.0, False), 150.045,
                               places=3)
        # a level sidewalk is drawn at max(control, ground) + 0.195 m: ground 151 m over a 150 m control -> 151.195 m
        tile.drawn, tile._ground_vertices = np.full((CELLS, CELLS), 1510, np.int16), None
        self.assertAlmostEqual(clearance.street_level_near(tile, box(20, 121, 60, 135), 153.1, False, 1), 151.195,
                               places=3)
        # a strip 0.2 m wide holds no 1 m pixel centre: measured at a point inside it, not left unmeasured
        thin = clearance.street_level_near(tile, box(140, 121.1, 200, 121.3), 150.0, True, 0)
        self.assertIsNotNone(thin)
        self.assertLess(thin, 149.5)

    def test_the_street_is_measured_on_the_rendered_ground_mesh(self):
        from types import SimpleNamespace
        drawn = np.full((CELLS, CELLS), 1500, np.int16)
        drawn[:, 26:] = 1540  # the ground rises from 150 m at x = 100 m to 154 m at x = 104 m
        tile = SimpleNamespace(ctrl=[150000], drawn_base=lambda x, z, ground: max(150.0, ground), lowered=None,
                               lower=None, step=4, wet_edges=(False,) * 4, drawn=drawn)
        tile.ground_at = lambda px, pz: rtg.Tile.ground_at(tile, px, pz)
        tile.path_offset = lambda x, z, kind: rtg.Tile.path_offset(tile, x, z, kind)
        # a sliver centred at x = 102.2 m: the mesh reads 152.2 m there (the nearest 4 m sample said 154 m)
        level = clearance.street_level_near(tile, box(102.0, 121, 102.4, 135), 156.8, False, 0)
        self.assertAlmostEqual(level, 152.245, places=3)

    def test_a_sidewalk_eases_down_toward_a_curb_cut(self):
        from types import SimpleNamespace
        tile = SimpleNamespace(ctrl=[150000], drawn_base=lambda x, z, ground: max(150.0, ground), lowered=None,
                               lower=None, step=4, wet_edges=(False,) * 4, drawn=np.full((CELLS, CELLS), 1500, np.int16),
                               curb_segments=[(100.0, 100.0, 100.0, 140.0)])  # a curb cut along x = 100 m
        tile.ground_at = lambda px, pz: rtg.Tile.ground_at(tile, px, pz)
        tile.path_offset = lambda x, z, kind: rtg.Tile.path_offset(tile, x, z, kind)
        # street-worker.ts vector(): .045 m at the cut rising to .195 m at 2 m (a sliver at x = 100.3 m: .0675 m); a
        # carriageway keeps its .045 m
        self.assertAlmostEqual(clearance.street_level_near(tile, box(100.2, 110, 100.4, 130), 153.1, False, 1),
                               150.0675, places=4)
        self.assertAlmostEqual(clearance.street_level_near(tile, box(103, 110, 110, 130), 153.1, False, 1), 150.195,
                               places=3)
        self.assertAlmostEqual(clearance.street_level_near(tile, box(100.2, 110, 100.4, 130), 153.1, False, 0),
                               150.045, places=3)

    def test_street_paths_carry_the_sunken_flag_of_the_grader(self):
        ring = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]]
        streets = [[[0, ring], [1, ring], [0, ring]]] + [[]] * 10 + [[]]
        streets[11] = [2, [], []]
        paths = clearance.street_paths(streets)
        self.assertEqual([sunken for _, sunken in paths[0]], [False, True])
        self.assertEqual([sunken for _, sunken in paths[1]], [False])
        self.assertEqual([sunken for _, sunken in clearance.street_paths(streets[:11])[0]], [False, False])

    def test_a_sunken_road_is_not_cut_with_a_level_road_of_the_same_kind(self):
        # a building at 150 m over a level carriageway (8 m2) and a sunken one 5 m down (2 m2): one median over both
        # passed the level check and cut both; each path is now judged on its own height
        building = box(0, 0, 10, 10)
        level, sunken = box(-5, 0, 0.8, 10), box(9.8, 0, 15, 10)
        level_of = lambda overlap, low: 145.0 if low else 150.0
        keep, skipped = clearance.cut_for_kind(building, [(level, False), (sunken, True)], 2.0, 0.0, 3.0, 150.0,
                                               level_of)
        self.assertEqual(skipped, 1)
        self.assertEqual([path.bounds for path in keep], [level.bounds])
        self.assertEqual(clearance.cut_for_kind(building, [(box(9.9, 0, 15, 10), True)], 2.0, 0.0, 3.0, 150.0, level_of),
                         (None, 0))  # 1 m2: under the threshold

    def test_manifest_fields_are_top_level_only(self):
        text = '{"version":4,"bridges":[{"clearance":4.5}],"chunks":[]}\n'
        out = clearance.set_manifest_field(text, 'clearance', 3)
        self.assertEqual(json.loads(out), {'version': 4, 'bridges': [{'clearance': 4.5}], 'chunks': [], 'clearance': 3})
        self.assertTrue(out.endswith('}\n'))
        again = clearance.set_manifest_field(out, 'clearance', {'a': [1, 2]})
        self.assertEqual(json.loads(again)['clearance'], {'a': [1, 2]})
        self.assertEqual(json.loads(again)['bridges'], [{'clearance': 4.5}])


if __name__ == '__main__':
    unittest.main()
