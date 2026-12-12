import unittest

import numpy as np

import rail_seams as rs
from road_terrain_grade import SIZE


def fake(x, z, step, level=100.0, cuts=None):
    """A Mesh without a tile file: flat ground at `level`, `cuts` {index: m} drawn as cuts."""
    m = rs.Mesh.__new__(rs.Mesh)
    m.entry = {'file': f'{x}_{z}.glc', 'x': x, 'z': z}
    m.step, m.n = step, SIZE // step
    m.stride = m.n + 1
    m.y = np.full(m.stride * m.stride, level)
    m.cuts, m.added = {}, {}
    for index, y in (cuts or {}).items():
        m.y[index] = y
        m.cuts[index] = round(y * 100)
    return m


def border_line(m, side):
    index, pos = m.border(side)
    return np.interp(np.arange(SIZE + 1), pos, m.y[index])


class RailSeamTest(unittest.TestCase):
    def test_a_neighbour_follows_the_cutting_on_a_seam(self):
        p = np.arange(0, SIZE + 1, 8)
        va = np.full(len(p), 100.0)
        vb = va.copy()
        vb[10:15] = 95.0
        cb = np.zeros(len(p), bool)
        cb[10:15] = True
        targets, uncut = rs.span_targets(p, va, np.zeros(len(p), bool), p, vb, cb, 0.02)
        self.assertEqual(uncut, 0)
        self.assertEqual(targets[120], 100.0)  # the last span ends where the lines meet again
        self.assertEqual(targets[80], 95.0)
        self.assertNotIn(0, targets)

    def test_a_4_m_tile_against_an_8_m_cutting_draws_straight_spans(self):
        pa, pb = np.arange(0, SIZE + 1, 4), np.arange(0, SIZE + 1, 8)
        va = np.full(len(pa), 100.0)
        vb = np.full(len(pb), 100.0)
        vb[3] = 96.0
        cb = np.zeros(len(pb), bool)
        cb[3] = True
        targets, _ = rs.span_targets(pa, va, np.zeros(len(pa), bool), pb, vb, cb, 0.02)
        self.assertEqual(targets[24], 96.0)
        self.assertEqual(targets[20], 98.0)  # midway on the 8 m span, where the coarse tile draws it

    def test_a_seam_that_parts_without_a_cutting_is_left(self):
        p = np.arange(0, SIZE + 1, 8)
        va = np.full(len(p), 100.0)
        vb = va.copy()
        vb[5] = 99.0
        none = np.zeros(len(p), bool)
        self.assertEqual(rs.span_targets(p, va, none, p, vb, none, 0.02), ({}, 2))
        self.assertEqual(rs.span_targets(p, va, none, p, va + 0.01, none, 0.02), ({}, 0))

    def test_seams_close_and_a_corner_moves_on_every_tile_that_shares_it(self):
        # b (east of a) has a cutting down its left edge to its bottom-left corner; c and d sit below a and b
        stride = SIZE // 8 + 1
        cut = {line * stride: 96.0 for line in range(24, stride)}
        a, b = fake(0, 0, 8), fake(SIZE, 0, 8, cuts=cut)
        c, d = fake(0, SIZE, 4), fake(SIZE, SIZE, 8)
        meshes = {m.entry['file']: m for m in (a, b, c, d)}
        count, uncut = rs.close(meshes, rs.DEFAULTS)
        self.assertEqual(uncut, 0)
        self.assertGreaterEqual(count, 1)
        np.testing.assert_allclose(border_line(a, 'R'), border_line(b, 'L'), atol=0.005)
        self.assertAlmostEqual(c.y[c.corner(SIZE, 0)], 96.0)  # the shared corner, on the two tiles below
        self.assertAlmostEqual(d.y[d.corner(0, 0)], 96.0)
        np.testing.assert_allclose(border_line(a, 'B'), border_line(c, 'T'), atol=0.005)
        np.testing.assert_allclose(border_line(c, 'R'), border_line(d, 'L'), atol=0.005)
        self.assertEqual(rs.close(meshes, rs.DEFAULTS), (0, 0))  # idempotent


if __name__ == '__main__':
    unittest.main()
