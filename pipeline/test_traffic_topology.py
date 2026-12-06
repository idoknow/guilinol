import gzip
import json
import unittest
from pathlib import Path

from traffic_topology import build_intersections, group_signals


ROOT = Path(__file__).resolve().parents[1]


class TrafficTopologyTests(unittest.TestCase):
    def test_expected_table_covers_all_local_appendix_groups(self):
        expected = json.loads((ROOT / 'pipeline/traffic/expected-groups.json').read_text())
        self.assertEqual(len(expected), 18)
        self.assertEqual(len({row['groupId'] for row in expected}), 18)
        self.assertTrue(all(row['nodes'] > 0 and row['approaches'] > 0 for row in expected))
        self.assertTrue(all(row['approachCountSource'] == 'V2.4 Appendix A' for row in expected))
        cross = next(row for row in expected if row.get('name') == '十字街')
        self.assertEqual((cross['nodes'], cross['groupId']), (4, 626322720))

    def test_baked_development_world_matches_all_18_expected_groups(self):
        graph_path = ROOT / 'public/world/roads/graph.json.gz'
        if not graph_path.exists():
            self.skipTest('local development world is not present; bake graph.json.gz to enable data comparison')
        graph = json.loads(gzip.decompress(graph_path.read_bytes()))
        expected = json.loads((ROOT / 'pipeline/traffic/expected-groups.json').read_text())
        actual = list(graph.get('intersections', ()))
        self.assertEqual(len(actual), len(expected))
        unmatched = actual.copy()
        for row in expected:
            candidates = sorted(unmatched, key=lambda item: ((item['center'][0] - row['center'][0]) ** 2 +
                                                              (item['center'][1] - row['center'][1]) ** 2) ** .5)
            self.assertTrue(candidates, f"missing expected group {row['groupId']}")
            found = candidates[0]
            distance = ((found['center'][0] - row['center'][0]) ** 2 +
                        (found['center'][1] - row['center'][1]) ** 2) ** .5
            self.assertLessEqual(distance, 45, f"group {row['groupId']} center is {distance:.1f} m away")
            self.assertEqual(len(found['nodes']), row['nodes'], f"node count for group {row['groupId']}")
            self.assertEqual(len(found['approaches']), row['approaches'], f"approach count for group {row['groupId']}")
            self.assertTrue(found['conflictMatrix'], f"empty conflict matrix for group {row['groupId']}")
            unmatched.remove(found)

    def test_separate_parallel_controls_fail_direction_check(self):
        nodes = {
            1: {'x': -8, 'z': 0}, 2: {'x': 8, 'z': 0},
            11: {'x': -18, 'z': 0}, 12: {'x': -8, 'z': 10},
            21: {'x': -2, 'z': 0}, 22: {'x': 8, 'z': 10},
        }
        incoming = {1: [{'from': 11}], 2: [{'from': 21}]}
        groups, log = group_signals([1, 2], nodes, [], incoming, {1: {2}, 2: {1}})
        self.assertEqual(groups, [[1], [2]])
        self.assertEqual(log[-1]['checks']['roadConnectivity'], True)
        self.assertEqual(log[-1]['checks']['complementaryApproaches'], False)

    def test_four_signal_nodes_make_one_intersection_with_conflicts(self):
        nodes = {1: {'x': -6, 'z': -6}, 2: {'x': 6, 'z': -6},
                 3: {'x': 6, 'z': 6}, 4: {'x': -6, 'z': 6}}
        lanes = []
        street_arms = {node: set() for node in nodes}
        for node_id, point in list(nodes.items()):
            x, z = point['x'], point['z']
            for offset, (dx, dz) in enumerate(((-12, 0), (12, 0), (0, -12), (0, 12)), 10):
                source = node_id * 100 + offset
                nodes[source] = {'x': x + dx, 'z': z + dz}
                lanes.append({'id': len(lanes), 'from': source, 'to': node_id})
            target = node_id * 100 + 90
            nodes[target] = {'x': x + 24, 'z': z + 24}
            lanes.append({'id': len(lanes), 'from': node_id, 'to': target})
        lanes.append({'id': len(lanes), 'from': 1, 'to': 2})
        for node in nodes:
            street_arms.setdefault(node, set())
        for a in (1, 2, 3, 4):
            for b in (1, 2, 3, 4):
                if a != b:
                    street_arms[a].add(b)
        signals = [{'node': node, 'group': 1} for node in (1, 2, 3, 4)]
        intersections, events, legacy_summary = build_intersections(signals, lanes, nodes, street_arms)
        self.assertEqual(len(intersections), 1)
        intersection = intersections[0]
        self.assertEqual(intersection['nodes'], [1, 2, 3, 4])
        self.assertEqual(intersection['controllerId'], '1')
        self.assertTrue(intersection['approaches'])
        self.assertTrue(intersection['conflictMatrix'])
        self.assertEqual(intersection['internalLinks'], [len(lanes) - 1])
        self.assertEqual(len(events), len({tuple(event['nodes']) for event in events}))
        self.assertEqual(len([event for event in events if event['decision'] == 'merge']), 6)
        self.assertEqual(legacy_summary['legacyGroups'][0]['controllerIds'], ['1'])
        self.assertEqual(len(intersection['approaches']), 16)
        self.assertTrue(all(approach['from'] not in intersection['nodes']
                            for approach in intersection['approaches']))
        self.assertTrue(any(len(approach['movements']) > 1 for approach in intersection['approaches']))

    def test_road_width_core_overlaps_at_26m_signal_separation(self):
        nodes = {
            1: {'x': 0, 'z': 0}, 2: {'x': 26.1, 'z': 0},
            10: {'x': 10, 'z': 0}, 11: {'x': 16.1, 'z': 0},
            12: {'x': 0, 'z': 12}, 13: {'x': 0, 'z': -12},
            14: {'x': 26.1, 'z': 12}, 15: {'x': 26.1, 'z': -12},
        }
        arms = {1: {2, 10, 12, 13}, 2: {1, 11, 14, 15}, 10: {1, 11}, 11: {10, 2},
                12: {1}, 13: {1}, 14: {2}, 15: {2}}
        lanes = []
        for node, sources in ((1, (10, 12)), (2, (11, 14))):
            for source in sources:
                lanes.append({'id': len(lanes), 'from': source, 'to': node, 'width': 4})
        edge_data = {tuple(sorted((a, b))): [{'width': 18}] for a, ns in arms.items() for b in ns}
        groups, decisions = group_signals([1, 2], nodes, lanes,
                                          {1: lanes[:2], 2: lanes[2:]}, arms,
                                          edge_data=edge_data)
        self.assertEqual(groups, [[1, 2]], decisions)
        pair = next(row for row in decisions if row['nodes'] == [1, 2])
        self.assertEqual(pair['checks']['coreOverlap'], True)

    def test_all_exit_movements_and_downstream_controller_are_emitted(self):
        nodes = {
            1: {'x': 0, 'z': 0}, 10: {'x': -12, 'z': 0}, 11: {'x': 0, 'z': -12},
            20: {'x': 12, 'z': 0}, 21: {'x': 0, 'z': 12}, 30: {'x': 100, 'z': 0},
            31: {'x': 112, 'z': 0},
        }
        lanes = [
            {'id': 0, 'from': 10, 'to': 1, 'width': 3},
            {'id': 1, 'from': 11, 'to': 1, 'width': 3},
            {'id': 2, 'from': 1, 'to': 20, 'width': 3},
            {'id': 3, 'from': 1, 'to': 21, 'width': 3},
            {'id': 4, 'from': 20, 'to': 30, 'width': 3},
            {'id': 5, 'from': 30, 'to': 31, 'width': 3},
        ]
        arms = {node: set() for node in nodes}
        for lane in lanes:
            arms[lane['from']].add(lane['to'])
            arms[lane['to']].add(lane['from'])
        signals = [{'node': 1, 'group': 1}, {'node': 30, 'group': 30}]
        intersections, _, summary = build_intersections(signals, lanes, nodes, arms)
        main = next(item for item in intersections if item['controllerId'] == '1')
        west_approach = next(item for item in main['approaches'] if item['lane'] == 0)
        self.assertEqual({item['kind'] for item in west_approach['movements']}, {'through', 'right'})
        eastbound_through = next(item for item in west_approach['movements'] if item['to'] == 20)
        self.assertEqual(eastbound_through['downstreamId'], '30')
        self.assertTrue(main['conflictMatrix'])
        self.assertEqual(summary['movementDistribution'], {'left': 1, 'right': 1, 'through': 3})

    def test_legacy_45m_merge_is_split_and_logged_once(self):
        nodes = {
            1: {'x': 0, 'z': 0}, 2: {'x': 18, 'z': 0},
            10: {'x': -10, 'z': 0}, 11: {'x': 10, 'z': 0},
            20: {'x': 8, 'z': 0}, 21: {'x': 28, 'z': 0},
        }
        lanes = [
            {'id': 0, 'from': 10, 'to': 1, 'width': 3},
            {'id': 1, 'from': 11, 'to': 1, 'width': 3},
            {'id': 2, 'from': 20, 'to': 2, 'width': 3},
            {'id': 3, 'from': 21, 'to': 2, 'width': 3},
        ]
        arms = {1: {2, 10, 11}, 2: {1, 20, 21}, 10: {1}, 11: {1}, 20: {2}, 21: {2}}
        signals = [{'node': 1, 'group': 1}, {'node': 2, 'group': 1}]
        intersections, decisions, summary = build_intersections(signals, lanes, nodes, arms)
        self.assertEqual([item['nodes'] for item in intersections], [[1], [2]])
        self.assertEqual(summary['legacyGroups'][0]['action'], 'split')
        self.assertEqual(summary['legacyGroups'][0]['controllerIds'], ['1', '2'])
        self.assertEqual(len(decisions), 1)
        self.assertIn('complementaryApproaches', decisions[0]['reason'])


if __name__ == '__main__':
    unittest.main()
