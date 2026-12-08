"""Regression checks for category G's landmark exclusions, frozen flag and view links."""
import base64
import json
import unittest
from shapely import Polygon

import audit_buildings as audit


class BuildingAuditTest(unittest.TestCase):
    def tearDown(self):
        audit.init_landmarks([])

    def test_landmark_coverage_preserves_courtyards_and_partial_buildings(self):
        shell = [(0, 0), (20, 0), (20, 20), (0, 20)]
        hole = [(5, 5), (15, 5), (15, 15), (5, 15)]
        audit.init_landmarks([Polygon(shell, [hole])])
        entry = dict(x=0, z=0)
        self.assertTrue(audit.covered_by_landmark([[(100, 100), (400, 100), (400, 400), (100, 400)]], entry))
        self.assertFalse(audit.covered_by_landmark([[(600, 600), (900, 600), (900, 900), (600, 900)]], entry))
        self.assertFalse(audit.covered_by_landmark([[(1900, 100), (2100, 100), (2100, 400)]], entry))

    def test_frozen_core_boundary_uses_tile_centres(self):
        west, north, _, _ = audit.EXTENT
        self.assertTrue(audit.frozen_tile(dict(x=west+256, z=north+256)))
        self.assertFalse(audit.frozen_tile(dict(x=west, z=north+256)))

    def test_view_link_uses_world_position_and_supplied_build(self):
        build = 'a' * 40
        token = audit.view_link(dict(x=1040.5, z=152.4, y=146), build).split('view=')[1]
        view = json.loads(base64.urlsafe_b64decode(token + '=' * (-len(token) % 4)))
        self.assertEqual((view['x'], view['y'], view['z']), (1044.5, 147.7, 159.4))
        self.assertEqual(view['build'], build)
        self.assertEqual(view['mode'], 'fly')
        self.assertEqual(view['yaw'], 29.7)


if __name__ == '__main__':
    unittest.main()
