import itertools
import math
import unittest

from shapely import hausdorff_distance
from shapely.geometry import LineString

from road_smooth import CHAIN_STEP, MAX_DEVIATION, smooth_centerline, smooth_way_chain


def arc(turn_degrees=40, radius=300, nodes=7):
    step = math.radians(turn_degrees) / (nodes - 1)
    return [(radius * math.sin(i * step), radius * (1 - math.cos(i * step))) for i in range(nodes)]


class SmoothCenterlineTests(unittest.TestCase):
    def test_straight_line_unchanged(self):
        line = LineString([(0, 0), (50, 0), (120, 0)])
        self.assertIs(smooth_centerline(line), line)

    def test_two_point_line_unchanged(self):
        line = LineString([(0, 0), (40, 3)])
        self.assertIs(smooth_centerline(line), line)

    def test_endpoints_preserved(self):
        line = LineString(arc())
        smoothed = smooth_centerline(line)
        self.assertEqual(smoothed.coords[0], line.coords[0])
        self.assertEqual(smoothed.coords[-1], line.coords[-1])

    def test_gentle_curve_smoothed_within_cap(self):
        line = LineString(arc())
        smoothed = smooth_centerline(line)
        self.assertIsNot(smoothed, line)
        self.assertLessEqual(hausdorff_distance(smoothed, line, densify=0.25), MAX_DEVIATION)
        self.assertGreater(len(smoothed.coords), len(line.coords))
        turns = []
        coords = list(smoothed.coords)
        for a, b, c in zip(coords[:-2], coords[1:-1], coords[2:]):
            v1 = (b[0] - a[0], b[1] - a[1])
            v2 = (c[0] - b[0], c[1] - b[1])
            dot = v1[0] * v2[0] + v1[1] * v2[1]
            turns.append(math.degrees(math.acos(max(-1, min(1, dot / (math.dist(a, b) * math.dist(b, c)))))))
        self.assertLess(max(turns), 2.0)

    def test_sharp_corner_falls_back(self):
        line = LineString([(0, 0), (60, 0), (60, 60)])
        self.assertIs(smooth_centerline(line), line)


class SmoothWayChainTests(unittest.TestCase):
    def test_junctions_and_endpoints_fixed(self):
        coords = arc()
        refs = list(range(len(coords)))
        shared = {refs[0], refs[-1], refs[3]}
        out_coords, out_refs = smooth_way_chain(coords, refs, shared, itertools.count(-1, -1))
        self.assertEqual(out_coords[0], coords[0])
        self.assertEqual(out_coords[-1], coords[-1])
        self.assertEqual(out_coords[out_refs.index(refs[3])], coords[3])
        self.assertEqual(out_refs[0], refs[0])
        self.assertEqual(out_refs[-1], refs[-1])

    def test_chain_connected_and_densified(self):
        coords = arc()
        refs = list(range(len(coords)))
        out_coords, out_refs = smooth_way_chain(coords, refs, {refs[0], refs[-1]}, itertools.count(-1, -1))
        self.assertEqual(len(out_coords), len(out_refs))
        self.assertGreater(len(out_refs), len(refs))
        gaps = [math.dist(a, b) for a, b in zip(out_coords[:-1], out_coords[1:])]
        self.assertLessEqual(max(gaps), CHAIN_STEP + 1e-6)
        self.assertLessEqual(
            hausdorff_distance(LineString(out_coords), LineString(coords), densify=0.25),
            MAX_DEVIATION + 1e-6)

    def test_shared_node_not_moved(self):
        coords = arc()
        refs = list(range(len(coords)))
        out_coords, out_refs = smooth_way_chain(coords, refs, set(refs), itertools.count(-1, -1))
        for ref, coord in zip(refs, coords):
            self.assertEqual(out_coords[out_refs.index(ref)], coord)

    def test_missing_geometry_passthrough(self):
        coords = [(0, 0), None, (40, 0)]
        refs = [1, 2, 3]
        out = smooth_way_chain(coords, refs, set(), itertools.count(-1, -1))
        self.assertEqual(out, (coords, refs))

    def test_sharp_corner_chain_passthrough(self):
        coords = [(0, 0), (60, 0), (60, 60)]
        refs = [1, 2, 3]
        out = smooth_way_chain(coords, refs, {1, 3}, itertools.count(-1, -1))
        self.assertEqual(out, (coords, refs))


if __name__ == '__main__':
    unittest.main()