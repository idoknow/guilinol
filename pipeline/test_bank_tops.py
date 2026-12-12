"""Archive bank wall tops levelled to the bank crest (pipeline/bank_tops.py, docs/foundation-repair.md P3)."""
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

    def test_a_run_levels_the_pack_once_and_keeps_extra_fields(self):
        # the quay test pack: river west of x = 96 m (water 145 m, bed 143 m), bank at 150 m; the archive wall on the
        # waterline at x = 94.5 m with its top sampled on the slope, one segment flagged retired by an earlier run
        shore = [[945, z, 945, z + 200, 1460 + (z // 200) % 2 * 30, 1450, 1490 - (z // 200) % 2 * 30]
                 for z in range(200, 2200, 200)]
        shore[3] = shore[3] + [1]
        with tempfile.TemporaryDirectory() as tmp:
            world = Path(tmp)
            pack(world, 200, 206, banks=shore)
            self.assertIn('10 bank wall segments levelled', bank_tops.apply(world, {'params': P}))
            banks = tile_json.read(world / '104_39.glc')[3][1][2]
            self.assertEqual({seg[4] for seg in banks} | {seg[6] for seg in banks}, {1500})  # the 150 m crest
            self.assertEqual([seg[:4] + [seg[5]] for seg in banks], [seg[:4] + [seg[5]] for seg in shore])
            self.assertEqual(banks[3][7:], [1])
            before = (world / '104_39.glc').read_bytes()
            self.assertIn('0 bank wall segments levelled', bank_tops.apply(world, {'params': P}))
            self.assertEqual((world / '104_39.glc').read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
