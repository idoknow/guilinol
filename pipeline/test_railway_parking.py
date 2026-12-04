import json
import unittest
from pathlib import Path

from railway_parking import BRIDGE, CAR_RADIUS_M, LEVEL, TUNNEL, Corridors

STYLE = json.loads(Path(__file__).with_name('railway-style.json').read_bytes())


def corridor(flags, y=10.0):
    return Corridors([(0, 0, y, 100, 0, y, flags)], STYLE)


class RailwayParkingTest(unittest.TestCase):
    def test_at_grade_track_clears_three_metres_past_the_outer_rail(self):
        reach = STYLE['gauge']/2 + STYLE['headWidth'] + 3
        track = corridor(0)
        self.assertTrue(track.blocked(50, reach+CAR_RADIUS_M-.1, CAR_RADIUS_M, 10))
        self.assertFalse(track.blocked(50, reach+CAR_RADIUS_M+.1, CAR_RADIUS_M, 10))

    def test_cars_under_a_viaduct_stay(self):
        bridge = corridor(BRIDGE, y=18)
        self.assertFalse(bridge.blocked(50, 0, CAR_RADIUS_M, 10))
        self.assertTrue(bridge.blocked(50, 0, CAR_RADIUS_M, 18))
        # Sidewalk bikes carry no height: bridges never drop them.
        self.assertFalse(bridge.blocked(50, 0, 1.1))

    def test_tunnels_never_block(self):
        self.assertFalse(corridor(TUNNEL).blocked(50, 0, CAR_RADIUS_M, 10))

    def test_level_crossing_blocks_on_the_paving(self):
        self.assertTrue(corridor(LEVEL).blocked(50, 1, CAR_RADIUS_M, 10))


if __name__ == '__main__':
    unittest.main()
