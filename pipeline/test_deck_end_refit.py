"""Tests for deck_end_refit's lowering limits (the refit itself needs the connectivity audit's end samples)."""
import unittest

from deck_end_refit import DEFAULTS, check, lowered
from fixes import FixError


class LoweredTest(unittest.TestCase):
    p = dict(DEFAULTS)

    def test_an_end_beside_a_pond_lands_on_dry_ground_lower_than_the_pond(self):
        # a plaza 0.5 m below the pond next to it: the end comes down onto the plaza, not 0.3 m above the pond
        self.assertAlmostEqual(lowered(148.1, 147.32, 147.3, None, 147.8, True, self.p), 147.32)

    def test_an_end_on_a_bank_above_the_water_keeps_its_clearance(self):
        self.assertAlmostEqual(lowered(149.0, 147.5, 148.5, None, 147.8, True, self.p), 148.1)

    def test_an_end_lands_on_dry_ground_just_above_the_water_but_never_below_the_water(self):
        # a path 0.1-0.2 m above the pond beside it (101_41): the end lands on the path, not 0.3 m above the pond
        self.assertAlmostEqual(lowered(148.4, 147.92, 147.9, None, 147.8, True, self.p), 147.92)
        self.assertAlmostEqual(lowered(148.4, 147.5, 147.8, None, 147.8, True, self.p), 147.82)
        self.assertGreaterEqual(lowered(148.4, 140.0, 147.85, None, 147.8, True, self.p), 147.8)

    def test_an_end_goes_no_deeper_than_bank_below_under_the_water(self):
        self.assertAlmostEqual(lowered(148.1, 145.0, 145.5, None, 147.8, True, self.p), 147.8 - 1.0 + 0.02)

    def test_over_open_water_a_deck_keeps_its_water_clearance(self):
        self.assertAlmostEqual(lowered(151.0, 147.0, 146.0, 147.8, 147.8, True, self.p), 149.8)

    def test_a_ramp_vertex_stays_on_the_ground(self):
        self.assertAlmostEqual(lowered(150.0, 148.0, 149.0, None, None, False, self.p), 149.02)

    def test_a_vertex_is_never_raised(self):
        self.assertAlmostEqual(lowered(147.9, 147.5, 147.3, None, 147.8, True, self.p), 147.5)
        self.assertAlmostEqual(lowered(147.9, 147.0, 147.3, 147.8, 147.8, True, self.p), 147.9)


if __name__ == '__main__':
    unittest.main()


class CheckTest(unittest.TestCase):
    def check(self, params):
        check({'fix': 'zz-test', 'params': params})

    def test_known_numbers_and_switches_pass(self):
        self.check({})
        self.check({'bankBelow': 0.5, 'passes': 3, 'stairs': False})

    def test_bad_values_are_rejected_before_the_refit_runs(self):
        for params in ({'bankBelow': '1'}, {'bankBelow': -1}, {'bankBelow': float('nan')}, {'bankBelow': True},
                       {'stairs': 1}, {'bankbelow': 1.0}):
            with self.subTest(params=params), self.assertRaises(FixError):
                self.check(params)
