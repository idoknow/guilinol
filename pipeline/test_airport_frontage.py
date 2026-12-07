"""Regression tests for Liangjiang airport frontage leveling and viaduct parapets (IDOK-1177)."""
import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Point

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fixes
from airport_frontage import Deck, Forecourt
from landmarks.liangjiang_frontage import PARAPET, chains, simplify_3d


class AirportFrontageTest(unittest.TestCase):
    def test_forecourt_covers_doors_and_preserves_airside_and_t1(self):
        fix = fixes.load('airport-frontage')
        court = Forecourt(next(p for p in fix['places'] if p['params']['role'] == 'forecourt'))
        self.assertTrue(court.region.is_valid)
        self.assertGreaterEqual(court.feather, 20.0)
        # All six T2 arrivals doors stay at ~160.2 m inside the flat core.
        for x, z in [(-25495.33, 7390), (-25493.42, 7408), (-25492.63, 7426),
                     (-25492.89, 7444), (-25497.55, 7462), (-25503.25, 7480)]:
            self.assertAlmostEqual(float(court.weight(x, z)), 1.0, places=6)
            self.assertAlmostEqual(float(court.target(z)), 160.2, delta=0.03)
        # Landside problem corridors stay inside the leveled core.
        for x, z in [(-25494, 7178), (-25560, 7630), (-25408, 7840), (-25305, 7880), (-25271, 7473)]:
            self.assertTrue(court.region.contains(Point(x, z)), f'({x},{z}) not inside forecourt')
        # Airside masts, T1 jet bridges, T1 base wall, and z>=7930 south fences must remain completely untouched (w == 0).
        for label, x, z in [
            ('liangjiang_t1 east base', -25420.8, 6835.0),
            ('liangjiang_t1 west base', -25430.6, 6845.0),
            ('airside mast south-1', -25624.2, 7687.5),
            ('airside mast south-2', -25634.0, 7807.1),
            ('T1 bridgePivot', -25576.9, 7003.1),
            ('T1 bridgeFixed-1', -25568.4, 7004.0),
            ('T1 bridgeFixed-2', -25563.8, 6947.1),
            ('south exit fence', -25312.4, 7951.4),
        ]:
            self.assertEqual(float(court.weight(x, z)), 0.0, f'{label} ({x},{z}) leaked into forecourt feather')

    def test_deck_junctions_and_door_clearance(self):
        fix = fixes.load('airport-frontage')
        decks = {p['id']: Deck(p, fix) for p in fix['places'] if p['params']['role'] == 'deck'}
        t1, f3, kerb = decks['t1-departure-bridge'], decks['f3-departure-viaduct'], decks['t2-kerb-loop']
        for child, parent, end_idx in [(f3, t1, -1), (kerb, f3, 0), (kerb, f3, -1)]:
            pt = Point(child.line.coords[end_idx])
            s_c = 0.0 if end_idx == 0 else child.line.length
            s_p = parent.line.project(pt)
            self.assertAlmostEqual(float(child.height(s_c)), float(parent.height(s_p)), delta=0.05)
        door3 = Point(-25492.63, 7426.0)
        for d in (f3, kerb):
            y = float(d.height(d.line.project(door3)))
            self.assertGreaterEqual(y - 1.45 - 160.2, 5.2)

    def test_undirected_chains_joins_mixed_winding_edges(self):
        class StubDeck:
            id = 'd'
        d = StubDeck()
        p0 = np.array([0.0, 167.0, 0.0])
        p1 = np.array([0.0, 167.0, 2.0])
        p2 = np.array([0.0, 167.0, 4.0])
        p3 = np.array([0.0, 167.0, 6.0])
        inw = np.array([1.0, 0.0])
        edges = [(d, p0, p1, inw), (d, p2, p1, inw), (d, p2, p3, inw)]
        out = chains(edges)
        self.assertEqual(len(out), 1)
        self.assertEqual(len(out[0][1]), 4)

    def test_parapet_simplify_3d_tracks_vertical_ramp_curves(self):
        """Full-line 3D parapet profile along every deck must track Deck.height(s) + 1.1 within <= 0.08 m."""
        fix = fixes.load('airport-frontage')
        decks = [Deck(p, fix) for p in fix['places'] if p['params']['role'] == 'deck']
        max_err = 0.0
        max_seg_len = 0.0
        for d in decks:
            # Dense 2 m samples along the deck centreline, simulating packed deck edges on straight & curved ramps.
            ss = np.linspace(0.0, d.line.length, max(2, int(np.ceil(d.line.length / 2.0)) + 1))
            pts_3d = np.array([[d.line.interpolate(float(s)).x, float(d.height(s)), d.line.interpolate(float(s)).y]
                               for s in ss])
            xz, ys = simplify_3d(pts_3d, d)
            for k in range(len(xz) - 1):
                a, c = xz[k], xz[k + 1]
                seg_len = float(np.hypot(*(c - a)))
                max_seg_len = max(max_seg_len, seg_len)
                self.assertLessEqual(seg_len, 12.05, f'{d.id} segment too long: {seg_len:.2f} m')
                for frac in (0.0, 0.25, 0.5, 0.75, 1.0):
                    p = a + (c - a) * frac
                    parapet_top = ys[k] + (ys[k + 1] - ys[k]) * frac + PARAPET[0]
                    expected_top = float(d.height(d.line.project(Point(*p)))) + PARAPET[0]
                    err = abs(parapet_top - expected_top)
                    max_err = max(max_err, err)
                    self.assertLessEqual(err, 0.08, f'{d.id} parapet top err {err:.3f} m at {p}')
        self.assertLessEqual(max_err, 0.03)
        self.assertLessEqual(max_seg_len, 12.05)


if __name__ == '__main__':
    unittest.main()
