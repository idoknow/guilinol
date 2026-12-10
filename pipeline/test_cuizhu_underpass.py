"""Unit tests for pipeline/cuizhu_underpass.py (IDOK-723)."""
import copy
import json
import tempfile
import unittest
from pathlib import Path

import cuizhu_underpass
import fixes


def _make_tunnel(way, nodes, p0, p1, half_width, open_cut=False):
    dx, dz = p1[0] - p0[0], p1[2] - p0[2]
    length = (dx * dx + dz * dz) ** 0.5
    return {
        'way': way,
        'nodes': list(nodes),
        'portals': [list(p0), list(p1)],
        'length': length,
        'halfWidth': half_width,
        'clearance': 4.5,
        'approach': 0,
        'openCut': open_cut,
        'openEnds': [length, 0] if open_cut else [0, 0],
        'mouths': [True, True],
        'pairedWidth': None,
        'stations': [[0.0, p0[1]], [length, p1[1]]],
    }


class CuizhuUnderpassTest(unittest.TestCase):
    def test_fix_file_validates_and_rejects_bad_params(self):
        fix = fixes.load('cuizhu-underpass')
        cuizhu_underpass.check(fix)

        bad_hw = copy.deepcopy(fix)
        bad_hw['places'][0]['params']['chords'][0]['halfWidth'] = 20.0
        with self.assertRaises(fixes.FixError):
            cuizhu_underpass.check(bad_hw)

        bad_cap = copy.deepcopy(fix)
        bad_cap['places'][0]['params']['ceilingCaps'][0]['xRange'] = [-2200.0, -2300.0]
        with self.assertRaises(fixes.FixError):
            cuizhu_underpass.check(bad_cap)

    def test_apply_caps_chords_sets_ceiling_caps_and_is_idempotent(self):
        fix = fixes.load('cuizhu-underpass')
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            # 680548455 runs E->W with hw=9.0 -> capped to 2.7 + ceilingCap;
            # 680548451 runs W->E with hw=2.2 (< 2.45) -> must NOT widen, still gets ceilingCap;
            # 690911289 keeps hw=3.25 untouched and gets ceilingCap;
            # 815082645 is openCut -> untouched (no width cap, no ceilingCap).
            bore_n = _make_tunnel(680548455, [11652039197, 11652039192],
                                  [-2208.17, 149.49, 1927.28], [-2302.65, 148.88, 1926.55], 9.0, False)
            approach_n = _make_tunnel(815082645, [11652039192, 7613466320],
                                      [-2302.65, 148.88, 1926.55], [-2357.07, 147.50, 1929.01], 3.532, True)
            bore_s = _make_tunnel(680548451, [11652039188, 11652039202],
                                  [-2301.28, 148.88, 1934.18], [-2208.02, 149.46, 1933.77], 2.2, False)
            bore_c = _make_tunnel(690911289, [11652039196, 11652039194],
                                  [-2208.33, 149.52, 1919.61], [-2303.58, 148.88, 1920.50], 3.25, False)
            tunnels = [bore_n, approach_n, bore_s, bore_c]
            cuizhu_underpass._rebuild_joints_for_nodes(tunnels, {11652039192})

            manifest = {
                'version': 4,
                'chunks': [],
                'tunnels': tunnels,
            }
            (world / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')) + '\n', encoding='utf-8', newline='')

            summary = cuizhu_underpass.apply(world, fix)
            self.assertIn('capped 1 tunnel chords', summary)
            self.assertIn('set ceilingCap on 3 covered bores', summary)

            m_after = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
            by_way = {t['way']: t for t in m_after['tunnels']}
            self.assertAlmostEqual(by_way[680548455]['halfWidth'], 2.7)
            self.assertAlmostEqual(by_way[680548451]['halfWidth'], 2.2)  # cap never widens
            self.assertAlmostEqual(by_way[690911289]['halfWidth'], 3.25)
            self.assertAlmostEqual(by_way[815082645]['halfWidth'], 3.532)
            self.assertNotIn('ceilingCap', by_way[815082645])

            # Check station projection for both E->W (680548455) and W->E (680548451) bores.
            for way_id in (680548455, 680548451, 690911289):
                lo, hi, cap_y = by_way[way_id]['ceilingCap']
                self.assertAlmostEqual(cap_y, 152.52)
                self.assertGreater(hi - lo, 50.0)
                self.assertGreater(lo, 5.0)
                self.assertLess(hi, by_way[way_id]['length'] - 5.0)

            # Second run must be byte-identical.
            m_bytes = (world / 'manifest.json').read_bytes()
            summary2 = cuizhu_underpass.apply(world, fix)
            self.assertIn('already clean', summary2)
            self.assertEqual((world / 'manifest.json').read_bytes(), m_bytes)
