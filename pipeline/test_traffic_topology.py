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
        for node in nodes:
            street_arms.setdefault(node, set())
        for a in (1, 2, 3, 4):
            for b in (1, 2, 3, 4):
                if a != b:
                    street_arms[a].add(b)
        signals = [{'node': node} for node in (1, 2, 3, 4)]
        intersections, events = build_intersections(signals, lanes, nodes, street_arms)
        self.assertEqual(len(intersections), 1)
        intersection = intersections[0]
        self.assertEqual(intersection['nodes'], [1, 2, 3, 4])
        self.assertEqual(intersection['controllerId'], '1')
        self.assertTrue(intersection['approaches'])
        self.assertTrue(intersection['conflictMatrix'])
        self.assertTrue(intersection['internalLinks'] == [])
        self.assertEqual(len([event for event in events if event['action'] == 'merge']), 3)


if __name__ == '__main__':
    unittest.main()
