"""Unit tests for pipeline/edge_structures.py geometry (IDOK-1201). Run: cd pipeline && uv run --locked python -m unittest test_edge_structures"""
import unittest

import numpy as np

import edge_structures as es


class FlatGround:
    """Tile stand-in: flat ground at `y`."""

    def __init__(self, y):
        self.y = y
        self.x = self.z = 0  # tile origin (world m), for pier spacing across tiles

    def ground(self, lx, lz):
        return np.full(np.shape(lx), self.y, dtype=np.float64)


def samples(edges, open_=None):
    """Audit-style samples along straight edges: [(ring, x0, z0, x1, z1, nx, nz, top, ground)], 0.5 m apart; with
    `open_` (a set of rings) each row carries the audit's open flag (no face closes the drop) for those rings."""
    rows = []
    for ring, x0, z0, x1, z1, nx, nz, top, ground in edges:
        length = np.hypot(x1 - x0, z1 - z0)
        n = int(round(length/0.5))
        for s in range(n):
            a, b = s/n, (s + 1)/n
            t = (a + b)/2
            rows.append([ring, length*t, x0 + (x1 - x0)*t, z0 + (z1 - z0)*t, nx, nz, top, ground, 0,
                         x0 + (x1 - x0)*a, z0 + (z1 - z0)*a, x0 + (x1 - x0)*b, z0 + (z1 - z0)*b]
                        + ([] if open_ is None else [int(ring in open_)]))
    return es.load_samples(rows)


def faces_at(tri, x, z, r=0.2):
    """Height span of the near-vertical triangles passing within r of (x, z)."""
    lo, hi = np.inf, -np.inf
    for t in tri:
        n = np.cross(t[1] - t[0], t[2] - t[0])
        if abs(n[1]) > 0.5*np.linalg.norm(n):
            continue
        for k in range(3):
            a, b = t[k], t[(k + 1) % 3]
            d = b[[0, 2]] - a[[0, 2]]
            l2 = d @ d
            u = 0.0 if l2 < 1e-9 else float(np.clip(((np.array([x, z]) - a[[0, 2]]) @ d)/l2, 0, 1))
            if np.hypot(*(a[[0, 2]] + u*d - [x, z])) <= r:
                y = a[1] + (b[1] - a[1])*u
                lo, hi = min(lo, y), max(hi, y)
    return lo, hi


class EdgeStructures(unittest.TestCase):
    def test_one_sided_edge_gets_a_wall_to_the_ground(self):
        s = samples([(1, 10, 100, 60, 100, 0, 1, 105.0, 100.0)])
        tri, stats = es.build(FlatGround(100.0), s, es.DEFAULTS)
        self.assertEqual(stats['piers'], 0)
        self.assertAlmostEqual(stats['wall'], 50, delta=0.6)
        lo, hi = faces_at(tri, 30, 100)
        self.assertLessEqual(lo, 100.0 - es.DEFAULTS['bury'] + 1e-6)
        self.assertAlmostEqual(hi, 105.0 + es.DEFAULTS['parapet'], places=6)
        # merged into a few long pieces, not one per sample
        self.assertLess(len(tri), 40)

    def test_two_high_edges_across_a_street_are_a_viaduct(self):
        s = samples([(1, 0, 100, 100, 100, 0, 1, 110.0, 100.0), (2, 100, 90, 0, 90, 0, -1, 110.0, 100.0)])
        tri, stats = es.build(FlatGround(100.0), s, es.DEFAULTS)
        self.assertEqual(stats['wall'], 0)
        self.assertGreater(stats['viaduct'], 190)
        # edge beam: from beam depth below the street to the parapet
        lo, hi = faces_at(tri, 50, 100)
        self.assertAlmostEqual(lo, 110.0 - es.DEFAULTS['beam'], places=6)
        # piers about every 25 m (4 along 100 m), one per spot although both edges see the pair
        self.assertIn(stats['piers'], (3, 4, 5))
        pier = faces_at(tri, 50 + 0.6, 95, r=4.5)
        self.assertLessEqual(pier[0], 100.0 - es.DEFAULTS['bury'] + 1e-6)

    def test_runs_keep_only_edges_that_get_high(self):
        # a kerb-high step (0.4 m) stays a street skirt; 0.6 m and more gets a wall (docs/foundation-repair.md P2-3)
        s = samples([(1, 0, 0, 10, 0, 0, 1, 100.4, 100.0), (2, 0, 50, 10, 50, 0, 1, 100.8, 100.0)])
        kept = es.runs(s, es.DEFAULTS)
        self.assertTrue((kept['ring'] == 2).all())
        self.assertEqual(len(kept['ring']), 20)

    def test_an_open_drop_between_kerb_and_wall_height_gets_a_wall(self):
        # 0.5 m with no face closing it (the audit's B cliff-open) gets a wall; the same drop closed by a skirt does not
        s = samples([(1, 0, 0, 10, 0, 0, 1, 100.5, 100.0), (2, 0, 50, 10, 50, 0, 1, 100.5, 100.0)], open_={1})
        kept = es.runs(s, es.DEFAULTS)
        self.assertTrue((kept['ring'] == 1).all())
        self.assertEqual(len(kept['ring']), 20)

    def test_a_low_embankment_between_two_edges_gets_walls_not_a_viaduct(self):
        s = samples([(1, 0, 100, 100, 100, 0, 1, 101.5, 100.0), (2, 100, 90, 0, 90, 0, -1, 101.5, 100.0)])
        tri, stats = es.build(FlatGround(100.0), s, es.DEFAULTS)
        self.assertEqual(stats['viaduct'], 0)
        self.assertEqual(stats['piers'], 0)
        self.assertGreater(stats['wall'], 190)
        lo, hi = faces_at(tri, 50, 100)
        self.assertLessEqual(lo, 100.0 - es.DEFAULTS['bury'] + 1e-6)
        self.assertAlmostEqual(hi, 101.5 + es.DEFAULTS['parapet'], places=6)

    def test_simplify_keeps_the_kink(self):
        u = np.arange(11, dtype=float)
        y = np.where(u <= 5, u, 10 - u)
        self.assertEqual(es._simplify(u, [y], [0.01]), [0, 5, 10])


if __name__ == '__main__':
    unittest.main()
