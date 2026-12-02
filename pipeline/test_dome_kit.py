import math
import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Point, Polygon

sys.path.insert(0, str(Path(__file__).resolve().parent / 'landmarks'))
from dome_kit import canopy, dome_base, ribbed_dome, star_shaped
from g3_kit import Builder


class Rects(dict):
    def __missing__(self, key):
        return (0, 0, 16, 16)


class FlatGround:
    def ground(self, x, z):
        return 0.0


def builder(lod=0):
    b = Builder(Rects(), lod=lod, collide=True)
    b.surface = FlatGround()
    return b


def oval(w, d, n=40):
    return [(w / 2 * math.cos(2 * math.pi * k / n), d / 2 * math.sin(2 * math.pi * k / n)) for k in range(n)]


def rounded_rect(w, d, r, n=6):
    pts = []
    for cx, cz, a0 in ((w / 2 - r, d / 2 - r, 0), (-w / 2 + r, d / 2 - r, 90), (-w / 2 + r, -d / 2 + r, 180), (w / 2 - r, -d / 2 + r, 270)):
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((cx + r * math.cos(a), cz + r * math.sin(a)))
    return pts


class DomeKitTest(unittest.TestCase):
    def test_hall_dome_spans_eave_to_crown_inside_footprint(self):
        foot = rounded_rect(66, 87, 22)
        b = builder()
        info = ribbed_dome(b, foot, eave_h=13.6, top_h=24.1, ribs=24)
        pos = np.asarray(b.atlas.pos)
        self.assertAlmostEqual(pos[:, 1].max(), 24.1 + 0.35, delta=0.4)  # crown plus rib depth
        self.assertGreaterEqual(pos[:, 1].min(), -0.05)
        poly = Polygon(foot).buffer(0.8)  # ring beam and ribs stand proud by < 0.8 m
        self.assertTrue(all(poly.contains(Point(x, z)) for x, _, z in pos))
        self.assertEqual(info['ribs'], 24)
        self.assertEqual(info['meridians'] % 24, 0)
        self.assertGreater(len(b.hit.faces), 100)

    def test_ribs_stand_out_of_the_shell(self):
        foot = oval(40, 30)
        plain = builder()
        ribbed_dome(plain, foot, 7.5, 11.2, ribs=8)
        dense = builder()
        ribbed_dome(dense, foot, 7.5, 11.2, ribs=16)
        # 16 ribs x 10 segments x 3 faces x 2 triangles more than 8 ribs.
        self.assertEqual(len(dense.atlas) - len(plain.atlas), 8 * 10 * 3 * 2)

    def test_far_lod_keeps_rib_rhythm_with_fewer_triangles(self):
        foot = oval(40, 30)
        near, far = builder(0), builder(1)
        ribbed_dome(near, foot, 7.5, 11.2, ribs=16)
        info = ribbed_dome(far, foot, 7.5, 11.2, ribs=16)
        self.assertEqual(info['ribs'], 16)
        self.assertLess(len(far.atlas), len(near.atlas) / 2)

    def test_non_star_footprint_uses_hull_for_shell(self):
        l_shape = [(0, 0), (30, 0), (30, 10), (10, 10), (10, 30), (0, 30)]
        self.assertFalse(star_shaped(Polygon(l_shape), Polygon(l_shape).centroid.coords[0]))
        base, centre = dome_base(l_shape, 48)
        self.assertEqual(len(base), 48)
        self.assertTrue(Polygon(l_shape).convex_hull.buffer(0.01).contains(Polygon(base)))

    def test_pinned_shell_covers_only_the_sub_dome(self):
        wing = [(0, 0), (60, 0), (60, 20), (0, 20)]
        sub = [(40 + 8 * math.cos(a), 10 + 6 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 32, endpoint=False)]
        b = builder()
        ribbed_dome(b, wing, 7.5, 11.2, ribs=12, shell_ring=sub)
        high = np.asarray([p for p in b.atlas.pos if p[1] > 7.6])
        self.assertTrue(Polygon(sub).buffer(0.8).contains(Polygon([(x, z) for x, _, z in high]).convex_hull))

    def test_rejects_crown_below_eave(self):
        with self.assertRaises(ValueError):
            ribbed_dome(builder(), oval(20, 20), 8.0, 8.2)

    def test_canopy_posts_carry_the_deck(self):
        foot = [(0, 0), (40, 0), (40, 4), (0, 4)]
        b = builder()
        info = canopy(b, foot, deck_h=5.2)
        self.assertGreaterEqual(len(info['posts']), 12)
        inner = Polygon(foot)
        self.assertTrue(all(inner.contains(Point(p)) for p in info['posts']))
        pos = np.asarray(b.atlas.pos)
        self.assertAlmostEqual(pos[:, 1].max(), 5.55, places=3)


if __name__ == '__main__':
    unittest.main()
