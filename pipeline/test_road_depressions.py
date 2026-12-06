"""Unit tests for pipeline/road_depressions.py (IDOK-671)."""
import copy
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np

import fixes
import road_depressions


def _synthetic_world(with_underlay=True, with_wet=False):
    """Build a minimal 2-tile GL04 world with a DEM bowl under a flat 155.0 m roadCtrl."""
    folder = Path(tempfile.mkdtemp())
    ctrl_base_mm = 155000
    ctrl_deltas = [0] * (35 * 35)

    def make_tile(name, ox, oz, buildings, trees):
        terrain = np.full((65, 65), 1550, dtype='<i2')
        # Carve a 1.0 m bowl around world x in [220..280], z in [100..160] (straddling x=256 seam!)
        xs = ox + np.arange(65) * 4
        zs = oz + np.arange(65) * 4
        xx, zz = np.meshgrid(xs, zs)
        dist = np.hypot(xx - 252.0, zz - 128.0)
        bowl = np.clip((36.0 - dist) / 16.0, 0.0, 1.0)
        terrain -= np.rint(bowl * 10.0).astype('<i2')
        underlay = terrain.copy()
        # Add a synthetic peak cell outside the bowl on terrain only (to prove underlay/terrain separation).
        if ox == 0:
            terrain[4, 4] = 1800
        water = np.full((65, 65), -32768, dtype='<i2')
        if with_wet and ox == 0:
            # Mark one cell inside the bowl as wet (must NEVER be lifted).
            water[32, 60] = 1545
            terrain[32, 60] = 1520
            underlay[32, 60] = 1520

        streets = [[], [], [], [], [], [ctrl_base_mm, ctrl_deltas]]
        collision = json.dumps([buildings, streets], separators=(',', ':')).encode()
        header = struct.pack('<4s5I', b'GL04', 0, 0, len(collision), 0, 0)
        tail = underlay.tobytes() if with_underlay else b''
        raw = header + terrain.tobytes() + water.tobytes() + collision + tail
        gz = gzip.compress(raw, compresslevel=5, mtime=0)
        (folder / name).write_bytes(gz)

        tbuf = b''.join(struct.pack('<HHhBBBBbb', *t) for t in trees)
        (folder / name.replace('.glc', '.trees')).write_bytes(gzip.compress(tbuf, mtime=0))
        return {'x': ox, 'z': oz, 'file': name, 'bytes': len(gz)}

    # Building inside the bowl at local [232..240, 116..124] (original ground = 154.0 m) with base 154.3 m
    bld_ring = [[23200, 11600], [24000, 11600], [24000, 12400], [23200, 12400]]
    b0 = [[1543, 1600, [bld_ring], 0, 2, 1, [], [], 0]]
    # Ground tree inside the bowl at (256, 128) -> local (252, 132) and slope tree at (248, 132)
    t0 = [
        (25200, 13200, 1540, 1, 100, 0, 0, 0, 0),
        (24800, 13200, 1540, 1, 100, 0, 0, 40, 0),
    ]
    c0 = make_tile('0_0.glc', 0, 0, b0, t0)
    c1 = make_tile('1_0.glc', 256, 0, [], [])

    overview = np.full((9, 17), 1550, dtype='<i2')
    overview[4, 8] = 1540  # world (256, 128) on step=32 grid
    overview.tofile(folder / 'overview.i16')
    overview.tofile(folder / 'underlay.i16')
    packed = gzip.compress(overview.tobytes(), mtime=0)
    (folder / 'underlay-packed.bin').write_bytes(packed)

    manifest = {
        'version': 4,
        'extent': [0, 0, 512, 256],
        'bbox': [25.27, 110.29, 25.29, 110.31],
        'overview': {
            'step': 32,
            'heights': {'file': 'overview.i16', 'bytes': overview.nbytes},
            'underlay': {'file': 'underlay.i16', 'bytes': overview.nbytes},
            'packedUnderlay': {'file': 'underlay-packed.bin', 'bytes': len(packed)},
            'texture': {'file': 'overview.png', 'bytes': 0},
        },
        'chunks': [c0, c1],
    }
    (folder / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')) + '\n')
    return folder


class RoadDepressionsTest(unittest.TestCase):
    def test_check_validates_params_and_geometry(self):
        good = {
            'fix': 'road-depressions',
            'class': 'B',
            'step': 'road_depressions',
            'summary': '示例',
            'crs': 'world',
            'params': {'clearance': 0.06, 'feather': 8.0, 'buildingPad': 1.5, 'buildingSlope': 0.075},
            'places': [{
                'id': 'demo-bowl',
                'issue': 'IDOK-671',
                'note': '测试',
                'geometry': {'type': 'Polygon', 'coordinates': [[[210, 90], [290, 90], [290, 170], [210, 170], [210, 90]]]},
            }],
        }
        fixes.validate(good, 'road-depressions')
        road_depressions.check(good)

        for bad_params in [
            {'clearance': -0.01},
            {'clearance': 0.8},
            {'clearance': True},
            {'feather': -1},
            {'buildingPad': -0.5},
            {'buildingSlope': 0},
            {'buildingSlope': 0.8},
        ]:
            bad = copy.deepcopy(good)
            bad['places'][0]['params'] = bad_params
            with self.assertRaises(fixes.FixError):
                road_depressions.check(bad)

        bad_geom = copy.deepcopy(good)
        bad_geom['places'][0]['geometry'] = {'type': 'LineString', 'coordinates': [[210, 90], [290, 170]]}
        with self.assertRaises(fixes.FixError):
            road_depressions.check(bad_geom)

    def test_lifts_seam_protects_building_wet_and_is_idempotent(self):
        world = _synthetic_world(with_underlay=True, with_wet=True)
        fix = {
            'fix': 'road-depressions',
            'class': 'B',
            'step': 'road_depressions',
            'summary': '测试',
            'crs': 'world',
            'params': {'clearance': 0.06, 'feather': 8.0, 'buildingPad': 1.5, 'buildingSlope': 0.075},
            'places': [{
                'id': 'seam-bowl',
                'issue': 'IDOK-671',
                'note': '跨块测试洼地',
                'geometry': {'type': 'Polygon', 'coordinates': [[[208, 88], [296, 88], [296, 168], [208, 168], [208, 88]]]},
            }],
        }
        summary = road_depressions.apply(world, fix)
        self.assertIn('2 tiles', summary)
        self.assertIn('1 trees', summary)  # only the ground tree moves; slope tree stays untouched

        # Read both tiles back and verify shared seam x=256 (col 64 of 0_0 == col 0 of 1_0).
        raw0 = gzip.decompress((world / '0_0.glc').read_bytes())
        raw1 = gzip.decompress((world / '1_0.glc').read_bytes())
        t0 = np.frombuffer(raw0, '<i2', 4225, 24).reshape(65, 65)
        t1 = np.frombuffer(raw1, '<i2', 4225, 24).reshape(65, 65)
        u0 = np.frombuffer(raw0, '<i2', 4225, len(raw0) - 8450).reshape(65, 65)
        u1 = np.frombuffer(raw1, '<i2', 4225, len(raw1) - 8450).reshape(65, 65)

        # Seam consistency across tile border
        np.testing.assert_array_equal(t0[:, 64], t1[:, 0])
        np.testing.assert_array_equal(u0[:, 64], u1[:, 0])
        # Bowl center (252, 128 -> col 63, row 32) lifted from 1540 to floor((155.0 - 0.06) * 10) = 1549
        self.assertEqual(int(u0[32, 63]), 1549)
        self.assertEqual(int(t0[32, 63]), 1549)
        # Wet cell (240, 128 -> col 60, row 32) stays untouched at 1520
        self.assertEqual(int(t0[32, 60]), 1520)
        self.assertEqual(int(u0[32, 60]), 1520)
        # Peak cell outside bowl stays untouched at 1800
        self.assertEqual(int(t0[4, 4]), 1800)
        # Building interior cell (236, 120 -> col 59, row 30) starts at 1540 and is capped at building base 1543
        self.assertEqual(int(u0[30, 59]), 1543)

        # Ground tree lifted; slope tree untouched
        trees = np.frombuffer(gzip.decompress((world / '0_0.trees').read_bytes()), np.uint8).reshape(-1, 12)
        ys = trees[:, 4:6].copy().view('<i2')[:, 0]
        self.assertGreater(int(ys[0]), 1540)
        self.assertEqual(int(ys[1]), 1540)

        # Overview knot at (256, 128) updated to 1549
        ov = np.fromfile(world / 'overview.i16', '<i2').reshape(9, 17)
        self.assertEqual(int(ov[4, 8]), 1549)

        # Strict idempotency: running a second time changes 0 cells and keeps every file byte-identical
        snap = {p.name: p.read_bytes() for p in world.iterdir() if p.is_file()}
        again = road_depressions.apply(world, fix)
        self.assertEqual(again, '0 tiles, 0 cells raised, 0 trees, 0 grass')
        for name, before_bytes in snap.items():
            self.assertEqual((world / name).read_bytes(), before_bytes, f'{name} changed on second apply')

    def test_feather_band_is_strictly_idempotent(self):
        """A cell in the partial feather band (0 < w < 1) must not creep upward on re-apply."""
        world = _synthetic_world(with_underlay=True, with_wet=False)
        # Tight polygon whose 16 m feather band overlaps the deep bowl (dist < 20 -> orig = 1540).
        fix = {
            'fix': 'road-depressions',
            'class': 'B',
            'step': 'road_depressions',
            'summary': '羽化带幂等测试',
            'crs': 'world',
            'params': {'clearance': 0.06, 'feather': 16.0, 'buildingPad': 1.5, 'buildingSlope': 0.075},
            'places': [{
                'id': 'tight-feather',
                'issue': 'IDOK-671',
                'note': '羽化带跨洼地',
                'geometry': {'type': 'Polygon', 'coordinates': [[[236, 112], [268, 112], [268, 144], [236, 144], [236, 112]]]},
            }],
        }
        first = road_depressions.apply(world, fix)
        self.assertNotIn(', 0 cells raised', first)
        snap = {p.name: p.read_bytes() for p in world.iterdir() if p.is_file()}
        second = road_depressions.apply(world, fix)
        self.assertEqual(second, '0 tiles, 0 cells raised, 0 trees, 0 grass')
        for name, before_bytes in snap.items():
            self.assertEqual((world / name).read_bytes(), before_bytes, f'{name} drifted on second apply')


if __name__ == '__main__':
    unittest.main()
