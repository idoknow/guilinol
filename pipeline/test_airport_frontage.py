"""Regression tests for Liangjiang airport frontage leveling and viaduct parapets (IDOK-1177)."""
import json
import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Point

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fixes
from airport_frontage import Deck, Forecourt
from landmarks.liangjiang_frontage import chains


class AirportFrontageTest(unittest.TestCase):
    def test_forecourt_covers_doors_and_outer_approaches(self):
        fix = fixes.load('airport-frontage')
        court = Forecourt(next(p for p in fix['places'] if p['params']['role'] == 'forecourt'))
        self.assertTrue(court.region.is_valid)
        self.assertGreaterEqual(court.feather, 25.0)
        # All six T2 arrivals doors stay at 160.2 m inside the flat core.
        for x, z in [(-25495.33, 7390), (-25493.42, 7408), (-25492.63, 7426),
                     (-25492.89, 7444), (-25497.55, 7462), (-25503.25, 7480)]:
            self.assertAlmostEqual(float(court.weight(x, z)), 1.0, places=6)
            self.assertAlmostEqual(float(court.target(z)), 160.2, delta=0.03)
        # Key formerly-unleveled outer corridors (T1 front pit, T1-T2 gap, SW parking, south exit, east trunk).
        for x, z in [(-25419, 6832), (-25494, 7178), (-25560, 7630), (-25408, 7840), (-25305, 7880), (-25271, 7473)]:
            self.assertTrue(court.region.contains(Point(x, z)), f'({x},{z}) not inside forecourt')

    def test_deck_junctions_and_door_clearance(self):
        fix = fixes.load('airport-frontage')
        decks = {p['id']: Deck(p, fix) for p in fix['places'] if p['params']['role'] == 'deck'}
        t1, f3, kerb = decks['t1-departure-bridge'], decks['f3-departure-viaduct'], decks['t2-kerb-loop']
        # Branch/merge elevations must match within 5 cm.
        for child, parent, end_idx in [(f3, t1, -1), (kerb, f3, 0), (kerb, f3, -1)]:
            pt = Point(child.line.coords[end_idx])
            s_c = 0.0 if end_idx == 0 else child.line.length
            s_p = parent.line.project(pt)
            self.assertAlmostEqual(float(child.height(s_c)), float(parent.height(s_p)), delta=0.05)
        # Clear height above T2 Door 3 (ground 160.2 m, girder 1.45 m -> >= 5.2 m soffit clearance).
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
        # Middle edge has reversed winding (p2 -> p1); undirected chaining must still produce 1 chain of 4 pts.
        edges = [(d, p0, p1, inw), (d, p2, p1, inw), (d, p2, p3, inw)]
        out = chains(edges)
        self.assertEqual(len(out), 1)
        self.assertEqual(len(out[0][1]), 4)


if __name__ == '__main__':
    unittest.main()
