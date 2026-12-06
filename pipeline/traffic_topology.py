"""Topology checks and intersection metadata for baked traffic signals."""

import math
from collections import defaultdict, deque

from shapely.geometry import Point


MAX_CANDIDATE_DISTANCE = 45.0
CORE_RADIUS = 12.0


def _heading(a, b):
    return math.atan2(b['z'] - a['z'], b['x'] - a['x'])


def _angle_delta(a, b):
    return abs((a - b + math.pi) % (2 * math.pi) - math.pi)


def _connected(a, b, nodes, street_arms):
    """Whether the candidate signals share a short, mapped street connection."""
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
    axes = []
    for lane in incoming.get(node_id, ()):
        if lane['from'] not in nodes:
            continue
        # Opposite travel directions share an axis.
        axes.append(_heading(nodes[lane['from']], nodes[node_id]) % math.pi)
    return axes


def _directions_complement(a, b, incoming, nodes):
    axes = _approach_axes(a, incoming, nodes) + _approach_axes(b, incoming, nodes)
    if len(axes) < 2:
        return False
    # A second signal on a parallel carriageway is not a multi-arm intersection.
    return any(abs(math.sin(left - right)) > math.sin(math.radians(28))
               for i, left in enumerate(axes) for right in axes[i + 1:])


def _control_compatible(a, b, incoming, nodes):
    """Avoid combining controls whose incoming movement families cannot share phases."""
    def family_count(node_id):
        axes = sorted(_approach_axes(node_id, incoming, nodes))
        families = []
        for axis in axes:
            if not families or all(abs(math.sin(axis - old)) > math.sin(math.radians(28)) for old in families):
                families.append(axis)
        return len(families)
    left, right = family_count(a), family_count(b)
    return left > 0 and right > 0 and abs(left - right) <= 1


def _movement(in_lane, out_lane, nodes):
    origin = nodes[in_lane['from']]
    pivot = nodes[in_lane['to']]
    target = nodes[out_lane['to']]
    before = _heading(origin, pivot)
    after = _heading(pivot, target)
    turn = (after - before + math.pi) % (2 * math.pi) - math.pi
    if abs(turn) >= math.radians(150):
        return 'uturn'
    if abs(turn) <= math.radians(30):
        return 'through'
    # z grows southward in this world coordinate system.
    return 'left' if turn < 0 else 'right'


def _intersections(groups, signals, lanes, nodes, incoming, street_arms):
    lane_from = defaultdict(list)
    for lane in lanes:
        lane_from[lane['from']].append(lane)
    records = []
    for members in groups:
        member_set = set(members)
        center = (sum(nodes[node]['x'] for node in members) / len(members),
                  sum(nodes[node]['z'] for node in members) / len(members))
        approaches = []
        for node_id in members:
            for lane in incoming.get(node_id, ()):
                outs = lane_from.get(node_id, ())
                if not outs:
                    continue
                out_lane = min(outs, key=lambda candidate: _angle_delta(
                    _heading(nodes[lane['from']], nodes[node_id]),
                    _heading(nodes[node_id], nodes[candidate['to']])))
                movement = _movement(lane, out_lane, nodes)
                approach_id = f"{node_id}:{lane['from']}:{lane['id']}"
                approaches.append({
                    'id': approach_id, 'node': node_id, 'lane': lane['id'],
                    'from': lane['from'], 'to': node_id, 'movement': movement,
                    'downstreamId': out_lane['to'],
                    'heading': round(_heading(nodes[lane['from']], nodes[node_id]), 6),
                })
        approaches.sort(key=lambda item: (item['node'], item['lane']))
        conflicts = []
        for i, left in enumerate(approaches):
            for right in approaches[i + 1:]:
                # Different incoming streams are conservatively treated as conflicting
                # unless they are near-parallel and travel in the same direction.
                a = left['heading']
                b = right['heading']
                conflict = abs(math.sin(a - b)) > math.sin(math.radians(28)) or left['movement'] != right['movement']
                conflicts.append({'a': left['id'], 'b': right['id'], 'conflict': conflict})
        internal = sorted(lane['id'] for lane in lanes
                          if lane['from'] in member_set and lane['to'] in member_set)
        downstream = sorted({item['downstreamId'] for item in approaches
                             if item['downstreamId'] not in member_set})
        controller_id = str(min(members))
        records.append({
            'controllerId': controller_id,
            'name': f"Intersection {controller_id}",
            'nodes': sorted(members),
            'center': [round(center[0], 2), round(center[1], 2)],
            'approaches': approaches,
            'conflictMatrix': conflicts,
            'internalLinks': internal,
            'downstreamId': downstream,
        })
    return records


def group_signals(signal_nodes, nodes, lanes, incoming, street_arms):
    """Cluster 45 m candidates, applying four auditable topology checks."""
    candidates = sorted(signal_nodes)
    groups = [{node} for node in candidates]
    log = []
    lane_index = {node: incoming.get(node, ()) for node in candidates}
    changed = True
    while changed:
        changed = False
        for i, left in enumerate(groups):
            if changed:
                break
            for right in groups[i + 1:]:
                a, b = min(left), min(right)
                distance = min(math.hypot(nodes[x]['x'] - nodes[y]['x'], nodes[x]['z'] - nodes[y]['z'])
                               for x in left for y in right)
                if distance > MAX_CANDIDATE_DISTANCE:
                    continue
                checks = {
                    'roadConnectivity': any(_connected(x, y, nodes, street_arms) for x in left for y in right),
                    'complementaryApproaches': any(_directions_complement(x, y, lane_index, nodes) for x in left for y in right),
                    'coreOverlap': any(Point(nodes[x]['x'], nodes[x]['z']).buffer(CORE_RADIUS).intersects(
                        Point(nodes[y]['x'], nodes[y]['z']).buffer(CORE_RADIUS)) for x in left for y in right),
                    'controlCompatible': any(_control_compatible(x, y, lane_index, nodes) for x in left for y in right),
                }
                if all(checks.values()):
                    left.update(right)
                    groups.remove(right)
                    log.append({'action': 'merge', 'nodes': sorted(left), 'distanceM': round(distance, 2),
                                'checks': checks, 'reason': 'all four topology checks passed'})
                    changed = True
                    break
                log.append({'action': 'keep_separate', 'nodes': [a, b], 'distanceM': round(distance, 2),
                            'checks': checks, 'reason': ', '.join(k for k, passed in checks.items() if not passed)})
    groups = [sorted(group) for group in sorted(groups, key=lambda group: min(group))]
    return groups, log


def build_intersections(signals, lanes, nodes, street_arms):
    incoming = defaultdict(list)
    for lane in lanes:
        incoming[lane['to']].append(lane)
    signal_nodes = [signal['node'] for signal in signals if signal['node'] in nodes]
    groups, log = group_signals(signal_nodes, nodes, lanes, incoming, street_arms)
    intersections = _intersections(groups, signals, lanes, nodes, incoming, street_arms)
    controller_by_node = {node: record['controllerId'] for record in intersections for node in record['nodes']}
    for record in intersections:
        for approach in record['approaches']:
            downstream_node = approach['downstreamId']
            approach['downstreamId'] = controller_by_node.get(downstream_node)
        record['downstreamId'] = sorted({approach['downstreamId'] for approach in record['approaches']
                                        if approach['downstreamId'] and
                                        approach['downstreamId'] != record['controllerId']})
    return intersections, log
