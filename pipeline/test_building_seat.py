"""Building seat (pipeline/building_seat.py, docs/foundation-repair.md P1): the target rule and the in-place move."""
import gzip
import json
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np
from shapely import Point, box

import building_seat as seat
from features import building_mesh

CELLS = 65


def part(foot, lengths=None, front=()):
    lengths = [1.0] * len(foot) if lengths is None else lengths
    return {'foot': [list(foot), list(lengths)], 'front': list(front)}


def pack_tile(path, polygons, orphan=False):
    """A GL04 tile holding `polygons` as buildings [(polygon, base, roof)], optionally after orphan mesh vertices."""
    parts = [(poly, (base, roof, 0, 2, 7 + i, Point(poly.representative_point()), [], False))
             for i, (poly, base, roof) in enumerate(polygons)]
    positions, normals, indices, collision = building_mesh(parts, np.array([0.0, 0.0]))
    if orphan:  # a 3-point roof with no collision part in front of the real ones (as in 104_29)
        extra = np.array([[1000, 1500, 1000], [1100, 1500, 1000], [1000, 1500, 1100]], '<i2').tobytes()
        positions = extra + positions
        normals = np.array([[0, 127, 0]] * 3, 'i1').tobytes() + normals
        indices = (np.frombuffer(indices, '<u4') + 3).astype('<u4').tobytes()
    terrain = np.full((CELLS, CELLS), 1500, '<i2').tobytes()
    water = np.full((CELLS, CELLS), -32768, '<i2').tobytes()
    body = json.dumps([collision, [[]]], separators=(',', ':')).encode()
    V, I = len(positions) // 6, len(indices) // 4
    data = b'GL04' + struct.pack('<5I', V, I, len(body), 0, 0) + terrain + water + positions + normals + indices + body
    path.write_bytes(gzip.compress(data, mtime=0))
    return collision


class TargetTest(unittest.TestCase):
    P = seat.DEFAULTS

    def test_slope_without_street_takes_the_upper_wall_foot(self):
        # ground 0.9 m above the base on one side, 0.6 m below on the other
        foot = np.linspace(-0.6, 0.9, 16)
        self.assertEqual(seat.target_shift([part(foot)], self.P), 5)

    def test_door_meets_the_pavement_at_most_step_up_below_the_rising_ground(self):
        # ground rises 1.2 m behind: the base stops stepUp (0.5 m) above the street, not where the back is unburied (0.9 m)
        group = [part(np.linspace(0.0, 1.2, 20), front=[0.3] * 10)]
        self.assertEqual(seat.target_shift(group, self.P), 8)
        # 2 m behind: either the back is buried or the door floats 1 m up; the buried wall is the worse finding
        group = [part(np.linspace(0.0, 2.0, 20), front=[0.5] * 10)]
        self.assertEqual(seat.target_shift(group, self.P), 15)

    def test_a_shop_keeps_its_door_at_the_street_with_the_back_cut_into_the_slope(self):
        group = [part(np.linspace(0.0, 1.6, 20), front=[0.2] * 10)]
        self.assertEqual(seat.target_shift(group, self.P), 12)
        self.assertEqual(seat.target_shift(group, self.P, shop=True), 7)

    def test_level_ground_keeps_the_base(self):
        self.assertEqual(seat.target_shift([part([0.05, -0.05, 0.0, 0.1])], self.P), 0)
        # a level site with the pavement 0.4 m above the base: the door comes up to it
        self.assertEqual(seat.target_shift([part([0.3] * 10, front=[0.4] * 10)], self.P), 4)

    def test_a_building_on_a_ledge_is_not_dropped_into_the_road_below(self):
        # wall foot at the base, a road 5 m below on one side: lowering it would bury the walls 5 m deep
        group = [part([0.0] * 20 + [-5.0] * 4, front=[-5.0] * 10)]
        self.assertEqual(seat.target_shift(group, self.P), 0)

    def test_a_cut_the_wall_foot_step_will_make_keeps_the_door_at_the_street(self):
        # ground rises 2 m behind and the pavement is 0.5 m up: on its own the base climbs to 1.5 m and the door
        # floats 1 m over the pavement, but the later wall-foot cut clears the uphill wall down to base + 0.1 m
        group = [part(np.linspace(0.0, 2.0, 20), front=[0.5] * 10)]
        self.assertEqual(seat.target_shift(group, self.P), 15)

        def cut(fg, dm):
            return np.clip(fg - (dm / 10 + 0.1), 0, None)

        self.assertEqual(seat.target_shift(group, self.P, relief=cut), 10)
        # a cut that cannot reach (relief none) leaves the choice as it was
        self.assertEqual(seat.target_shift(group, self.P, relief=lambda fg, dm: np.zeros_like(fg)), 15)

    def test_a_shop_is_not_held_at_the_street_by_a_cut_that_leaves_a_deep_strip(self):
        # a 2.5 m bank along half the wall: too much buried wall for the shop rule, so the shop is not held at the
        # street. The cut clears the bank except 6 m by a street; judged after the cut the shop rule would pass
        # (12 m2 buried) and leave a 2 m deep strip buried: the choice stays the one without the cut
        foot = np.array([0.0] * 20 + [2.5] * 20)
        group = [part(foot, front=[0.0] * 10)]
        keep = np.arange(40) >= 34

        def cut(fg, dm):
            return np.where(keep, 0, np.clip(fg - (dm / 10 + 0.1), 0, None))

        before = seat.target_shift(group, self.P, shop=True)
        self.assertNotEqual(before, 5)
        self.assertEqual(seat.target_shift(group, self.P, shop=True, relief=cut), before)

    def test_a_frontage_buried_only_once_lowered_gets_the_cut_prediction(self):
        # the wall foot is nowhere above the base now (0.6 m under it in front, level with it at the back) but the
        # pavement is 2 m down: lowered to the street (door at most stepUp over it) the back is buried 1.5 m, which
        # the cut can clear. Without the prediction the building stays where it is, floating 2 m over the street
        group = [part(np.linspace(-0.6, 0.0, 20), front=[-2.0] * 10)]
        made = []

        def make():
            made.append(1)
            return lambda fg, dm: np.clip(fg - (dm / 10 + 0.1), 0, None)

        relief = seat.frontage_relief(group, self.P, make)
        self.assertEqual(seat.target_shift(group, self.P), 0)
        self.assertEqual(seat.target_shift(group, self.P, relief=relief), -15)
        self.assertEqual(made, [1])  # built once, on first use
        # without a frontage there is nothing to build
        self.assertIsNone(seat.frontage_relief([part([0.0] * 4)], self.P, make))

    def test_a_shift_over_max_shift_is_taken_only_to_put_the_door_at_the_street(self):
        # a kiosk 7.3 m below the street it fronts comes up to it; a hillside building with no frontage that would
        # rise 6.7 m does not (its shopfronts face a lower street the audit does not see as its frontage)
        kiosk = [part([7.3] * 10, front=[7.28] * 10)]
        self.assertEqual(seat.target_shift(kiosk, self.P), 73)
        self.assertTrue(seat.at_street(kiosk, self.P, 73))
        self.assertFalse(seat.at_street([part([6.7] * 10)], self.P, 67))
        self.assertFalse(seat.at_street(kiosk, self.P, 80))
        # the rule the seat step applies to every move
        self.assertTrue(seat.shift_allowed(kiosk, self.P, 73))
        self.assertFalse(seat.shift_allowed([part([6.7] * 10)], self.P, 67))
        self.assertTrue(seat.shift_allowed([part([3.0] * 10)], self.P, 30))  # under maxShift: no frontage needed
        self.assertFalse(seat.shift_allowed([part([8.5] * 10, front=[8.5] * 10)], self.P, 85))  # over maxFrontShift

    def test_no_wall_foot_means_no_move(self):
        self.assertIsNone(seat.target_shift([part([])], self.P))


class MoveTest(unittest.TestCase):
    def test_vertex_ranges_skip_orphan_geometry_and_rebuild_moves_one_part(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / '0_0.glc'
            pack_tile(path, [(box(10, 10, 20, 25), 150.0, 156.2), (box(40, 40, 60, 50), 151.0, 160.3)], orphan=True)
            tile = seat.PackTile(Path(tmp), {'file': '0_0.glc', 'x': 0, 'z': 0})
            before = tile.positions()
            ranges = seat.vertex_ranges(tile.parts, before, tile.normals())
            self.assertEqual(ranges, [(3, 3 + 4 + 16), (23, 23 + 4 + 16)])
            data = gzip.decompress(tile.rebuild({1: 7}))
            V, I, C = struct.unpack_from('<3I', data, 4)
            after = np.frombuffer(data, '<i2', 3 * V, 24 + 2 * 8450).reshape(-1, 3)
            moved = np.flatnonzero(after[:, 1] != before[:, 1])
            self.assertEqual((moved.min(), moved.max()), (23, 42))
            self.assertTrue((after[23:43, 1] - before[23:43, 1] == 7).all())
            collision = json.loads(data[24 + 2 * 8450 + 9 * V + 4 * I:][:C])
            self.assertEqual(collision[0][0][:2], [1500, 1562])
            self.assertEqual(collision[0][1][:2], [1517, 1610])

    def test_tile_border_cuts_and_nearest_edge(self):
        self.assertEqual(seat.border_sides([(0, 100), (500, 100), (500, 25600), (0, 25600)]), {(-1, 0), (0, 1)})
        ring = [(0, 0), (10, 0), (10, 10), (0, 10)]
        self.assertEqual(seat.nearest_edge(ring, 5, -0.04), 0)
        self.assertEqual(seat.nearest_edge(ring, 10.2, 4), 1)


if __name__ == '__main__':
    unittest.main()
