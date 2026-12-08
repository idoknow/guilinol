"""Unit tests for pipeline/peak_reshape.py (IDOK-1217 B 段)."""
import gzip
import json
import os
import tempfile
import unittest
from pathlib import Path

import numpy as np

import fixes
import peak_reshape
from peak_setbacks import lod_positions
from test_peak_setbacks import _synthetic_world

FIX = {
    'fix': 'peak-reshape',
    'class': 'B',
    'step': 'peak_reshape',
    'params': {},
    'places': [{'id': 'peak-1', 'issue': 'IDOK-1217', 'osm': 'node/1', 'params': {'peak': '辅星山'}}],
}


def peaks_bytes(world):
    manifest = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    return gzip.decompress((world/manifest['peaks']['file']).read_bytes())


def guard(entry, data, cfg):
    """Silhouette guards for one peak in a shaped pack."""
    new = lod_positions(entry, entry['lods'][0], data)
    rings = new[:-1].reshape(12, 128, 3)
    center = np.array(entry['center'][::2])
    relief = float(entry['center'][1]) - float(entry['baseHeight'])
    reach = np.hypot(rings[1, :, 0] - center[0], rings[1, :, 2] - center[1])
    col_ang = np.arctan2(rings[1, :, 2] - center[1], rings[1, :, 0] - center[0])
    lobes = peak_reshape.lobe_layout(cfg, reach, col_ang)
    return peak_reshape.shape_quality(rings, center, relief, lobes)


class PeakReshapeTest(unittest.TestCase):
    def setUp(self):
        self.world = _synthetic_world(with_sectors=True)
        self.before = peaks_bytes(self.world)
        self.manifest = json.loads((self.world/'manifest.json').read_text(encoding='utf-8'))
        self.entry = next(e for e in self.manifest['peaks']['entries'] if e['name'] == '辅星山')

    def apply(self):
        return peak_reshape.apply(self.world, FIX)

    def test_check_rejects_model_skipped_and_unknown_peaks(self):
        profiles = json.loads((Path(__file__).parent/'peak-profiles.json').read_text(encoding='utf-8'))
        names = {p['name'] for p in profiles}
        self.assertIn('独秀峰', names)
        for peak, message in [('象鼻山', 'model'), ('伏波山', 'dedicated'), ('没有这座山', 'not in pipeline/peaks.json')]:
            fix = {'fix': 'peak-reshape', 'places': [{'id': 'p', 'params': {'peak': peak}}]}
            with self.assertRaises(fixes.FixError) as caught:
                peak_reshape.check(fix)
            self.assertIn(message, str(caught.exception))

    def test_topology_and_ring_zero_one_are_unchanged(self):
        self.apply()
        after = peaks_bytes(self.world)
        near, far = self.entry['lods']
        for lod in (near, far):
            head, cols = lod['offset'], lod['vertices']
            self.assertEqual(self.before[lod['indexOffset']:head], after[lod['indexOffset']:head])
            # Ring 0/1 positions (the first two columns) stay bit-identical.
            self.assertEqual(self.before[head:head + 2*128*6] if lod is near else
                             self.before[head:head + 2*32*6], after[head:head + 2*128*6] if lod is near else
                             after[head:head + 2*32*6])
            self.assertEqual(lod['vertices'], cols)
        old = lod_positions(self.entry, near, self.before)
        new = lod_positions(self.entry, near, after)
        moved = np.any(old != new, axis=1)[:-1].reshape(12, 128)
        self.assertFalse(moved[:2].any())
        self.assertTrue(moved[2:].any())

    def test_columns_never_grow_past_ring_one(self):
        self.apply()
        entry = self.entry
        new = lod_positions(entry, entry['lods'][0], peaks_bytes(self.world))
        rings = new[:-1].reshape(12, 128, 3)
        center = np.array(entry['center'][::2])
        reach = np.hypot(*(rings[:, :, [0, 2]] - center).transpose(2, 0, 1))
        self.assertTrue(np.all(reach[2:] <= reach[1] + 1e-6), (reach[2:].max() - reach[1]).max())

    def test_apply_twice_moves_no_vertex(self):
        self.apply()
        once = peaks_bytes(self.world)
        self.apply()
        self.assertEqual(once, peaks_bytes(self.world))

    def test_apex_matches_the_profile_height(self):
        self.apply()
        entry = self.entry
        new = lod_positions(entry, entry['lods'][0], peaks_bytes(self.world))
        apex = new[-1]
        self.assertLessEqual(abs(apex[1] - entry['center'][1]), 0.5)
        self.assertLessEqual(np.hypot(apex[0] - entry['center'][0], apex[2] - entry['center'][2]), 0.5)

    def test_sub_lobes_are_scaled_into_the_footprint(self):
        """Lobes shrink by (ring-1 radius / plan radius) and fade near the edge."""
        cfg = {
            'plan': {'lengthM': 200.0, 'widthM': 100.0, 'longAxisAzimuth': 90.0},
            'lobes': [
                {'name': '主峰', 'dx': 0.0, 'dz': 0.0, 'heightFraction': 1.0, 'radiusM': 40.0},
                {'name': '近边', 'dx': 95.0, 'dz': 0.0, 'heightFraction': 0.6, 'radiusM': 30.0},
                {'name': '出界', 'dx': 0.0, 'dz': 60.0, 'heightFraction': 0.5, 'radiusM': 20.0},
            ],
        }
        reach = np.full(128, 25.0)
        col_ang = np.linspace(-np.pi, np.pi, 128, endpoint=False)
        lobes = peak_reshape.lobe_layout(cfg, reach, col_ang)
        self.assertEqual([lobe['name'] for lobe in lobes], ['近边', '出界'])
        edge, outside = lobes
        # 近边 sits along +x: the plan radius there is 100 m, the pack has 25 m.
        self.assertAlmostEqual(edge['scale'], 0.25, places=9)
        self.assertAlmostEqual(edge['dx'], 23.75, places=9)
        self.assertAlmostEqual(edge['radiusM'], 7.5, places=9)
        # Clearance 1.25 m out of a 7.5 m radius leaves 1/6 of the heightFraction.
        self.assertAlmostEqual(edge['heightFraction'], 0.1, places=9)
        # 出界 lies on the plan ellipse, so it is scaled to the ring and faded to 0.
        self.assertAlmostEqual(outside['heightFraction'], 0.0, places=9)
        self.assertLessEqual(np.hypot(outside['dx'], outside['dz']), 25.0 + 1e-9)

    def test_no_needles_on_the_synthetic_pack(self):
        """Adjacent columns within 0.15 and no column dips towards the apex."""
        self.apply()
        data = peaks_bytes(self.world)
        profiles = peak_reshape.profiles()
        for entry in self.manifest['peaks']['entries']:
            cfg = profiles.get(entry['name'])
            if not cfg or entry['name'] in peak_reshape.SKIP:
                continue
            step, offenders, drops = guard(entry, data, cfg)
            self.assertLessEqual(step, 0.15 + 1e-9,
                                 f'{entry["name"]}: adjacent step {step:.3f} at {offenders}')
            self.assertFalse(drops, f'{entry["name"]}: non-monotone columns {drops}')

    def test_no_needles_for_every_profile_peak(self):
        """Same guards over a real pack: set GLOL_WORLD=<dir> or use public/world."""
        world = os.environ.get('GLOL_WORLD') or ('public/world' if Path('public/world/manifest.json').exists() else '')
        if not world:
            self.skipTest('set GLOL_WORLD=<world dir> to audit all 24 peaks')
        folder = Path(world)
        manifest = json.loads((folder/'manifest.json').read_text(encoding='utf-8'))
        data = gzip.decompress((folder/manifest['peaks']['file']).read_bytes())
        profiles = peak_reshape.profiles()
        seen = 0
        for entry in manifest['peaks']['entries']:
            cfg = profiles.get(entry['name'])
            if not cfg or entry['name'] in peak_reshape.SKIP or not entry.get('lods'):
                continue
            if entry['lods'][0]['vertices'] != 1537:
                continue
            step, offenders, drops = guard(entry, data, cfg)
            seen += 1
            self.assertLessEqual(step, 0.15 + 1e-9,
                                 f'{entry["name"]}: adjacent step {step:.3f} at {offenders}')
            self.assertFalse(drops, f'{entry["name"]}: non-monotone columns {drops}')
        self.assertGreaterEqual(seen, 20, f'only {seen} peaks audited in {world}')

    def test_lod1_keeps_its_rings_and_reuses_lod0_heights(self):
        self.apply()
        after = peaks_bytes(self.world)
        near = lod_positions(self.entry, self.entry['lods'][0], after)
        far = lod_positions(self.entry, self.entry['lods'][1], after)
        before_far = lod_positions(self.entry, self.entry['lods'][1], self.before)
        self.assertTrue(np.array_equal(far[:64], before_far[:64]))
        rings = near[:-1].reshape(12, 128, 3)
        center = np.array(self.entry['center'][::2])
        r1 = np.hypot(*(before_far[32:64][:, [0, 2]] - center).T)
        for j, k in enumerate(peak_reshape.RING_LEVELS):
            if k <= 1:
                continue
            block = far[j*32:(j+1)*32]
            self.assertTrue(np.allclose(block[:, 1], rings[k][::4, 1]))
            self.assertTrue(np.all(np.hypot(*(block[:, [0, 2]] - center).T) <= r1 + 1e-6))


if __name__ == '__main__':
    unittest.main()
