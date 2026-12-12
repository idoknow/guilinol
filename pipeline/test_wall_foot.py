"""Wall foot cut around seated buildings (pipeline/wall_foot.py, docs/foundation-repair.md P1d)."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np
from shapely import Point, Polygon

import wall_foot

CELLS = 65
# a 16 x 16 m building from x, z = 96 to 112 m on a 150 m base (dm), outline in tile-local cm
BUILDING = [1500, 1800, [[[9600, 9600], [11200, 9600], [11200, 11200], [9600, 11200]]], 0, 3, 7]


def pack(path, ground_dm, streets=None, buildings=None, terrain_dm=None):
    """One dry tile at the origin (8 m ground mesh: no water, no road grid) holding BUILDING. With `terrain_dm` the
    tile carries an underlay: `ground_dm` is the drawn grid (segment 11) and `terrain_dm` segment 3."""
    drawn = np.asarray(ground_dm, '<i2')
    terrain = np.asarray(ground_dm if terrain_dm is None else terrain_dm, '<i2').tobytes()
    water = np.full((CELLS, CELLS), -32768, '<i2').tobytes()
    body = json.dumps([buildings or [BUILDING], streets or [[], [], [], None, [], None]], separators=(',', ':')).encode()
    underlay = b'' if terrain_dm is None else drawn.tobytes()
    blob = gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0) + terrain + water + body + underlay,
                         mtime=0)
    (path / '104_39.glc').write_bytes(blob)
    heights = np.ascontiguousarray(drawn[::32, ::32])  # the 128 m overview samples the drawn ground
    (path / 'heights.bin').write_bytes(heights.tobytes())
    (path / 'underlay.bin').write_bytes(heights.tobytes())
    manifest = {'extent': [0, 0, 256, 256], 'chunks': [{'x': 0, 'z': 0, 'file': '104_39.glc', 'bytes': len(blob)}],
                'overview': {'step': 128, 'heights': {'file': 'heights.bin', 'bytes': 18},
                             'underlay': {'file': 'underlay.bin', 'bytes': 18}}}
    (path / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')


def ground(path):
    data = gzip.decompress((path / '104_39.glc').read_bytes())
    return np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS).astype(int)


def drawn(path):
    data = gzip.decompress((path / '104_39.glc').read_bytes())
    return np.frombuffer(data[-CELLS * CELLS * 2:], '<i2').reshape(CELLS, CELLS).astype(int)


def overview(path):
    return np.frombuffer((path / 'heights.bin').read_bytes(), '<i2').reshape(3, 3).astype(int)


def footprint(x0, z0, x1, z1, base=1500):
    """A building part with an axis-aligned outline, tile-local metres, on `base` dm."""
    return [base, base + 300, [[[x0 * 100, z0 * 100], [x1 * 100, z0 * 100], [x1 * 100, z1 * 100], [x0 * 100, z1 * 100]]],
            0, 3, 7]


PARAMS = {'streetReach': 1.5, 'cutAbove': 0.2, 'clear': 0.05, 'maxCut': 2.5, 'reach': 6.0}


class WallFootTest(unittest.TestCase):
    def setUp(self):
        self._coverage = wall_foot.ab.landmark_coverage
        wall_foot.ab.landmark_coverage = lambda *args: []  # no landmark models in a test pack

    def tearDown(self):
        wall_foot.ab.landmark_coverage = self._coverage

    def test_the_ground_burying_the_uphill_wall_is_cut_to_the_base_near_the_building_only(self):
        # the ground rises 1 m east of x = 100 m: the building's east half stands in a 1 m bank
        g = np.full((CELLS, CELLS), 1500)
        g[:, 26:] = 1510
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g)
            self.assertIn('ground samples cut', wall_foot.apply(world, {'params': PARAMS}))
            cut = ground(world)
            # the 8 m mesh vertices at x = 104 and 112 m along the building (z 96-112 m) come down to 150.1 m
            self.assertTrue((cut[24:29:2, 26:29:2] == 1501).all(), cut[22:31:2, 24:31:2])
            # x = 120 m is more than `reach` (6 m) from the footprint: the bank stays there, and everywhere else
            self.assertTrue((cut[:, 30:] == 1510).all())
            self.assertTrue((cut[:20] == g[:20]).all())
            # a second run finds the wall foot clear
            self.assertIn('nothing to do', wall_foot.apply(world, {'params': PARAMS}))

    def _footway_cut(self, ctrl, station=None):
        g = np.full((CELLS, CELLS), 1500)
        g[:, 26:] = 1510
        # a 2 m footway along x = 113-115 m, right beside the east wall, with control level `ctrl` m
        footway = [[1, [[11300, 0], [11500, 0], [11500, 25600], [11300, 25600]]]]
        streets = [footway, [], [], None, [], None if ctrl is None else [round(ctrl * 1000), [0] * 35 * 35]]
        if station is not None:  # a station road along x = 114 m: (width m, level m)
            width, level, *graded = station  # graded: a carriageway drawn at min(level, base)
            streets += [[] for _ in range(14 - len(streets))] + [[[114, 0, 114, 256, width, level, level, *graded]]]
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g, streets)
            wall_foot.apply(world, {'params': PARAMS})
            return ground(world)

    def test_ground_a_street_is_held_up_to_is_never_cut(self):
        # the footway's control level is the bank's (151 m): the grading brought the ground up to its kerb
        for ctrl in (151.0, None):  # no control grid: the street level is not known, leave the ground
            cut = self._footway_cut(ctrl)
            # x = 112 m along the building and beyond (z 88-120 m): its triangles reach the footway
            self.assertTrue((cut[22:31, 28] == 1510).all(), (ctrl, cut[22:31, 28]))
        self.assertEqual(cut[26, 26], 1501)  # x = 104 m, mid-building: more than 1.5 m from the footway

    def test_ground_a_street_lies_on_comes_down_with_the_cut_to_its_control_level(self):
        # control level 149 m: the worker draws the footway on the 151 m bank, and on the cut ground once it is cut
        cut = self._footway_cut(149.0)
        self.assertTrue((cut[24:29, 28] == 1501).all(), cut[22:31, 28])
        # control level 150.6 m: the cut stops there, so the footway does not stand over the ground
        cut = self._footway_cut(150.6)
        self.assertTrue((cut[24:29, 28] == 1506).all(), cut[22:31, 28])

    def test_ground_a_station_road_is_drawn_on_comes_down_only_to_its_level(self):
        # 8 m wide: the footway lies 7 m inside it, where the worker draws the station road at 150.6 m whatever the
        # ground; the ground beside it comes down to that level (the control level, 149 m, is lower)
        cut = self._footway_cut(149.0, (8, 150.6))
        self.assertTrue((cut[24:29, 28] == 1506).all(), cut[22:31, 28])
        # a graded carriageway is drawn at min(150.6 m, base): over 150.6 m of ground it stays at its level
        cut = self._footway_cut(149.0, (8, 150.6, 7))
        self.assertTrue((cut[24:29, 28] == 1506).all(), cut[22:31, 28])
        # 4.5 m wide: the footway lies in the 4 m edge where the road blends with the ground: left at any height
        cut = self._footway_cut(149.0, (4.5, 150.6))
        self.assertTrue((cut[22:31, 28] == 1510).all(), cut[22:31, 28])

    def test_a_station_road_below_the_control_level_or_without_a_grid_holds_the_ground_at_its_own_level(self):
        # the control level (152 m) stands over the road's own level (150.6 m): the ground comes down to the road
        cut = self._footway_cut(152.0, (8, 150.6))
        self.assertTrue((cut[24:29, 28] == 1506).all(), cut[22:31, 28])
        # no control grid (an 8 m mesh tile: every other sample is a vertex): the road is still drawn at its own
        # level, the ground comes down to it (it stood held at any height before)
        cut = self._footway_cut(None, (8, 150.6))
        self.assertTrue((cut[24:29:2, 28] == 1506).all(), cut[22:31, 28])

    def test_a_station_segment_without_levels_is_an_ordinary_street(self):
        # drawn at the base: the footway's control rule holds (as with no station road), not a level 100 m up
        self.assertTrue((self._footway_cut(149.0, (8, None)) == self._footway_cut(149.0)).all())
        self.assertTrue((self._footway_cut(151.0, (8, None))[22:31, 28] == 1510).all())

    def test_station_cells_count_without_a_kerb_path(self):
        mask = wall_foot.station_mask([[114, 0, 114, 256, 8, 150.6, 150.6]])
        self.assertTrue(mask[100, 107] and mask[100, 120] and not mask[100, 105] and not mask[100, 122])

    def test_a_building_buried_deeper_than_max_cut_is_left_alone(self):
        g = np.full((CELLS, CELLS), 1500)
        g[:, 26:] = 1540  # a 4 m bank: a data error, not a slope to cut
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g)
            self.assertIn('nothing to do', wall_foot.apply(world, {'params': PARAMS}))
            self.assertTrue((ground(world) == g).all())

    def test_a_cut_on_an_underlay_tile_takes_section_3_and_the_overview_down_with_it(self):
        # segment 3 (the DEM) stands 0.5 m over the drawn ground: the walk collider stands on the higher of the two,
        # so a cut that left segment 3 alone would keep walkers at the old height over the cut
        g = np.full((CELLS, CELLS), 1500)
        g[:, 32:] = 1510  # a 1 m bank east of x = 128 m, under a building from 124 to 140 m
        dem = g + 5
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g, buildings=[footprint(124, 124, 140, 140)], terrain_dm=dem)
            self.assertIn('ground samples cut', wall_foot.apply(world, {'params': PARAMS}))
            low, dem_after = drawn(world), ground(world)
            cut = low < g
            self.assertTrue(cut[32, 32], low[30:37:2, 30:37:2])  # x, z = 128 m: inside the footprint
            self.assertTrue((dem_after[cut] == low[cut]).all())
            self.assertTrue((dem_after[~cut] == dem[~cut]).all())
            # the overview sample at x, z = 128 m (the fallback collider) follows the cut down
            self.assertEqual(overview(world)[1, 1], low[32, 32])

    def test_a_cut_leaves_section_3_where_it_already_stood_below_the_cut(self):
        g = np.full((CELLS, CELLS), 1500)
        g[:, 32:] = 1510
        dem = g - 20  # the DEM 2 m under the drawn ground: below the cut (150.1 m) on the bank too
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g, buildings=[footprint(124, 124, 140, 140)], terrain_dm=dem)
            wall_foot.apply(world, {'params': PARAMS})
            cut = drawn(world) < g
            self.assertTrue(cut.any())
            self.assertTrue((ground(world) == dem).all())

    def test_reach_predicts_the_cut_the_step_makes(self):
        # the seat plans with wall_foot.Reach: what it predicts at each wall-foot sample is what the step then cuts.
        # The level half stands 0.2 m over the base: over the cut target but not buried (cutAbove), so it comes down
        # only where a buried sample's triangle reaches it - a prediction that took every sample as buried would cut
        # it everywhere. The building runs from x = 80 to 112 m so its west end lies two 8 m cells from the bank
        building = footprint(80, 96, 112, 112)
        g = np.full((CELLS, CELLS), 1502)
        g[:, 26:] = 1510
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g, buildings=[building])
            entry = json.loads((world / 'manifest.json').read_text())['chunks'][0]
            fx, fz = wall_foot.wall_samples(building[2], PARAMS.get('edgeStep', 0.5))

            def sample(reach):
                tile = next(iter(reach.grade.tiles.values()))
                gidx, gw = reach.grade.mesh(tile)
                ids, bary = wall_foot.rtg.triangles_at(tile.step, fx, fz)
                return reach.grade.render(gidx, gw, ids, bary, reach.grade.g)

            reach = wall_foot.Reach(world, PARAMS)
            cuts = reach.part(entry, 0)
            before = sample(reach)
            predicted = reach.relief(cuts, before - 150, 1500, 0)
            self.assertGreater(predicted.max(), 0.8)
            # moved 3 m down, the bank and the level ground alike stand more than maxCut over the new base: no cut
            self.assertEqual(reach.relief(cuts, before - 150, 1500, -30).max(), 0)
            self.assertTrue(((before - 150 > 0.15) & (predicted == 0)).any())  # level ground left at 0.2 m
            wall_foot.apply(world, {'params': PARAMS})
            np.testing.assert_allclose(before - sample(wall_foot.Reach(world, PARAMS)), predicted, atol=1e-9)

    def test_a_cut_stays_within_reach_of_a_turned_footprint(self):
        # a diamond 32 m across centred on x, z = 112 m: its box reaches past its corners further than `reach`
        g = np.full((CELLS, CELLS), 1500)
        g[:, 28:] = 1510
        diamond = [1500, 1800, [[[11200, 9600], [12800, 11200], [11200, 12800], [9600, 11200]]], 0, 3, 7]
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g, buildings=[diamond])
            params = {**PARAMS, 'reach': 3.0}  # an 8 m mesh vertex in the box beside a turned edge lies 5.7 m off
            wall_foot.apply(world, {'params': params})
            lines, columns = np.nonzero(ground(world) < g)
            self.assertTrue(len(lines))
            shape = Polygon([(112, 96), (128, 112), (112, 128), (96, 112)])
            far = [(c * 4, r * 4) for r, c in zip(lines, columns)
                   if shape.distance(Point(c * 4, r * 4)) > params['reach']]
            self.assertEqual(far, [])

    def test_two_buildings_never_cut_a_shared_vertex_deeper_than_max_cut(self):
        # A on 150 m takes the 152 m ground down 1.9 m; B next to it on 148 m would need 3.9 m (over maxCut), and
        # must not take the vertex they share on down from A's cut
        g = np.full((CELLS, CELLS), 1520)
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g, buildings=[footprint(96, 96, 112, 112), footprint(112, 96, 128, 112, base=1480)])
            wall_foot.apply(world, {'params': PARAMS})
            after = ground(world)
            self.assertLessEqual(int((g - after).max()), round(PARAMS['maxCut'] * 10))
            self.assertEqual(after[26, 26], 1501)  # A's own vertex, x, z = 104 m, still cut

    def test_cuts_that_do_not_settle_stop_the_step_without_writing(self):
        g = np.full((CELLS, CELLS), 1500)
        g[:, 26:] = 1510
        rounds = wall_foot.MAX_ROUNDS
        wall_foot.MAX_ROUNDS = 1  # one round cuts; the round that would confirm nothing moves never runs
        try:
            with tempfile.TemporaryDirectory() as tmp:
                world = Path(tmp)
                pack(world, g)
                with self.assertRaises(SystemExit):
                    wall_foot.apply(world, {'params': PARAMS})
                self.assertTrue((ground(world) == g).all())
        finally:
            wall_foot.MAX_ROUNDS = rounds

    def test_a_missing_landmark_model_stops_the_step_without_writing(self):
        g = np.full((CELLS, CELLS), 1500)
        g[:, 26:] = 1510
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g)
            manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
            manifest['landmarks'] = [{'id': 'gone', 'file': 'landmarks/no-such-model.glb', 'position': [0, 0, 0]}]
            (world / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')
            with self.assertRaises(SystemExit):
                wall_foot.apply(world, {'params': PARAMS})
            self.assertTrue((ground(world) == g).all())

    def test_a_chunk_named_outside_the_world_is_refused_before_anything_is_written(self):
        g = np.full((CELLS, CELLS), 1500)
        g[:, 26:] = 1510
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp) / 'world'
            world.mkdir()
            pack(world, g)
            # a crafted manifest whose chunk lies beside the pack: the step must not write there
            (world / '104_39.glc').rename(Path(tmp) / 'outside.glc')
            text = (world / 'manifest.json').read_text(encoding='utf-8')
            (world / 'manifest.json').write_text(text.replace('"104_39.glc"', '"../outside.glc"'), encoding='utf-8')
            before = (Path(tmp) / 'outside.glc').read_bytes()
            with self.assertRaises(ValueError):
                wall_foot.apply(world, {'params': PARAMS})
            self.assertEqual((Path(tmp) / 'outside.glc').read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
