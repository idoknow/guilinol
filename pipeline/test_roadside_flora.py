"""Roadside shrubs and flowers on raised verges (pipeline/roadside_flora.py, docs/trees.md section 6)."""
import gzip
import json
import math
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np

import roadside_flora

CELLS = 65
FIX = json.loads((Path(__file__).parent / 'fixes/zzzzz-roadside-flora.json').read_text(encoding='utf-8'))
BED = (12.0, 128.0)
ANCHOR = (12.0, 55.0, 12.0, 65.0)


def rect(kind, x0, x1, z0=0, z1=256):
    return [kind, [[x0 * 100, z0 * 100], [x1 * 100, z0 * 100], [x1 * 100, z1 * 100], [x0 * 100, z1 * 100]]]


def pack(path):
    """Flat 150 m tile: carriageway x 0..10 m, a raised verge (kind 4) x 10..14 m, sidewalk x 14..18 m; one tree bed
    on the verge at BED and one verge planter anchor (kind 5) along x = 12 m from z = 55 to 65 m."""
    ground = np.full((CELLS, CELLS), 1500, '<i2')
    water = np.full((CELLS, CELLS), -32768, '<i2')
    paths = [rect(0, 0, 10), rect(4, 10, 14), rect(2, 14, 18)]
    beds = [[round(BED[0] * 10), round(BED[1] * 10), 30, 0]]
    decor = [[5, 120, 600, round(math.pi / 2 * 100), 100]]
    streets = [paths, [], [], None, [], [150000, [0] * 35 * 35], [], beds, [], decor]
    body = json.dumps([[], streets], separators=(',', ':')).encode()
    blob = gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0) + ground.tobytes() + water.tobytes() + body,
                         mtime=0)
    (path / '104_39.glc').write_bytes(blob)
    manifest = {'chunks': [{'x': 0, 'z': 0, 'file': '104_39.glc', 'bytes': len(blob)}]}
    (path / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')


def plants(path):
    data = gzip.decompress((path / '104_39.flora').read_bytes())
    return [roadside_flora.RECORD.unpack_from(data, i) for i in range(0, len(data), roadside_flora.RECORD.size)]


class RoadsideFloraTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.world = Path(self.tmp.name)
        pack(self.world)

    def tearDown(self):
        self.tmp.cleanup()

    def test_plants_stay_on_the_verge_clear_of_bed_and_planter(self):
        summary = roadside_flora.apply(self.world, FIX)
        self.assertIn('on 1 tiles', summary)
        manifest = json.loads((self.world / 'manifest.json').read_text(encoding='utf-8'))
        self.assertEqual(manifest['chunks'][0]['flora'], '104_39.flora')
        rows = plants(self.world)
        self.assertGreater(len(rows), 300)  # 4 m x 256 m of verge
        edge = FIX['params']['edge']
        x0, z0, x1, z1 = ANCHOR
        for x, z, y, species, scale, seed, pad in rows:
            x, z = x / 100, z / 100
            self.assertTrue(10 + edge - 0.01 <= x <= 14 - edge + 0.01, x)
            self.assertGreater(math.hypot(x - BED[0], z - BED[1]), FIX['params']['bedClear'] - 0.01)
            along = min(max(z, z0), z1)
            self.assertGreater(math.hypot(x - x0, z - along), FIX['params']['planterClear'] - 0.01)
            self.assertAlmostEqual(y / 100, 150 + 0.195 - 0.04, delta=0.02)
            self.assertIn(species, range(8))
            self.assertTrue(86 <= scale <= 112)
            self.assertEqual(pad, 0)

    def test_bake_is_deterministic(self):
        roadside_flora.apply(self.world, FIX)
        first = (self.world / '104_39.flora').read_bytes()
        roadside_flora.apply(self.world, FIX)
        self.assertEqual(first, (self.world / '104_39.flora').read_bytes())

    def test_only_band_species_are_planted(self):
        roadside_flora.apply(self.world, FIX)
        rows = plants(self.world)
        counts = np.bincount([r[3] for r in rows], minlength=8)
        bands = FIX['params']['bands']
        used = {s for band in bands for s in band}
        self.assertTrue(set(np.flatnonzero(counts)) <= used)


if __name__ == '__main__':
    unittest.main()
