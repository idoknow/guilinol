"""Archive bank wall tops levelled to the bank crest (pipeline/bank_tops.py, docs/foundation-repair.md P3)."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

import bank_tops
import tile_json
from test_water_quays import pack

P = {**bank_tops.DEFAULTS}


def chain(tops, bottom=1470, step=20):
    """Segments 2 m apart along z at x = 10 m, the vertex tops (dm) given, each [ax, az, bx, bz, top, bottom, endTop]."""
    return [[100, k * step, 100, (k + 1) * step, a, bottom, b] for k, (a, b) in enumerate(zip(tops, tops[1:]))]


def flat_crest(dm):
    return lambda xs, zs: np.full(len(xs), float(dm))


class BankTopsTest(unittest.TestCase):
    def test_a_sawtooth_wall_on_the_slope_rises_level_to_the_crest_behind_it(self):
        segments = chain([1490, 1530, 1480, 1535, 1490, 1528, 1485])
        changed = bank_tops.level(segments, P, flat_crest(1550))
        tops = [changed.get(i, (s[4], s[6])) for i, s in enumerate(segments)]
        self.assertEqual({v for pair in tops for v in pair}, {1550})

    def test_a_crest_more_than_max_height_above_the_waterline_is_a_hillside_and_the_wall_stays(self):
        segments = chain([1490, 1530, 1480, 1535])  # waterline 147 m, crest 160 m: 13 m over it
        self.assertEqual(bank_tops.level(segments, P, flat_crest(1600)), {})

    def test_a_deeper_foot_at_one_vertex_does_not_leave_a_notch(self):
        segments = chain([1490, 1530, 1480, 1535, 1490])
        segments[1][5] = 1440  # the archive dropped this segment's foot into a deeper bed
        changed = bank_tops.level(segments, P, flat_crest(1550))
        self.assertEqual(len(changed), len(segments))
        self.assertTrue(all(pair == (1550, 1550) for pair in changed.values()))

    def test_a_top_never_drops(self):
        segments = chain([1560, 1560, 1560])
        self.assertEqual(bank_tops.level(segments, P, flat_crest(1550)), {})

    def test_without_a_crest_the_notches_rise_to_their_corners(self):
        segments = chain([1500, 1520, 1500, 1520, 1500, 1520, 1500, 1520, 1500])
        changed = bank_tops.level(segments, P)
        tops = [changed.get(i, (s[4], s[6])) for i, s in enumerate(segments)]
        self.assertTrue(all(top >= 1510 for pair in tops for top in pair))

    def test_a_lone_segment_is_levelled_too(self):
        changed = bank_tops.level(chain([1490, 1530]), P, flat_crest(1550))
        self.assertEqual(changed, {0: (1550, 1550)})

    def test_a_closed_loop_is_smoothed_across_where_it_closes(self):
        # twelve segments round a 3 m circle (1.55 m each); the crest is high only at vertex 1, just past the closure.
        # Vertex 11, just before it, is 3.1 m from vertex 1 around the loop (inside the 4 m window) but 15.5 m along it.
        pts = [(round(30 * np.cos(np.pi * k / 6)), round(30 * np.sin(np.pi * k / 6))) for k in range(12)]
        loop = [[*pts[k], *pts[(k + 1) % 12], 1500, 1470, 1500] for k in range(12)]
        crest = lambda xs, zs: np.where((xs > 2) & (zs > 1), 1560.0, 1510.0)
        changed = bank_tops.level(loop, P, crest)
        tops = [changed.get(i, (s[4], s[6])) for i, s in enumerate(loop)]
        self.assertGreater(tops[11][0], 1510)  # vertex 11 feels vertex 1's crest across the closure
        self.assertEqual(tops[0][0], tops[11][1])  # and the closing vertex has one top

    def test_segments_meeting_on_a_tile_edge_take_the_higher_top(self):
        # tile A's wall ends on its east edge at 152 m; tile B's starts on the same point at 150.5 m
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as other:
            world = Path(tmp)
            pack(world, 200, 206, banks=[[2400, 1000, 2560, 1000, 1520, 1450, 1520]])
            pack(Path(other), 200, 206, banks=[[0, 1000, 160, 1000, 1505, 1450, 1505]])
            (world / '105_39.glc').write_bytes((Path(other) / '104_39.glc').read_bytes())
            manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
            manifest['chunks'].append({'x': 256, 'z': 0, 'file': '105_39.glc', 'bytes': (world / '105_39.glc').stat().st_size})
            (world / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')
            bank_tops.apply(world, {'params': P})
            east = tile_json.read(world / '104_39.glc')[3][1][2][0]
            west = tile_json.read(world / '105_39.glc')[3][1][2][0]
            self.assertEqual(east[6], west[4])
            self.assertEqual(west[4], 1520)

    def test_a_retired_segment_on_a_tile_edge_does_not_raise_the_drawn_one(self):
        # tile A's drawn wall ends on its east edge at 150.5 m; tile B's retired wall starts there at 152 m
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as other:
            world = Path(tmp)
            # a second pair 10 m south meets a drawn wall at 152 m on the same edge: that seam is raised
            pack(world, 200, 206, banks=[[2400, 1000, 2560, 1000, 1505, 1450, 1505],
                                         [2400, 1100, 2560, 1100, 1505, 1450, 1505]])
            pack(Path(other), 200, 206, banks=[[0, 1000, 160, 1000, 1520, 1450, 1520, 1],
                                               [0, 1100, 160, 1100, 1520, 1450, 1520]])
            (world / '105_39.glc').write_bytes((Path(other) / '104_39.glc').read_bytes())
            manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
            manifest['chunks'].append({'x': 256, 'z': 0, 'file': '105_39.glc', 'bytes': (world / '105_39.glc').stat().st_size})
            (world / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')), encoding='utf-8')
            bank_tops.apply(world, {'params': P})
            east = tile_json.read(world / '104_39.glc')[3][1][2]
            self.assertEqual(east[0][6], 1505)
            self.assertEqual(east[1][6], 1520)

    def test_a_retired_segment_is_not_levelled_and_does_not_shape_its_run(self):
        # a drawn wall at 149 m chained to a retired one at 149 m, on a 150 m bank: only the drawn one rises
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 200, 206, banks=[[1200, 1000, 1360, 1000, 1490, 1450, 1490],
                                         [1360, 1000, 1520, 1000, 1490, 1450, 1490, 1]])
            bank_tops.apply(world, {'params': P})
            drawn, gone = tile_json.read(world / '104_39.glc')[3][1][2]
            self.assertEqual((drawn[4], drawn[6]), (1500, 1500))
            self.assertEqual(gone, [1360, 1000, 1520, 1000, 1490, 1450, 1490, 1])

    def test_a_run_levels_the_pack_once_and_keeps_extra_fields(self):
        # the quay test pack: river west of x = 96 m (water 145 m, bed 143 m), bank at 150 m; the archive wall on the
        # waterline at x = 94.5 m with its top sampled on the slope, one segment flagged retired by an earlier run
        shore = [[945, z, 945, z + 200, 1460 + (z // 200) % 2 * 30, 1450, 1490 - (z // 200) % 2 * 30]
                 for z in range(200, 2200, 200)]
        shore[3] = shore[3] + [1]
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 200, 206, banks=shore)
            self.assertIn('9 bank wall segments levelled', bank_tops.apply(world, {'params': P}))
            banks = tile_json.read(world / '104_39.glc')[3][1][2]
            drawn = banks[:3] + banks[4:]
            self.assertEqual({seg[4] for seg in drawn} | {seg[6] for seg in drawn}, {1500})  # the 150 m crest
            self.assertEqual([seg[:4] + [seg[5]] for seg in banks], [seg[:4] + [seg[5]] for seg in shore])
            self.assertEqual(banks[3], shore[3])  # the retired segment is left as it is
            before = (world / '104_39.glc').read_bytes()
            self.assertIn('0 bank wall segments levelled', bank_tops.apply(world, {'params': P}))
            self.assertEqual((world / '104_39.glc').read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
