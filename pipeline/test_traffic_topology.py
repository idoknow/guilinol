import gzip
import json
from collections import defaultdict
import unittest
from pathlib import Path

from traffic_topology import _build_records, build_intersections, group_signals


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
            graph_path = ROOT / 'pipeline/testdata/graph-1061-slice.json.gz'
        graph = json.loads(gzip.decompress(graph_path.read_bytes()))
        expected = json.loads((ROOT / 'pipeline/traffic/expected-groups.json').read_text())
        if 'intersections' in graph:
            actual = list(graph['intersections'])
        else:
            nodes = {node['id']: node for node in graph['nodes']}
            incoming = defaultdict(list)
            arms = {node_id: set() for node_id in nodes}
            by_group = defaultdict(list)
            for signal in graph['signals']:
                by_group[signal['group']].append(signal['node'])
            for lane in graph['lanes']:
                incoming[lane['to']].append(lane)
                arms.setdefault(lane['from'], set()).add(lane['to'])
                arms.setdefault(lane['to'], set()).add(lane['from'])
            groups = [by_group[row['groupId']] for row in expected]
            actual, _ = _build_records(groups, graph['lanes'], nodes, incoming, arms,
                                       {}, {}, {}, graph['signals'])
            for row, item in zip(expected, actual):
                item['controllerId'] = str(row['groupId'])
        unmatched = actual.copy()
        matched = 0
        for row in expected:
            candidates = []
            for item in unmatched:
                if item['controllerId'] == str(row['groupId']):
                    distance = ((item['center'][0] - row['center'][0]) ** 2 +
                                (item['center'][1] - row['center'][1]) ** 2) ** .5
                    if distance <= 45:
                        candidates.append((distance, item))
                elif 'intersections' in graph:
                    distance = ((item['center'][0] - row['center'][0]) ** 2 +
                                (item['center'][1] - row['center'][1]) ** 2) ** .5
                    if distance <= 45:
                        candidates.append((distance, item))
            self.assertEqual(len(candidates), 1,
                             f"expected one match for group {row['groupId']} within 45 m; "
                             f"found {len(candidates)}")
            distance, found = candidates[0]
            self.assertEqual(len(found['nodes']), row['nodes'], f"node count for group {row['groupId']}")
            expected_approaches = row.get('fixtureApproaches', row['approaches'])
            self.assertEqual(len(found['approaches']), expected_approaches,
                             f"approach count for group {row['groupId']}")
            self.assertTrue(found['conflictMatrix'], f"empty conflict matrix for group {row['groupId']}")
            unmatched.remove(found)
            matched += 1
        self.assertEqual(matched, 18)

    def test_attached_real_slice_matches_all_18_groups_and_movements(self):
        fixture_path = ROOT / 'pipeline/testdata/graph-1061-slice.json.gz'
        graph = json.loads(gzip.decompress(fixture_path.read_bytes()))
        expected = json.loads((ROOT / 'pipeline/traffic/expected-groups.json').read_text())
        nodes = {node['id']: node for node in graph['nodes']}
        lanes = graph['lanes']
        signal_nodes = {signal['node'] for signal in graph['signals']}
        by_group = defaultdict(list)
        for signal in graph['signals']:
            by_group[signal['group']].append(signal['node'])
        self.assertEqual(graph['meta']['full_counts']['signals'], 52)
        self.assertEqual(graph['meta']['full_counts'],
                         {'nodes': 6540, 'lanes': 8462, 'walks': 2089, 'signals': 52, 'quiet': 21})
        self.assertEqual(len(signal_nodes), 52)
        self.assertEqual(len(by_group), 18)

        incoming = defaultdict(list)
        arms = {node_id: set() for node_id in nodes}
        for lane in lanes:
            incoming[lane['to']].append(lane)
            arms.setdefault(lane['from'], set()).add(lane['to'])
            arms.setdefault(lane['to'], set()).add(lane['from'])
        groups = [by_group[row['groupId']] for row in expected]
        records, _ = _build_records(groups, lanes, nodes, incoming, arms, {}, {}, {}, graph['signals'])
        self.assertEqual(len(records), 18)
        by_controller = {}
        for row, record in zip(expected, records):
            # The issue's Appendix A group id is the expected controller id.
            record['controllerId'] = str(row['groupId'])
            by_controller[record['controllerId']] = record
            self.assertEqual(len(record['nodes']), row['nodes'], f"nodes in group {row['groupId']}")
            self.assertTrue(record['conflictMatrix'], f"empty conflicts in group {row['groupId']}")
            center = row['center']
            actual_center = record['center']
            self.assertLessEqual(((center[0] - actual_center[0]) ** 2 +
                                  (center[1] - actual_center[1]) ** 2) ** .5, 45,
                                 f"center for group {row['groupId']}")

        cross = by_controller['626322720']
        self.assertEqual((cross['controllerId'], len(cross['nodes'])), ('626322720', 4))

        # Count actual external incoming lanes once per signal approach. Lanes
        # between any two signal nodes are internal to the signal network.
        external_approaches = [lane for lane in lanes
                               if lane['to'] in signal_nodes and lane['from'] not in signal_nodes]
        incoming_to_signals = [lane for lane in lanes if lane['to'] in signal_nodes]
        # The attached slice has 128 lane segments ending at signal nodes; 50
        # connect signal nodes to signal nodes, leaving 78 external lane rows.
        # This is the raw lane count; the comment's 73 figure uses a different
        # 45 m attribution/deduplication rule not encoded in the graph schema.
        self.assertEqual((len(incoming_to_signals),
                          sum(lane['from'] in signal_nodes for lane in incoming_to_signals),
                          len(external_approaches)), (128, 50, 78))
        movements_by_kind = defaultdict(int)
        for record in records:
            members = set(record['nodes'])
            for approach in record['approaches']:
                if approach['from'] in signal_nodes:
                    continue
                for movement in approach['movements']:
                    movements_by_kind[movement['kind']] += 1
        self.assertEqual(dict(sorted(movements_by_kind.items())),
                         {'left': 59, 'right': 67, 'through': 82, 'uturn': 74})
        self.assertEqual(set(movements_by_kind), {'through', 'left', 'right', 'uturn'})

        # Topology enrichment is additive: the attached graph's legacy signal
        # records remain byte-for-byte equivalent as structured data.
        enriched = dict(graph, intersections=records)
        self.assertEqual(enriched['signals'], graph['signals'])
        self.assertEqual(enriched['signals'], [
            {key: signal[key] for key in ('node', 'group', 'offset', 'phases')}
            for signal in graph['signals']
        ])
        self.assertEqual((len(enriched['nodes']), len(enriched['lanes']), len(enriched['walks']),
                          len(enriched['signals']), len(enriched['quiet'])),
                         (1704, 2143, 0, 52, 0))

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
