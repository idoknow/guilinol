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

    def test_press_only_moves_the_vertices_of_the_edges_it_is_given(self):
        import json
        import tempfile
        from pathlib import Path

        from test_road_terrain_grade import CELLS, pack
        # a sunken path along the left tile edge (x 0-20 m, z 118-138 m), 1 m under the 150 m ground; the edge is
        # marked fine, so its vertices may sink
        ring = [[0, 11800], [2000, 11800], [2000, 13800], [0, 13800]]
        lower = [0, [[0, 118], [20, 118], [20, 138], [0, 138]], [[0, 128, 149.0, 1], [20, 128, 149.0, 1]]]
        streets = [[[0, ring]], [], [], None, [], [150000, [0] * 35 * 35], [], [], [], [], [], lower]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            pack(path, np.full((CELLS, CELLS), 1500), streets)
            manifest = json.loads((path / 'manifest.json').read_text(encoding='utf-8'))
            manifest['chunks'][0].update(mesh=4, fineEdges=1)
            (path / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')

            def pressed(only, lift=None):
                grade = rtg.Grade(path, {})
                tile = next(iter(grade.tiles.values()))
                index = grade.flat(tile).reshape(CELLS, CELLS)
                before = grade.g.reshape(-1)[index].copy()
                grade.press(only=only, base=None if lift is None else grade.g0 + lift)
                return grade.g.reshape(-1)[index] < before

            everywhere = pressed(None)
            self.assertTrue(everywhere[:, 0].any() and everywhere[:, 1:].any())  # the edge and the interior
            left = pressed({'104_39.glc': 1})
            self.assertTrue(left[:, 0].any())
            self.assertFalse(left[:, 1:].any())  # only the edge it was given: the interior was pressed before
            self.assertFalse(pressed({'104_39.glc': 2}).any())  # an edge the path does not reach
            self.assertFalse(pressed({}).any())
            # `base` sets the floor: from a base 2 m over the ground, pressMax (1.5 m) under it is still above it
            self.assertFalse(pressed({'104_39.glc': 1}, lift=20).any())
            self.assertTrue(pressed({'104_39.glc': 1}, lift=0)[:, 0].any())

    def two_tiles(self, path, water_right=False):
        """Tiles 104_39 (x 0) and 105_39 (x 256) on the 4 m mesh, ground 150 m; a sunken path 1 m under it along the
        seam on 104_39 (z 118-138 m), and between the 32 m nodes of the seam stale samples at 190 m far from it (z 12
        m, row 3) and next to it (z 124 m, row 31). water_right puts water on 105_39's left edge (rows 50-60)."""
        import gzip
        import json
        import struct

        from test_road_terrain_grade import CELLS
        ground = np.full((CELLS, CELLS), 1500)
        a, b = ground.copy(), ground.copy()
        a[[3, 31], 64] = b[[3, 31], 0] = 1900
        ring = [[23600, 11800], [25600, 11800], [25600, 13800], [23600, 13800]]
        lower = [0, [[236, 118], [256, 118], [256, 138], [236, 138]], [[236, 128, 149.0, 1], [256, 128, 149.0, 1]]]
        streets = [[[0, ring]], [], [], None, [], [150000, [0] * 35 * 35], [], [], [], [], [], lower]
        empty = [[], [], [], None, [], [150000, [0] * 35 * 35], [], [], [], [], [], []]
        chunks = []
        for x, name, grid, st, wet in ((0, '104_39.glc', a, streets, False), (256, '105_39.glc', b, empty, water_right)):
            water = np.full((CELLS, CELLS), -32768)
            if wet:
                water[50:61, 0] = 1490
            body = json.dumps([[], st, [], [], [], [], []], separators=(',', ':')).encode()
            blob = gzip.compress(b'GL04' + struct.pack('<5I', 0, 0, len(body), 0, 0) + grid.astype('<i2').tobytes()
                                 + water.astype('<i2').tobytes() + body, mtime=0)
            (path / name).write_bytes(blob)
            chunks.append({'x': x, 'z': 0, 'file': name, 'bytes': len(blob), 'mesh': 4})
        heights = np.zeros((3, 5), '<i2').tobytes()
        (path / 'heights.bin').write_bytes(heights)
        (path / 'underlay.bin').write_bytes(heights)
        manifest = {'extent': [0, 0, 512, 256], 'chunks': chunks,
                    'overview': {'step': 128, 'heights': {'file': 'heights.bin', 'bytes': 30},
                                 'underlay': {'file': 'underlay.bin', 'bytes': 30}}}
        (path / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')

    def seam(self, water_right=False):
        """(104_39 right edge, 105_39 left edge, 104_39 manifest chunk) after one run, dm."""
        import gzip
        import json
        import tempfile
        from pathlib import Path

        from test_road_terrain_grade import CELLS
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            self.two_tiles(path, water_right)
            ss.run(path, {})

            def grid(name):
                data = gzip.decompress((path / name).read_bytes())
                return np.frombuffer(data, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS)
            manifest = json.loads((path / 'manifest.json').read_text(encoding='utf-8'))
            return grid('104_39.glc')[:, 64].copy(), grid('105_39.glc')[:, 0].copy(), manifest['chunks'][0]

    def test_a_new_edge_is_pressed_from_the_line_it_was_drawn_with(self):
        a, b, chunk = self.seam()
        self.assertEqual(chunk.get('fineEdges'), 2)
        self.assertEqual(a[3], 1500)  # far from the path: the stale 190 m sample takes the drawn 150 m line
        self.assertEqual(b[3], 1500)
        # next to the path the press starts from the drawn 150 m, not the stale 190 m: the sample goes under the path
        self.assertLess(a[31], 1490)

    def test_an_edge_water_already_draws_per_sample_keeps_its_samples(self):
        a, b, _ = self.seam(water_right=True)
        self.assertEqual(a[3], 1900)  # 105_39 draws this seam per sample (water on it): nothing is redrawn
        self.assertEqual(b[3], 1900)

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
