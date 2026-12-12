"""Tile edges a sunken path crosses, drawn per sample (pipeline/seam_sunken.py, docs/foundation-repair.md P5)."""
import unittest
from types import SimpleNamespace

import numpy as np

import road_terrain_grade as rtg
import seam_sunken as ss

DRY = np.zeros((65, 65), bool)


def tile(x, z, step=4, lowered=None):
    return SimpleNamespace(x=x, z=z, step=step, lowered=lowered, entry={'file': f'{x}_{z}.glc'})


class SeamSunkenTest(unittest.TestCase):
    def test_an_edge_marked_fine_is_drawn_per_sample(self):
        self.assertEqual(rtg.drawn_edges({}, DRY), (False, False, False, False))
        self.assertEqual(rtg.drawn_edges({'fineEdges': 1 | 8}, DRY), (True, False, False, True))
        t = SimpleNamespace(step=4, wet_edges=rtg.drawn_edges({'fineEdges': 1}, DRY))
        idx, w = rtg.lattice(t)
        # left edge, row 5 (between the 32 m nodes at rows 0 and 8): its own sample, not the interpolation
        self.assertEqual(tuple(idx[5 * 65]), (5 * 65, 5 * 65))
        # right edge (not marked): still interpolated from rows 0 and 8
        self.assertEqual(tuple(idx[5 * 65 + 64]), (0 * 65 + 64, 8 * 65 + 64))

    def test_only_marked_edge_vertices_off_the_corners_may_sink(self):
        t = SimpleNamespace(step=4, fine_bits=1)
        self.assertTrue(rtg.fine_border(t, 5, 0))
        self.assertFalse(rtg.fine_border(t, 0, 0))  # corner: a node of the top edge too
        self.assertFalse(rtg.fine_border(t, 5, 64))  # right edge not marked
        self.assertFalse(rtg.fine_border(SimpleNamespace(step=4), 5, 0))

    def test_a_press_limited_to_new_edges_skips_edges_marked_before(self):
        # press(only=...) passes the bits of the newly marked edges: an edge marked by an earlier run stays as it is
        t = SimpleNamespace(step=4, fine_bits=1 | 2)
        self.assertTrue(rtg.fine_border(t, 5, 64, 2))
        self.assertFalse(rtg.fine_border(t, 5, 0, 2))
        self.assertFalse(rtg.fine_border(t, 5, 0, 0))

    def test_both_tiles_of_a_crossed_seam_are_marked_and_an_8_m_neighbour_is_reported(self):
        low = np.full((256, 256), -1, np.int8)
        low[100:130, 0:3] = 0  # a sunken path at the left edge
        tiles = {(0, 0): tile(0, 0, lowered=low), (-256, 0): tile(-256, 0), (0, 256): tile(0, 256)}
        marks, skipped = ss.plan(tiles, 4.0)
        self.assertEqual(marks, {(0, 0): 1, (-256, 0): 2})
        self.assertEqual(skipped, [])
        tiles[(-256, 0)].step = 8
        marks, skipped = ss.plan(tiles, 4.0)
        self.assertEqual(marks, {})
        self.assertEqual(skipped, [('0_0.glc', 0, '8 m mesh')])

    def test_a_newly_marked_edge_keeps_the_line_it_was_drawn_with(self):
        values = np.arange(65, dtype=np.int32) * 0
        values[0], values[8], values[3] = 1500, 1580, 1900  # a stale sample between the nodes
        line = ss.interpolate(values)
        self.assertEqual(line[0], 1500)
        self.assertEqual(line[8], 1580)
        self.assertEqual(line[4], 1540)
        self.assertEqual(line[3], 1530)  # the stale 190 m sample takes the drawn line


if __name__ == '__main__':
    unittest.main()
