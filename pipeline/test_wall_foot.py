"""Wall foot cut around seated buildings (pipeline/wall_foot.py, docs/foundation-repair.md P1d)."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np

import wall_foot

CELLS = 65
# a 16 x 16 m building from x, z = 96 to 112 m on a 150 m base (dm), outline in tile-local cm
BUILDING = [1500, 1800, [[[9600, 9600], [11200, 9600], [11200, 11200], [9600, 11200]]], 0, 3, 7]


def pack(path, ground_dm, streets=None):
    """One dry tile at the origin (8 m ground mesh: no water, no road grid) holding BUILDING."""
    terrain = np.asarray(ground_dm, '<i2').tobytes()
    water = np.full((CELLS, CELLS), -32768, '<i2').tobytes()
    body = json.dumps([[BUILDING], streets or [[], [], [], None, [], None]], separators=(',', ':')).encode()
    blob = gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0) + terrain + water + body, mtime=0)
    (path / '104_39.glc').write_bytes(blob)
    heights = np.zeros((3, 3), '<i2')
    (path / 'heights.bin').write_bytes(heights.tobytes())
    (path / 'underlay.bin').write_bytes(heights.tobytes())
    manifest = {'extent': [0, 0, 256, 256], 'chunks': [{'x': 0, 'z': 0, 'file': '104_39.glc', 'bytes': len(blob)}],
                'overview': {'step': 128, 'heights': {'file': 'heights.bin', 'bytes': 18},
                             'underlay': {'file': 'underlay.bin', 'bytes': 18}}}
    (path / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')


def ground(path):
    data = gzip.decompress((path / '104_39.glc').read_bytes())
    return np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS).astype(int)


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

    def test_ground_beside_a_street_is_never_cut(self):
        g = np.full((CELLS, CELLS), 1500)
        g[:, 26:] = 1510
        # a 2 m footway along x = 113-115 m, right beside the east wall: the ground there meets its kerb
        footway = [[1, [[11300, 0], [11500, 0], [11500, 25600], [11300, 25600]]]]
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g, [footway, [], [], None, [], None])
            wall_foot.apply(world, {'params': PARAMS})
            cut = ground(world)
            self.assertTrue((cut[:, 28] == 1510).all())  # x = 112 m: its triangles reach the footway
            self.assertEqual(cut[26, 26], 1501)  # x = 104 m, mid-building: more than 1.5 m from the footway

    def test_a_building_buried_deeper_than_max_cut_is_left_alone(self):
        g = np.full((CELLS, CELLS), 1500)
        g[:, 26:] = 1540  # a 4 m bank: a data error, not a slope to cut
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, g)
            self.assertIn('nothing to do', wall_foot.apply(world, {'params': PARAMS}))
            self.assertTrue((ground(world) == g).all())


if __name__ == '__main__':
    unittest.main()
