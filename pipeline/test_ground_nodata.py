"""Unit tests for pipeline/ground_nodata.py (IDOK-1214, IDOK-1242)."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np

import ground_nodata

DRY = -32768
FLOOR_DM = 500


def _tile_bytes(terrain, water=None, underlay=None):
    terrain = np.asarray(terrain, dtype='<i2')
    water = np.full((65, 65), DRY, dtype='<i2') if water is None else np.asarray(water, dtype='<i2')
    collision = json.dumps([[], [[], [], [], [], [], None]], separators=(',', ':')).encode()
    header = struct.pack('<4s5I', b'GL04', 0, 0, len(collision), 0, 0)
    tail = b'' if underlay is None else np.asarray(underlay, dtype='<i2').tobytes()
    return gzip.compress(header + terrain.tobytes() + water.tobytes() + collision + tail, compresslevel=5, mtime=0)


def _world(tiles):
    """tiles: list of (name, ox, oz, terrain[, water]). Returns a mini world folder."""
    folder = Path(tempfile.mkdtemp())
    chunks = []
    for spec in tiles:
        name, ox, oz, terrain = spec[0], spec[1], spec[2], spec[3]
        water = spec[4] if len(spec) > 4 else None
        gz = _tile_bytes(terrain, water=water, underlay=terrain)
        (folder / name).write_bytes(gz)
        chunks.append({'x': ox, 'z': oz, 'file': name, 'bytes': len(gz)})
    (folder / 'manifest.json').write_text(json.dumps({'version': 4, 'chunks': chunks}), encoding='utf-8')
    return folder


def _terrain(folder, name):
    raw = gzip.decompress((folder / name).read_bytes())
    return np.frombuffer(raw, '<i2', 65 * 65, 24).reshape(65, 65)


class SpikeHelperTest(unittest.TestCase):
    def test_flags_isolated_pit(self):
        field = np.full((65, 65), 1570.0)
        field[25, 56] = 917.0  # 91.7 m on a 157 m plateau (IDOK-1242)
        dry = np.ones((65, 65), dtype=bool)
        mask = ground_nodata._spikes(field, dry)
        self.assertEqual(int(mask.sum()), 1)
        self.assertTrue(mask[25, 56])

    def test_ignores_smooth_slope_and_broad_valley(self):
        dry = np.ones((65, 65), dtype=bool)
        slope = np.tile(np.arange(65, dtype=float) * 30, (65, 1))  # 3 m per 4 m cell, gentle
        self.assertEqual(int(ground_nodata._spikes(slope, dry).sum()), 0)
        valley = np.full((65, 65), 1570.0)
        valley[20:30, 20:30] -= 250  # broad 25 m depression spans many cells
        self.assertEqual(int(ground_nodata._spikes(valley, dry).sum()), 0)

    def test_ignores_wet_cell(self):
        field = np.full((65, 65), 1570.0)
        field[25, 56] = 917.0
        dry = np.ones((65, 65), dtype=bool)
        dry[25, 56] = False  # riverbed, not a DEM artifact
        self.assertEqual(int(ground_nodata._spikes(field, dry).sum()), 0)

    def test_needs_enough_valid_neighbours(self):
        field = np.full((65, 65), np.nan)
        field[25, 56] = 917.0
        field[25, 55] = 1570.0  # only one valid neighbour
        dry = np.ones((65, 65), dtype=bool)
        self.assertEqual(int(ground_nodata._spikes(field, dry).sum()), 0)


class ApplyTest(unittest.TestCase):
    def _artifact_world(self):
        plateau = np.full((65, 65), 1570, dtype='<i2')
        center = plateau.copy()
        center[22:26, 56:63] = -32768  # DEM no-data patch touching the east edge
        center[25, 56] = 917  # residual spike nudged above the floor (IDOK-1242)
        tiles = []
        for dx in (-256, 0, 256):
            for dz in (-256, 0, 256):
                name = f'{dx}_{dz}.glc'
                tiles.append((name, dx, dz, center if (dx, dz) == (0, 0) else plateau.copy()))
        return _world(tiles)

    def test_fills_nodata_and_residual_spike(self):
        folder = self._artifact_world()
        fix = {'params': {'floor': 50.0, 'iterations': 3000}}
        ground_nodata.apply(folder, fix)
        filled = _terrain(folder, '0_0.glc')
        self.assertGreaterEqual(int(filled.min()), 1400)  # no pit left
        self.assertGreater(int(filled[25, 56]), 1500)  # spike raised to the plateau
        self.assertFalse((filled < FLOOR_DM).any())

    def test_a_valley_crossing_the_tile_edge_is_not_a_pit(self):
        # 109_40 on the dev pack: a bottom-edge cell 23 m under its five in-tile neighbours, where the ground goes on
        # down into the tile to the south. The window fill (with the southern tile) leaves it; the check after the fill
        # must judge it the same way and not stop the step
        plateau = np.full((65, 65), 2000, dtype='<i2')
        own = plateau.copy()
        own[10:12, 10:12] = -32768  # a no-data hole elsewhere, so the tile is filled at all
        own[64, 18] = 1762
        south = plateau.copy()
        south[0, 18] = 1762
        south[1:4, 16:21] = 1700  # the valley continues south
        tiles = []
        for dx in (-256, 0, 256):
            for dz in (-256, 0, 256):
                grid = own if (dx, dz) == (0, 0) else south if (dx, dz) == (0, 256) else plateau.copy()
                tiles.append((f'{dx}_{dz}.glc', dx, dz, grid))
        folder = _world(tiles)
        ground_nodata.apply(folder, {'params': {'floor': 50.0, 'iterations': 3000}})
        filled = _terrain(folder, '0_0.glc')
        self.assertFalse((filled < FLOOR_DM).any())
        self.assertEqual(int(filled[64, 18]), 1762)

    def test_an_edge_cell_left_alone_by_the_filled_cells_is_raised(self):
        # an edge sample with only two valid neighbours is not judged a spike before the fill; once the no-data cells
        # beside it are filled it is a lone pit, and the check after the fill must see that across the window
        own = np.full((65, 65), 2000, dtype='<i2')
        own[64, 18] = 917
        own[63, 17:20] = -32768
        folder = _world([('0_0.glc', 0, 0, own)])
        ground_nodata.apply(folder, {'params': {'floor': 50.0, 'iterations': 3000}})
        filled = _terrain(folder, '0_0.glc')
        self.assertFalse((filled < FLOOR_DM).any())
        self.assertGreater(int(filled[64, 18]), 1900)

    def test_a_seam_pit_is_judged_by_the_tile_s_own_copy(self):
        # the shared seam sample [0, 18] of the tile and [64, 18] of the tile to its north are two copies: the tile's
        # own copy is a 108 m pit, the neighbour's is on the plateau. The tile writes its own copy, so it is judged by it
        plateau = np.full((65, 65), 2000, dtype='<i2')
        own = plateau.copy()
        own[10:12, 10:12] = -32768
        own[0, 18] = 917
        tiles = [(f'{dx}_{dz}.glc', dx, dz, own if (dx, dz) == (0, 0) else plateau.copy())
                 for dx in (-256, 0, 256) for dz in (-256, 0, 256)]
        folder = _world(tiles)
        ground_nodata.apply(folder, {'params': {'floor': 50.0, 'iterations': 3000}})
        self.assertGreater(int(_terrain(folder, '0_0.glc')[0, 18]), 1900)

    def test_a_tile_with_holes_in_its_underlay_only_is_filled(self):
        terrain = np.full((65, 65), 1570, dtype='<i2')
        underlay = terrain.copy()
        underlay[30:33, 30:33] = -32768
        folder = Path(tempfile.mkdtemp())
        gz = _tile_bytes(terrain, underlay=underlay)
        (folder / '0_0.glc').write_bytes(gz)
        (folder / 'manifest.json').write_text(json.dumps({'version': 4, 'chunks': [
            {'x': 0, 'z': 0, 'file': '0_0.glc', 'bytes': len(gz)}]}), encoding='utf-8')
        ground_nodata.apply(folder, {'params': {'floor': 50.0, 'iterations': 3000}})
        raw = gzip.decompress((folder / '0_0.glc').read_bytes())
        filled = np.frombuffer(raw[-65 * 65 * 2:], '<i2').reshape(65, 65)
        self.assertFalse((filled < FLOOR_DM).any())
        self.assertEqual(int(filled[31, 31]), 1570)

    def test_clean_tile_untouched(self):
        plateau = np.full((65, 65), 1570, dtype='<i2')
        folder = _world([('0_0.glc', 0, 0, plateau)])
        before = (folder / '0_0.glc').read_bytes()
        ground_nodata.apply(folder, {'params': {'floor': 50.0}})
        self.assertEqual((folder / '0_0.glc').read_bytes(), before)


if __name__ == '__main__':
    unittest.main()