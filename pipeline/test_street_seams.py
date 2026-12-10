"""Street seams (pipeline/street_seams.py, docs/foundation-repair.md P2-6): grid-less tiles take their neighbours' edge."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np

import street_seams as seams
from road_terrain_grade import eval_ctrl

CELLS = 65


def tile_bytes(ground_dm, streets):
    terrain = np.full((CELLS, CELLS), ground_dm, '<i2').tobytes()
    water = np.full((CELLS, CELLS), -32768, '<i2').tobytes()
    body = json.dumps([[], streets], separators=(',', ':')).encode()
    return gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0) + terrain + water + body, mtime=0)


def pack(path, tiles):
    """tiles: {(x, z): (ground dm, streets)}"""
    chunks = []
    for (x, z), (ground, streets) in tiles.items():
        name = f'{x // 256 + 104}_{z // 256 + 39}.glc'
        blob = tile_bytes(ground, streets)
        (path / name).write_bytes(blob)
        chunks.append({'x': x, 'z': z, 'file': name, 'bytes': len(blob)})
    (path / 'manifest.json').write_text(json.dumps({'chunks': chunks}), encoding='utf-8')


def ctrl_of(path, name):
    data = gzip.decompress((path / name).read_bytes())
    size = struct.unpack_from('<I', data, 12)[0]
    streets = json.loads(data[24 + 2 * 2 * CELLS * CELLS:24 + 2 * 2 * CELLS * CELLS + size])[1]
    return streets[5] if len(streets) > 5 else None


PATH = [[0, [[1000, 1000], [2000, 1000], [2000, 2000]]]]


class StreetSeamsTest(unittest.TestCase):
    def test_gridless_tile_matches_neighbour_edge_and_falls_to_ground(self):
        # west tile: road grid at 151.0 m everywhere; east tile: streets on 150.0 m ground, no grid
        grid = [151000, [0] * 35 * 35]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            pack(path, {(0, 0): (1500, [PATH, [], [], None, [], grid]),
                        (256, 0): (1500, [PATH, [], [], None, []])})
            result = seams.run(path)
            self.assertEqual(result['tiles'], ['105_39'])
            ctrl = ctrl_of(path, '105_39.glc')
            z = np.arange(8.0, 248.0, 8.0)
            # the shared edge: both tiles evaluate the same level and the same slope
            west = eval_ctrl(grid, np.full_like(z, 256.0), z)
            east = eval_ctrl(ctrl, np.zeros_like(z), z)
            np.testing.assert_allclose(east, west, atol=1e-3)
            np.testing.assert_allclose(eval_ctrl(ctrl, np.full_like(z, 0.5), z), eval_ctrl(grid, np.full_like(z, 256.5), z), atol=2e-3)
            # 16 m in the spline is under the east tile's ground, so its streets lie on the ground as before
            self.assertTrue((eval_ctrl(ctrl, np.full_like(z, 16.0), z) < 150.0).all())
            # the west tile is untouched, and a second run changes nothing
            self.assertEqual(ctrl_of(path, '104_39.glc'), grid)
            self.assertEqual(seams.run(path)['tiles'], [])

    def test_tiles_without_streets_or_neighbouring_grid_stay(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            pack(path, {(0, 0): (1500, [[], [], [], None, []]),
                        (512, 0): (1500, [PATH, [], [], None, []])})
            self.assertEqual(seams.run(path)['tiles'], [])
            self.assertIsNone(ctrl_of(path, '106_39.glc'))


if __name__ == '__main__':
    unittest.main()
