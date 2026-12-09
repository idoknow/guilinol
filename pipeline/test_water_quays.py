"""Quay walls along high urban banks (pipeline/water_quays.py, docs/foundation-repair.md P3-3)."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np

import tile_json
import water_quays

CELLS = 65
DRY = -32768


def pack(path, street_x0, street_x1):
    """One tile: a river west of x = 96 m (water 145 m, bed 143 m), a bank at 150 m east of it, and a north-south
    street from street_x0 to street_x1 m on a flat road control at 150 m."""
    ground = np.full((CELLS, CELLS), 1500, '<i2')
    water = np.full((CELLS, CELLS), DRY, '<i2')
    ground[:, :24] = 1430  # samples 0..23 (x < 96 m) are river bed
    water[:, :24] = 1450
    road = [[0, [[street_x0 * 100, 0], [street_x1 * 100, 0], [street_x1 * 100, 25600], [street_x0 * 100, 25600]]]]
    streets = [road, [], [], None, [], [150000, [0] * 35 * 35]]
    body = json.dumps([[], streets], separators=(',', ':')).encode()
    blob = gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0) + ground.tobytes() + water.tobytes() + body,
                         mtime=0)
    (path / '104_39.glc').write_bytes(blob)
    heights = np.zeros((3, 3), '<i2')
    (path / 'heights.bin').write_bytes(heights.tobytes())
    (path / 'underlay.bin').write_bytes(heights.tobytes())
    manifest = {'extent': [0, 0, 256, 256], 'chunks': [{'x': 0, 'z': 0, 'file': '104_39.glc', 'bytes': len(blob)}],
                'overview': {'step': 128, 'heights': {'file': 'heights.bin', 'bytes': 18},
                             'underlay': {'file': 'underlay.bin', 'bytes': 18}}}
    (path / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')


def read(path):
    data, _, _, collision = tile_json.read(path / '104_39.glc')
    ground = np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS)
    quays = np.asarray(collision[11], float).reshape(-1, 3, 3) / 100 if len(collision) > 11 and collision[11] else None
    return ground, quays


class QuayTest(unittest.TestCase):
    def test_a_high_bank_beside_a_street_gets_a_quay_and_deep_water_at_its_foot(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 100, 106)
            self.assertIn('quay wall', water_quays.apply(world, {'params': {}}))
            ground, quays = read(world)
            self.assertIsNotNone(quays)
            # the wall runs north-south on the crest line x = 96 m, 0.6 m thick toward the water
            xs = quays[:, :, 0]
            self.assertAlmostEqual(xs.max(), 96, places=2)
            self.assertAlmostEqual(xs.min(), 95.4, places=2)
            self.assertAlmostEqual(quays[:, :, 1].max(), 150.9, places=2)  # crest + 0.9 m parapet
            self.assertAlmostEqual(quays[:, :, 1].min(), 143.5, places=2)  # water - 1.5 m
            # the wet row in front sinks (5 m x (4 m / 0.5 m - 1) = 35 m, capped at maxDepth 20 m); dry ground stays
            self.assertTrue((ground[1:-1, 23] == 1450 - 200).all())
            self.assertTrue((ground[:, 24:] == 1500).all())
            self.assertTrue((ground[:, :22] == 1430).all())
            # a second run changes nothing
            before = (world / '104_39.glc').read_bytes()
            water_quays.apply(world, {'params': {}})
            self.assertEqual((world / '104_39.glc').read_bytes(), before)

    def test_a_street_drawn_out_over_the_bank_keeps_its_edge_and_the_wall_stands_under_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 95, 104)
            water_quays.apply(world, {'params': {}})
            _, quays = read(world)
            self.assertIsNotNone(quays)
            # the wall's inner face stands at the street edge (x = 95 m), and a slab at the crest fills the gap
            walls = quays[np.ptp(quays[:, :, 1], axis=1) > 1]
            self.assertAlmostEqual(walls[:, :, 0].max(), 95, places=6)
            slab = quays[(np.ptp(quays[:, :, 1], axis=1) < 0.01) & (np.abs(quays[:, :, 1] - 149.95).max(axis=1) < 0.01)]
            self.assertTrue(len(slab))

    def test_no_quay_far_from_any_street(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 200, 206)
            water_quays.apply(world, {'params': {}})
            ground, quays = read(world)
            self.assertIsNone(quays)
            self.assertTrue((ground[:, :24] == 1430).all())


if __name__ == '__main__':
    unittest.main()
