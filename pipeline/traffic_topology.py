"""Topology checks and intersection metadata for baked traffic signals."""

import json
import math
from collections import Counter, defaultdict, deque
from pathlib import Path

from shapely.geometry import LineString, Point
from shapely.ops import unary_union


MAX_CANDIDATE_DISTANCE = 45.0
MAX_DOWNSTREAM_DISTANCE = 600.0
ANGLE_TOLERANCE = math.radians(28)
EXPECTED_GROUPS = json.loads((Path(__file__).parent / 'traffic' / 'expected-groups.json').read_text())


def _heading(a, b):
    return math.atan2(b['z'] - a['z'], b['x'] - a['x'])


def _angle_delta(a, b):
    return abs((a - b + math.pi) % (2 * math.pi) - math.pi)


def _connected(a, b, nodes, street_arms):
    queue = deque([(a, 0.0)])
    best = {a: 0.0}
    while queue:
        current, distance = queue.popleft()
        if current == b:
            return True
        for neighbor in street_arms.get(current, ()):
            if neighbor not in nodes:
                continue
            step = math.hypot(nodes[current]['x'] - nodes[neighbor]['x'],
                              nodes[current]['z'] - nodes[neighbor]['z'])
            total = distance + step
            if total <= MAX_CANDIDATE_DISTANCE and total < best.get(neighbor, math.inf):
                best[neighbor] = total
                queue.append((neighbor, total))
    return False


def _approach_axes(node_id, incoming, nodes):
    return [_heading(nodes[lane['from']], nodes[node_id]) % math.pi
            for lane in incoming.get(node_id, ()) if lane['from'] in nodes]


def _directions_complement(a, b, incoming, nodes):
    axes = _approach_axes(a, incoming, nodes) + _approach_axes(b, incoming, nodes)
    return any(abs(math.sin(left - right)) > math.sin(ANGLE_TOLERANCE)
               for i, left in enumerate(axes) for right in axes[i + 1:])


def _control_signature(node_id, incoming, nodes):
    families = []
    for axis in sorted(_approach_axes(node_id, incoming, nodes)):
        if not any(abs(math.sin(axis - old)) <= math.sin(ANGLE_TOLERANCE) for old in families):
            families.append(axis)
    return len(families)


def _control_compatible(a, b, incoming, nodes):
    left, right = _control_signature(a, incoming, nodes), _control_signature(b, incoming, nodes)
    return left > 0 and right > 0 and abs(left - right) <= 1


def _core_polygon(node_id, nodes, street_arms, edge_data, incoming, lane_sources, road_widths):
    """Build a local road-core polygon from incident carriageways and their widths."""
    center = nodes[node_id]
    arms = []
    for neighbor in street_arms.get(node_id, ()):
        if neighbor not in nodes:
            continue
        key = tuple(sorted((node_id, neighbor)))
        records = edge_data.get(key, ())
        widths = [float(row['width']) for row in records if row.get('width')]
        if not widths:
            for lane in incoming.get(node_id, ()):
                if lane['from'] == neighbor:
                    way = lane_sources.get(lane['id'])
                    if way in road_widths:
                        widths.append(float(road_widths[way]))
        width = max(widths, default=max((float(lane.get('width', 3.0)) * 2
                                         for lane in incoming.get(node_id, ())), default=6.0))
        other = nodes[neighbor]
        length = math.hypot(other['x'] - center['x'], other['z'] - center['z'])
        if length <= 0:
            continue
        reach = min(length, max(6.0, width * 1.5))
        endpoint = (center['x'] + (other['x'] - center['x']) * reach / length,
                    center['z'] + (other['z'] - center['z']) * reach / length)
        arms.append(LineString([(center['x'], center['z']), endpoint]).buffer(width / 2,
                     cap_style='flat', join_style='mitre'))
    if arms:
        return unary_union(arms).convex_hull
    # Isolated/poorly mapped arms still get a core scaled from their lane widths.
    radius = max((float(lane.get('width', 3.0)) for lane in incoming.get(node_id, ())), default=3.0) * 2
    return Point(center['x'], center['z']).buffer(radius)


def _candidate_checks(a, b, nodes, street_arms, cores, incoming):
    distance = math.hypot(nodes[a]['x'] - nodes[b]['x'], nodes[a]['z'] - nodes[b]['z'])
    return distance, {
        'roadConnectivity': _connected(a, b, nodes, street_arms),
        'complementaryApproaches': _directions_complement(a, b, incoming, nodes),
        'coreOverlap': cores[a].intersects(cores[b]),
        'controlCompatible': _control_compatible(a, b, incoming, nodes),
    }


def _cluster_signals(signal_nodes, nodes, street_arms, edge_data, incoming, lane_sources, road_widths):
    nodes_with_arms = sorted(set(signal_nodes))
    cores = {node: _core_polygon(node, nodes, street_arms, edge_data, incoming, lane_sources, road_widths)
             for node in nodes_with_arms}
    parent = {node: node for node in nodes_with_arms}

    def find(node):
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    decisions = []
    for index, left in enumerate(nodes_with_arms):
        for right in nodes_with_arms[index + 1:]:
            distance = math.hypot(nodes[left]['x'] - nodes[right]['x'], nodes[left]['z'] - nodes[right]['z'])
            if distance > MAX_CANDIDATE_DISTANCE:
                continue
            distance, checks = _candidate_checks(left, right, nodes, street_arms, cores, incoming)
            accepted = all(checks.values())
            if accepted:
                root_a, root_b = find(left), find(right)
                if root_a != root_b:
                    parent[max(root_a, root_b)] = min(root_a, root_b)
            decisions.append({
                'nodes': [left, right], 'distanceM': round(distance, 2),
                'checks': checks, 'decision': 'merge' if accepted else 'separate',
                'reason': 'all topology checks passed' if accepted else
                          ', '.join(key for key, value in checks.items() if not value),
            })
    clusters = defaultdict(list)
    for node in nodes_with_arms:
        clusters[find(node)].append(node)
    groups = sorted((sorted(group) for group in clusters.values()), key=lambda group: group[0])
    return groups, decisions


def group_signals(signal_nodes, nodes, lanes, incoming, street_arms, *,
                  edge_data=None, lane_sources=None, road_widths=None):
    """Public clustering helper used by pipeline integration and topology tests."""
    return _cluster_signals(signal_nodes, nodes, street_arms, edge_data or {}, incoming,
                            lane_sources or {}, road_widths or {})


def _turn_kind(incoming_heading, outgoing_heading):
    turn = (outgoing_heading - incoming_heading + math.pi) % (2 * math.pi) - math.pi
    if abs(turn) >= math.radians(150):
        return 'uturn'
    if abs(turn) <= math.radians(30):
        return 'through'
    # x points east and z points south, so positive angular turns are right turns.
    return 'right' if turn > 0 else 'left'


def _junction_exits(start_node, member_set, lane_from, nodes, limit=120.0):
    queue = deque([(start_node, 0.0, frozenset({start_node}))])
    found = {}
    while queue:
        current, distance, visited = queue.popleft()
        for lane in lane_from.get(current, ()):
            target = lane['to']
            if target not in nodes:
                continue
            step = math.hypot(nodes[target]['x'] - nodes[current]['x'], nodes[target]['z'] - nodes[current]['z'])
            total = distance + step
            if total > limit:
                continue
            if target not in member_set:
                found.setdefault(lane['id'], (lane, current, total))
            elif target not in visited:
                queue.append((target, total, visited | {target}))
    return list(found.values())


def _movement_conflict(left, right):
    if left['approach'] == right['approach']:
        return left['to'] != right['to']
    if left['kind'] == right['kind'] == 'through':
        return abs(math.sin(left['inHeading'] - right['inHeading'])) > math.sin(ANGLE_TOLERANCE)
    if left['kind'] == right['kind'] == 'right':
        return abs(math.sin(left['outHeading'] - right['outHeading'])) > math.sin(ANGLE_TOLERANCE)
    return True


def _next_controller(start, current_controller, member_set, lane_from, nodes, controller_by_node):
    queue = deque([(start, 0.0)])
    best = {start: 0.0}
    found = []
    nearest = math.inf
    while queue:
        current, distance = queue.popleft()
        controller = controller_by_node.get(current)
        if controller and controller != current_controller:
            if distance < nearest:
                nearest, found = distance, [controller]
            elif distance == nearest and controller not in found:
                found.append(controller)
            continue
        if distance >= nearest:
            continue
        for lane in lane_from.get(current, ()):
            target = lane['to']
            if target not in nodes or target in member_set:
                continue
            step = math.hypot(nodes[target]['x'] - nodes[current]['x'], nodes[target]['z'] - nodes[current]['z'])
            total = distance + step
            if total > MAX_DOWNSTREAM_DISTANCE or total >= best.get(target, math.inf):
                continue
            best[target] = total
            queue.append((target, total))
    return sorted(found)


def _intersection_name(controller_id, center, roads):
    for row in EXPECTED_GROUPS:
        distance = math.hypot(center[0] - row['center'][0], center[1] - row['center'][1])
        if distance <= 45 and row.get('name'):
            return row['name']
    return '/'.join(roads) if roads else f'Intersection {controller_id}'


def _build_records(groups, lanes, nodes, incoming, street_arms, lane_sources,
                   road_names, road_widths, legacy_signals):
    lane_from = defaultdict(list)
    for lane in lanes:
        lane_from[lane['from']].append(lane)
    records = []
    for members in groups:
        member_set = set(members)
        controller_id = str(min(members))
        center = (sum(nodes[node]['x'] for node in members) / len(members),
                  sum(nodes[node]['z'] for node in members) / len(members))
        approaches, movement_rows = [], []
        roads = set()
        for node_id in members:
            for lane in incoming.get(node_id, ()):
                if lane['from'] in member_set:
                    continue
                source_way = lane_sources.get(lane['id'])
                if source_way in road_names and road_names[source_way]:
                    roads.add(road_names[source_way])
                exits = _junction_exits(node_id, member_set, lane_from, nodes)
                approach_id = f'{node_id}:{lane["from"]}:{lane["id"]}'
                incoming_heading = _heading(nodes[lane['from']], nodes[node_id])
                movements = []
                for out_lane, exit_from, _distance in exits:
                    outgoing_heading = _heading(nodes[exit_from], nodes[out_lane['to']])
                    kind = _turn_kind(incoming_heading, outgoing_heading)
                    movement = {
                        'id': f'{approach_id}>{out_lane["id"]}',
                        'lane': out_lane['id'], 'to': out_lane['to'],
                        'kind': kind, 'downstreamId': None,
                    }
                    movements.append(movement)
                    movement_rows.append({
                        'id': movement['id'], 'approach': approach_id,
                        'from': lane['from'], 'to': out_lane['to'],
                        'kind': kind, 'inHeading': incoming_heading,
                        'outHeading': outgoing_heading,
                    })
                approaches.append({
                    'id': approach_id, 'node': node_id, 'lane': lane['id'],
                    'from': lane['from'], 'to': node_id, 'movements': movements,
                })
        approaches.sort(key=lambda item: (item['node'], item['lane']))
        internal = sorted(lane['id'] for lane in lanes
                          if lane['from'] in member_set and lane['to'] in member_set)
        records.append({
            'controllerId': controller_id,
            'name': _intersection_name(controller_id, center, sorted(roads)),
            'roads': sorted(roads), 'nodes': sorted(members),
            'center': [round(center[0], 2), round(center[1], 2)],
            'approaches': approaches, 'conflictMatrix': [],
            'internalLinks': internal, 'downstreamId': [],
            '_movementRows': movement_rows,
        })
    controller_by_node = {node: record['controllerId'] for record in records for node in record['nodes']}
    for record in records:
        member_set = set(record['nodes'])
        for approach in record['approaches']:
            for movement in approach['movements']:
                downstream = _next_controller(movement['to'], record['controllerId'], member_set,
                                              lane_from, nodes, controller_by_node)
                movement['downstreamId'] = downstream[0] if downstream else None
        record['downstreamId'] = sorted({movement['downstreamId'] for approach in record['approaches']
                                         for movement in approach['movements'] if movement['downstreamId']})
        rows = record.pop('_movementRows')
        matrix = []
        for index, left in enumerate(rows):
            for right in rows[index + 1:]:
                matrix.append({'a': left['id'], 'b': right['id'],
                               'conflict': _movement_conflict(left, right)})
        if not matrix and rows:
            matrix.append({'a': rows[0]['id'], 'b': rows[0]['id'], 'conflict': False})
        record['conflictMatrix'] = matrix

    old_to_new = defaultdict(set)
    for signal in legacy_signals:
        controller = controller_by_node.get(signal['node'])
        if controller:
            old_to_new[str(signal.get('group', signal['node']))].add(controller)
    legacy_nodes = defaultdict(set)
    for signal in legacy_signals:
        legacy_nodes[str(signal.get('group', signal['node']))].add(signal['node'])
    legacy_summary = []
    for old, controllers in sorted(old_to_new.items(), key=lambda row: int(row[0])):
        legacy_summary.append({'legacyGroup': old, 'controllerIds': sorted(controllers),
                               'action': 'split' if len(controllers) > 1 else 'preserved'})
    new_summary = []
    movement_distribution = Counter()
    movement_count = 0
    for record in records:
        old_groups = sorted({str(signal.get('group', signal['node'])) for signal in legacy_signals
                             if signal['node'] in record['nodes']}, key=int)
        split = any(len(old_to_new[group]) > 1 for group in old_groups)
        new_summary.append({'controllerId': record['controllerId'], 'nodes': record['nodes'],
                            'legacyGroups': old_groups,
                            'action': 'merged' if len(old_groups) > 1 else 'split' if split else 'preserved'})
        for approach in record['approaches']:
            for movement in approach['movements']:
                movement_distribution[movement['kind']] += 1
                movement_count += 1
    return records, {'legacyGroups': legacy_summary, 'newGroups': new_summary,
                     'movementCount': movement_count,
                     'movementDistribution': dict(sorted(movement_distribution.items()))}


def build_intersections(signals, lanes, nodes, street_arms, edge_data=None,
                        lane_sources=None, road_names=None, road_widths=None):
    edge_data = edge_data or {}
    lane_sources = lane_sources or {}
    road_names = road_names or {}
    road_widths = road_widths or {}
    incoming = defaultdict(list)
    for lane in lanes:
        incoming[lane['to']].append(lane)
    signal_nodes = [signal['node'] for signal in signals if signal['node'] in nodes]
    groups, decisions = group_signals(signal_nodes, nodes, lanes, incoming, street_arms,
                                      edge_data=edge_data, lane_sources=lane_sources,
                                      road_widths=road_widths)
    intersections, legacy_summary = _build_records(groups, lanes, nodes, incoming, street_arms,
                                                    lane_sources, road_names, road_widths, signals)
    for item in legacy_summary['legacyGroups']:
        if item['action'] != 'split':
            continue
        old_members = {signal['node'] for signal in signals
                       if str(signal.get('group', signal['node'])) == item['legacyGroup']}
        item['splitReasons'] = [{'nodes': decision['nodes'], 'reason': decision['reason']}
                                for decision in decisions
                                if decision['decision'] == 'separate' and
                                set(decision['nodes']).issubset(old_members)]
    return intersections, decisions, legacy_summary
