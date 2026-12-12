"""Regression checks for category G's landmark exclusions, frozen flag and view links."""
import base64
import json

import numpy as np
import unittest
from shapely import Polygon

import audit_buildings as audit


class BuildingAuditTest(unittest.TestCase):
    def tearDown(self):
        audit.init_landmarks([])

    def test_small_cross_tile_overlaps_count_before_the_road_threshold(self):
        # 1.97 m² in one tile and 0.04 m² in the next: 2.01 m² on the carriageway, over the 2 m² line
        from shapely.geometry import box
        road = {0: box(0, 0, 10, 10)}
        parts = []
        for tile, footprint in (('104_39', box(9.015, 0, 11, 2)), ('105_39', box(9.96, 2, 10.96, 3))):
            parts.append(dict(tile=tile, part=0, key=[1, 1500, 0, 0, 2], x=0, z=0, area=2, foot=[[0.0], [1.0]],
                              inner=[None, None], front=[], overlap=audit.street_overlap(footprint, road)))
        self.assertAlmostEqual(parts[1]['overlap']['0'], 0.04)
        row = audit.assess(parts)
        self.assertIn('on-road', row['subs'])
        self.assertEqual(row['overlap'], {'0': 2.0})
        self.assertEqual(audit.assess(parts[1:])['overlap'], {})  # a sliver alone is trimmed from the report row

    def test_a_base_above_the_pavement_is_no_gap_where_the_walls_reach_down(self):
        def part(foot, front):
            return dict(tile='1_1', part=0, key=[1, 1600, 0, 0, 4], x=0, z=0, area=100, foot=[foot, [1.0] * len(foot)],
                        drawn=audit.drawn_bottom(foot), inner=[None, None], front=front, overlap={})
        # downhill: the walls continue to 0.3 m under the lowest outline ground, so the pavement 7 m down is met
        hanging = audit.assess([part([0.0, -4.0, -7.2], [-7.0] * 20)])
        self.assertEqual(hanging['drawn'], -7.5)
        self.assertNotIn('floating', hanging['subs'])
        # level outline: the 3 m skirt ends above a pavement 5 m down behind a drop, which is open
        terrace = audit.assess([part([0.0, -0.5], [-5.0] * 20)])
        self.assertEqual(terrace['drawn'], -3.0)
        self.assertIn('floating', terrace['subs'])
        # a low building on the edge of a 30 m drop: closed, but drawn as a tower down to the ground below
        cliff = audit.assess([part([0.0, -30.0], [-30.0] * 20)])
        self.assertEqual(cliff['subs'], ['tall-footing'])
        # its severity counts the client's outline over deep ground, tile-edge edges included
        cliff = audit.assess([{**part([0.0, -30.0], [-30.0] * 20), 'tall': 4.0}])
        self.assertAlmostEqual(cliff['severity']['tall-footing'], 30.3 * 4.0)
        # each part at its own depth: a 15 m wing does not count at the 30 m wing's depth
        wings = audit.assess([{**part([0.0, -30.0], [-30.0] * 20), 'tall': 4.0},
                              {**part([0.0, -15.0], [-15.0] * 20), 'tall': 2.0}])
        self.assertAlmostEqual(wings['severity']['tall-footing'], 30.3 * 4.0 + 15.3 * 2.0)

    def test_each_part_is_judged_against_its_own_frontage(self):
        def part(n, foot, front):
            return dict(tile='1_1', part=n, key=[1, 1600, 0, 0, 4], x=0, z=0, area=100, foot=[foot, [1.0] * len(foot)],
                        drawn=audit.drawn_bottom(foot), inner=[None, None], front=front, overlap={})
        # the hanging wing reaches its pavement; the level wing's 3 m skirt ends above its pavement 5 m down
        row = audit.assess([part(0, [0.0, -7.2], [-7.0] * 30), part(1, [0.0, -0.5], [-5.0] * 20)])
        self.assertIn('floating', row['subs'])
        # both wings reach their own pavements; against the combined median (-7.2 m) the level wing would float
        row = audit.assess([part(0, [0.0, -0.5], [-2.9] * 20), part(1, [0.0, -7.2], [-7.2] * 30)])
        self.assertNotIn('floating', row['subs'])

    def test_the_client_outline_reads_every_ring_edge_in_two_metre_steps(self):
        # a 5 m edge on the tile's west edge is read too, at 0, 5/3 and 10/3 m; a 1 m courtyard edge once
        xs, zs, ws = audit.client_outline([[(0, 0), (0, 500), (300, 500), (300, 0)], [(100, 100), (200, 100), (200, 200)]])
        points = set(zip(np.round(xs, 3), np.round(zs, 3)))
        self.assertTrue({(0.0, 0.0), (0.0, 1.667), (0.0, 3.333), (0.0, 5.0), (1.0, 1.0), (2.0, 1.0)} <= points)
        self.assertEqual(len(xs), 3 + 2 + 3 + 2 + 1 + 1 + 1)
        self.assertAlmostEqual(float(ws.sum()), 16 + 2 + 2 ** .5)  # every point stands for its share of the outline

    def test_pack_edge_is_the_outer_ring(self):
        chunks = [dict(file=f'{x}_{z}.glc', x=x * 256, z=z * 256) for x in range(3) for z in range(3)]
        self.assertEqual(audit.pack_edge(chunks), {f'{x}_{z}' for x in range(3) for z in range(3)} - {'1_1'})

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

    def test_gate_catches_a_new_member_hidden_by_a_resolved_one(self):
        def finding(sub, tile, part):
            return dict(id=f'G-{sub}-{part}', sub=sub, tile=tile, parts=[[tile, part]], x=part * 20, z=0, view='v')
        before = [finding('sunk', '1_1', 0), finding('sunk', '1_1', 1), finding('floating', '2_2', 3)]
        after = [finding('sunk', '1_1', 1), finding('sunk', '1_2', 4), finding('floating', '2_2', 3)]
        gate = audit.membership(before, after)
        self.assertEqual([f['parts'] for f in gate['sunk']['new']], [[['1_2', 4]]])
        self.assertEqual((gate['sunk']['resolved'], gate['sunk']['persistent']), (1, 1))
        self.assertEqual((gate['floating']['new'], gate['floating']['persistent']), ([], 1))
        self.assertEqual(gate['on-road'], dict(new=[], resolved=0, persistent=0))

    def test_gate_keeps_a_building_whose_group_lost_a_part(self):
        def finding(parts, x, z):
            return dict(id='G', sub='on-road', tile=parts[0][0], parts=parts, x=x, z=z, view='v')
        # B/0 hidden after the fix: A/0 still overlaps the road, so it is the same building, not new + resolved
        before = [finding([['1_1', 0], ['1_2', 0]], 250.0, 10.0)]
        after = [finding([['1_1', 0]], 240.0, 10.0)]
        self.assertEqual(audit.membership(before, after)['on-road'], dict(new=[], resolved=0, persistent=1))

    def test_gate_matches_renumbered_parts_by_position_only_nearby(self):
        def finding(part, x, z):
            return dict(id='G', sub='sunk', tile='1_1', parts=[['1_1', part]], x=x, z=z, view='v')
        # a rebuild renumbered the part, the building stayed put: persistent
        gate = audit.membership([finding(3, 100.0, 100.0)], [finding(5, 100.4, 100.0)])
        self.assertEqual((gate['sunk']['new'], gate['sunk']['persistent']), ([], 1))
        # a tower on the podium that was sunk before: same centre, another base, so it is a new member
        tower = dict(finding(5, 100.0, 100.0), y=158.0)
        gate = audit.membership([dict(finding(3, 100.0, 100.0), y=150.0)], [tower])
        self.assertEqual((len(gate['sunk']['new']), gate['sunk']['resolved']), (1, 1))
        # the old index now names a building across the tile: new, and the old one resolved
        gate = audit.membership([finding(3, 10.0, 10.0)], [finding(3, 200.0, 200.0)])
        self.assertEqual((len(gate['sunk']['new']), gate['sunk']['resolved']), (1, 1))


if __name__ == '__main__':
    unittest.main()
