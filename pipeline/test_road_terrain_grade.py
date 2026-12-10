"""Road terrain grading on the 4 m mesh (pipeline/road_terrain_grade.py, docs/foundation-repair.md P2-1/P2-2)."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import numpy as np

import road_terrain_grade as rtg

CELLS = 65


def pack(path, ground_dm, streets, rail_cuts=(), water_dm=None):
    """A one-tile pack at the origin with the given 65 x 65 ground (dm) and street list, dry unless water_dm."""
    terrain = np.asarray(ground_dm, '<i2').tobytes()
    water = (np.full((CELLS, CELLS), -32768, '<i2') if water_dm is None else np.asarray(water_dm, '<i2')).tobytes()
    body = json.dumps([[], streets, [], [], [], [], list(rail_cuts)], separators=(',', ':')).encode()
    blob = gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0) + terrain + water + body, mtime=0)
    (path / '104_39.glc').write_bytes(blob)
    heights = np.zeros((3, 3), '<i2')
    (path / 'heights.bin').write_bytes(heights.tobytes())
    (path / 'underlay.bin').write_bytes(heights.tobytes())
    manifest = {'extent': [0, 0, 256, 256], 'chunks': [{'x': 0, 'z': 0, 'file': '104_39.glc', 'bytes': len(blob)}],
                'overview': {'step': 128, 'heights': {'file': 'heights.bin', 'bytes': 18},
                             'underlay': {'file': 'underlay.bin', 'bytes': 18}}}
    (path / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')


def drawn(path, entry_mesh):
    """Ground (dm grid) and mesh step the client would use for the packed tile."""
    data = gzip.decompress((path / '104_39.glc').read_bytes())
    grid = np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS).astype(np.float64)
    return grid, 4 if entry_mesh == 4 else 8


def render(grid, step, x, z):
    """world.ts ground mesh at (x, z), interior points only (no edge interpolation)."""
    k = step // 4
    col, row = int(x // step), int(z // step)
    u, v = x / step - col, z / step - row
    a, b = grid[row * k, col * k], grid[row * k, (col + 1) * k]
    c, d = grid[(row + 1) * k, col * k], grid[(row + 1) * k, (col + 1) * k]
    return (a + (b - a) * u + (c - a) * v if u + v <= 1 else d + (c - d) * (1 - u) + (b - d) * (1 - v)) / 10


# a 6 m wide carriageway running north-south through the middle of the tile
ROAD = [[0, [[12900, 0], [13500, 0], [13500, 25600], [12900, 25600]]]]


class RefineTest(unittest.TestCase):
    def test_the_station_blend_is_the_street_workers(self):
        # station-road-surface.ts height(): a 6 m half-width station road at 146 m; 4 m off its centre line the base
        # (max(control 160 m, ground 150 m) = 160 m) is blended half way to it: 153 m
        road = [0, 0, 100, 0, 6, 146, 146]
        self.assertAlmostEqual(rtg.station_height([road], 50, 4, 160), 153)
        self.assertAlmostEqual(rtg.station_height([road], 50, 1, 160), 146)  # in the core: the station level
        self.assertAlmostEqual(rtg.station_height([road], 50, 7, 160), 160)  # outside the road: the base
        # protected main pavement (null levels) within 4.1 m of its edge cancels the blend, fading out over 4 m
        main = [0, 10, 100, 10, 2, None, None]
        self.assertAlmostEqual(rtg.station_height([road, main], 50, 4, 160), 160)
        self.assertAlmostEqual(rtg.station_height([road, main], 50, 1, 160), 146 + 14 * (1 - .725))
        # a graded segment never lifts the street above the base, and is cancelled on protected pavement
        graded = [0, 0, 100, 0, 6, 170, 170, 1]
        self.assertAlmostEqual(rtg.station_height([graded], 50, 1, 160), 160)
        self.assertAlmostEqual(rtg.station_height([[0, 0, 100, 0, 6, 150, 150, 1]], 50, 1, 160), 150)
        # the tile method blends max(control, ground)
        tile = SimpleNamespace(ctrl=None, station_segments=[road])
        self.assertAlmostEqual(rtg.Tile.drawn_base(tile, 50, 4, 150.0), 148)

    def test_refined_tile_draws_the_same_ground_before_grading(self):
        rng = np.random.default_rng(3)
        ground = 1500 + rng.integers(-20, 20, (CELLS, CELLS))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            pack(path, ground, [ROAD, [], [], None, [], [0, [0] * 35 * 35]])
            grade = rtg.Grade(path, {})
            tile = next(iter(grade.tiles.values()))
            self.assertEqual(tile.step, 4)
            refined = tile.drawn.astype(np.float64)
            for x, z in rng.uniform(9, 247, (200, 2)):
                self.assertAlmostEqual(render(refined, 4, x, z), render(ground.astype(np.float64), 8, x, z), delta=0.051)

    def test_rail_cut_tiles_keep_the_8_m_mesh(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            pack(path, np.full((CELLS, CELLS), 1500), [ROAD, [], [], None, [], [0, [0] * 35 * 35]], rail_cuts=[[100, 14900]])
            tile = next(iter(rtg.Grade(path, {}).tiles.values()))
            self.assertEqual(tile.step, 8)


class GradeTest(unittest.TestCase):
    def test_ground_beside_a_street_over_a_dip_rises_only_near_it(self):
        # ground at 150 m, the road spline at 151.5 m: the street stands 1.5 m over the ground
        ground = np.full((CELLS, CELLS), 1500)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            pack(path, ground, [ROAD, [], [], None, [], [151500, [0] * 35 * 35]])
            rtg.apply(path, {'params': {}})
            manifest = json.loads((path / 'manifest.json').read_text(encoding='utf-8'))
            entry = manifest['chunks'][0]
            self.assertEqual(entry.get('mesh'), 4)
            grid, step = drawn(path, entry.get('mesh'))
            lift = grid[32] - 1500
            xs = np.arange(CELLS) * 4.0
            distance = np.maximum(np.maximum(129 - xs, xs - 135), 0)
            self.assertTrue((lift[distance <= 1] >= 14).all(), lift)  # the ground meets the street edge
            self.assertTrue((lift[distance > 6] == 0).all(), lift)  # no platform beyond 6 m (audit T)
            # a second grading finds nothing to do
            again = rtg.Grade(path, {})
            self.assertEqual(next(iter(again.tiles.values())).step, 4)


class PressTest(unittest.TestCase):
    @staticmethod
    def sunken(path, level):
        """An underpass approach (street section 11) drawn at `level` m through 150 m ground, east of the centre."""
        path_ring = [[14000, 12000], [24000, 12000], [24000, 13600], [14000, 13600]]
        lower = [0, [[0, 128], [256, 128], [256, 140], [0, 140]], [[128, 128, level, 1], [256, 128, level, 1]]]
        streets = [[[0, path_ring]], [], [], None, [], [150000, [0] * 35 * 35], [], [], [], [], [], lower]
        pack(path, np.full((CELLS, CELLS), 1500), streets)
        rtg.apply(path, {'params': {}})
        return drawn(path, json.loads((path / 'manifest.json').read_text(encoding='utf-8'))['chunks'][0].get('mesh'))

    def test_ground_is_pressed_under_a_sunken_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            grid, step = self.sunken(Path(tmp), 149.0)
            top = 149.0 + rtg.KIND_OFFSET[0]
            for x in np.arange(141.5, 239, 3.0):
                for z in (121.5, 128.5, 135.5):
                    self.assertLessEqual(render(grid, step, x, z), top - 0.049, (x, z))
            # the ground away from the path keeps its level
            self.assertEqual(grid[10, 10], 1500)
            self.assertEqual(grid[32, 20], 1500)

    def test_a_sunken_path_at_a_tile_corner_leaves_the_tile_border(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            ring = [[0, 23600], [2000, 23600], [2000, 25600], [0, 25600]]
            lower = [0, [[0, 236], [20, 236], [20, 256], [0, 256]], [[0, 246, 149.0, 1], [20, 246, 149.0, 1]]]
            streets = [[[0, ring]], [], [], None, [], [150000, [0] * 35 * 35], [], [], [], [], [], lower]
            pack(path, np.full((CELLS, CELLS), 1500), streets)
            rtg.apply(path, {'params': {}})
            grid, _ = drawn(path, None)
            self.assertTrue((grid[64, :] == 1500).all() and (grid[:, 0] == 1500).all())
            self.assertLess(grid[61, 2], 1500)  # the interior under the path is pressed

    def test_a_path_deep_under_the_ground_is_a_covered_underpass(self):
        with tempfile.TemporaryDirectory() as tmp:
            grid, _ = self.sunken(Path(tmp), 147.0)
            self.assertTrue((grid == 1500).all())


class ShoreEmbankTest(unittest.TestCase):
    def test_a_riverside_street_over_a_low_bank_gets_an_embankment_and_an_inland_one_stays_a_flyover(self):
        import shore_embank
        # a river west of x = 96 m (water 144 m, bed 142 m), the bank at 145 m; two 6 m streets on a 151.5 m road
        # control, 6.5 m over the bank: one at x 100-106 m beside the river, one at x 200-206 m, 104 m inland
        ground = np.full((CELLS, CELLS), 1450)
        water = np.full((CELLS, CELLS), -32768)
        ground[:, :24], water[:, :24] = 1420, 1440
        roads = [[0, [[x0, 0], [x0 + 600, 0], [x0 + 600, 25600], [x0, 25600]]] for x0 in (10000, 20000)]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            pack(path, ground, [[[0, *roads[0][1:], *roads[1][1:]]], [], [], None, [], [151500, [0] * 35 * 35]],
                 water_dm=water)
            rtg.apply(path, {'params': {}})
            graded, _ = drawn(path, 4)
            self.assertTrue((graded == ground).all())  # z-road-terrain-grade: both are flyovers, nothing rises
            self.assertIn('samples raised', shore_embank.apply(path, {'params': {'embankReach': 12, 'embankDeck': 20}}))
            grid, _ = drawn(path, 4)
            # the samples beside and under the riverside street rise to it: the bank edge to the 151.5 m street,
            # the samples under it to its 151.49 m ceiling
            self.assertTrue((grid[1:-1, 24:27] >= 1510).all(), grid[32, 22:30])
            self.assertTrue((grid <= 1515).all())
            self.assertTrue((grid[:, 25:27] <= 1514).all())
            self.assertTrue((grid[:, :24] == 1420).all())  # the water stays
            self.assertTrue((grid[:, 40:] == 1450).all())  # the inland street stays a flyover (IDOK-1171)
            lift = np.frombuffer(gzip.decompress((path / '104_39.grade').read_bytes()), np.uint8).reshape(CELLS, CELLS)
            self.assertTrue((lift[1:-1, 25] >= 60).all())
            # a second run finds the embankment at grade
            self.assertIn('nothing to do', shore_embank.apply(path, {'params': {'embankReach': 12, 'embankDeck': 20}}))


class RegradeTest(unittest.TestCase):
    def test_pack_graded_on_the_8_m_mesh_is_regraded_like_a_fresh_one(self):
        import regrade
        rng = np.random.default_rng(5)
        ground = 1500 + rng.integers(-15, 15, (CELLS, CELLS))
        streets = [ROAD, [], [], None, [], [151500, [0] * 35 * 35]]
        with tempfile.TemporaryDirectory() as old_tmp, tempfile.TemporaryDirectory() as new_tmp:
            old, new = Path(old_tmp), Path(new_tmp)
            pack(old, ground, streets)
            pack(new, ground, streets)
            rtg.apply(old, {'params': {'fineMesh': False}})  # the published pack: graded on the 8 m mesh
            entry = json.loads((old / 'manifest.json').read_text(encoding='utf-8'))['chunks'][0]
            self.assertTrue(entry.get('grade') and not entry.get('mesh'))
            rtg.apply(new, {'params': {}})
            self.assertIn('re-graded', regrade.apply(old, {}))
            entry = json.loads((old / 'manifest.json').read_text(encoding='utf-8'))['chunks'][0]
            self.assertEqual(entry.get('mesh'), 4)
            self.assertEqual((old / 'manifest.json').read_text(encoding='utf-8').count('"grade"'), 1)
            np.testing.assert_array_equal(drawn(old, 4)[0], drawn(new, 4)[0])
            lift = lambda path: gzip.decompress((path / '104_39.grade').read_bytes())
            self.assertEqual(lift(old), lift(new))
            # a second run finds nothing graded on the 8 m mesh
            self.assertIn('nothing to do', regrade.apply(old, {}))

    def test_regrade_lowers_the_overview_where_the_old_lift_is_gone(self):
        import regrade
        road = [[0, [[13600, 0], [14200, 0], [14200, 25600], [13600, 25600]]]]  # 136-142 m: off the 128 m sample
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, np.full((CELLS, CELLS), 1500), [road, [], [], None, [], [151500, [0] * 35 * 35]])
            for name in ('heights.bin', 'underlay.bin'):
                (world / name).write_bytes(np.full((3, 3), 1500, '<i2').tobytes())
            rtg.apply(world, {'params': {'fineMesh': False}})  # the 8 m mesh lifts the vertex at 128 m
            overview = lambda name: np.frombuffer((world / name).read_bytes(), '<i2').reshape(3, 3)
            self.assertEqual(overview('heights.bin')[1, 1], 1515)
            regrade.apply(world, {})  # the 4 m mesh does not: ground and overview both come back down
            self.assertEqual(drawn(world, 4)[0][32, 32], 1500)
            self.assertEqual(overview('heights.bin')[1, 1], 1500)
            self.assertEqual(overview('underlay.bin')[1, 1], 1500)

    def test_regrade_counts_a_shared_edge_lift_once_in_the_overview(self):
        # two tiles share the edge column at x = 256 m and both took an old lift there; the overview must follow the
        # ground the regrade leaves at that column, not the two lifts added together
        import regrade
        ctrl = [150600, [0] * 35 * 35]
        roads = {'104_39.glc': (0, [[24500, 0], [25100, 0], [25100, 25600], [24500, 25600]]),
                 '105_39.glc': (256, [[500, 0], [1100, 0], [1100, 25600], [500, 25600]])}
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            chunks = []
            for name, (x, ring) in roads.items():
                body = json.dumps([[], [[[0, ring]], [], [], None, [], ctrl], [], [], [], [], []], separators=(',', ':'))
                blob = gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0)
                                     + np.full((CELLS, CELLS), 1500, '<i2').tobytes()
                                     + np.full((CELLS, CELLS), -32768, '<i2').tobytes() + body.encode(), mtime=0)
                (world / name).write_bytes(blob)
                chunks.append({'x': x, 'z': 0, 'file': name, 'bytes': len(blob)})
            for name in ('heights.bin', 'underlay.bin'):
                (world / name).write_bytes(np.full((3, 5), 1500, '<i2').tobytes())
            manifest = {'extent': [0, 0, 512, 256], 'chunks': chunks,
                        'overview': {'step': 128, 'heights': {'file': 'heights.bin', 'bytes': 30},
                                     'underlay': {'file': 'underlay.bin', 'bytes': 30}}}
            (world / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')
            rtg.apply(world, {'params': {'fineMesh': False}})
            regrade.apply(world, {})
            edge = []
            for name, column in (('104_39.glc', CELLS - 1), ('105_39.glc', 0)):
                data = gzip.decompress((world / name).read_bytes())
                edge.append(np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS)[::32, column])
            np.testing.assert_array_equal(edge[0], edge[1])
            for name in ('heights.bin', 'underlay.bin'):
                overview = np.frombuffer((world / name).read_bytes(), '<i2').reshape(3, 5)
                np.testing.assert_array_equal(overview[:, 2], edge[0], err_msg=name)

    def test_regrade_adds_to_the_lift_record_of_tiles_it_keeps(self):
        # a rail-cut tile stays on the 8 m mesh and is not restored; lift added on top of its old lift is recorded
        # on top of the old record, so the .grade file still says how far the ground stands above the original
        rng = np.random.default_rng(6)
        ground = 1500 + rng.integers(-15, 15, (CELLS, CELLS))
        ground[:, :] -= np.abs(np.arange(CELLS) - 33)[None, :] * 2  # falls away on both sides of the road
        streets = [ROAD, [], [], None, [], [151500, [0] * 35 * 35]]
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, ground, streets, rail_cuts=[[0, 0]])
            rtg.apply(world, {'params': {'fineMesh': False, 'maxLift': 0.5}})
            grade = rtg.Grade(world, {}, restore=True)
            self.assertFalse(grade.restored)
            grade.raise_ground(); grade.settle(); grade.write()
            now = drawn(world, 8)[0]
            lift = np.frombuffer(gzip.decompress((world / '104_39.grade').read_bytes()), np.uint8).reshape(CELLS, CELLS)
            self.assertGreater(lift.max(), 5)
            np.testing.assert_array_equal(lift, np.clip(now - ground, 0, 255))


if __name__ == '__main__':
    unittest.main()
