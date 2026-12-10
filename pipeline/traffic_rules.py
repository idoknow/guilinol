"""Traffic-rule road data and signal programmes (IDOK-1161, rules doc sections 1-2).

Reads the baked road network (`roads/graph.json.gz` and every streaming cell) and writes, in place:

* `junctions`: one record per junction (signal group, or unsignalised node with >= 3 motor arms):
  polygon, road rank, approaches with lane connectors and stop line, inferred crosswalks.
* `signals`: one fixed-time programme per signalised node (same programme on every node of a group):
  protected left arrows where an approach has a dedicated left lane, 3 s green flash, 3 s yellow,
  2 s all red, >= 15 s minimum green, pedestrian green / red-flash, arterial green wave, night flash
  for minor junctions. Evaluated by `lib/traffic-core/signals.mjs`.
* lane `limit`: speed limit in km/h per rules doc section 1 (OSM maxspeed first).

Idempotent: inputs are lanes, nodes and the signal node/group list, which this step never changes.

Usage as a world step: uv run --locked python pipeline/traffic_rules.py WORLD_DIR
"""
import gzip
import hashlib
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OSM_EXTRACT = ROOT / 'pipeline' / 'data' / 'traffic-osm.json'

# Road class rank: higher wins at unsignalised junctions (rules doc 3.2 item 4).
RANK = {'motorway': 6, 'trunk': 5, 'primary': 4, 'secondary': 3, 'tertiary': 2, 'unclassified': 1,
        'residential': 1, 'busway': 1, 'service': 0, 'living_street': 0}
ARTERIAL = {'motorway', 'trunk', 'primary', 'secondary'}
NO_CENTRE_LINE = {'service', 'living_street'}

YELLOW = 3
ALL_RED = 2
GREEN_FLASH = 3
MIN_GREEN = 15
PED_MIN_GREEN = 7
PED_SPEED = 1.2  # m/s, slowest walker the clearance is sized for
CYCLE_MIN, CYCLE_MAX = 60, 120
WAVE_SPEED = 40 / 3.6  # m/s
WAVE_MIN, WAVE_MAX = 300, 800  # m between coordinated junctions
CROSSWALK_WIDTH = 4.0
GROUP_REACH = 55  # m, same as the sim's expanded signal group (web/src/traffic/sim.ts compileJunctionRealism)
CLUSTER_LINK = 15  # m, unsignalised junction nodes closer than this along a lane are one junction


def r1(value):
    return round(value, 1)


def r2(value):
    return round(value, 2)


def wrap(angle):
    return (angle + math.pi) % (2 * math.pi) - math.pi


def turn_of(enter, leave, back):
    """Movement letter from approach heading to exit heading (x east, z south: negative = left)."""
    if back:
        return 'U'
    delta = wrap(leave - enter)
    if abs(delta) > math.radians(150):
        return 'U'
    if abs(delta) <= math.radians(35):
        return 'S'
    return 'L' if delta < 0 else 'R'


def convex_hull(points):
    points = sorted(set(points))
    if len(points) <= 2:
        return points
    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lower, upper = [], []
    for p in points:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(points):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def hash32(text):
    return int.from_bytes(hashlib.sha1(text.encode()).digest()[:4], 'big')


class Network:
    def __init__(self, graph):
        self.nodes = {node['id']: node for node in graph['nodes']}
        self.lanes = {lane['id']: lane for lane in graph['lanes']}
        motor = [lane for lane in graph['lanes'] if lane['kind'] == 'motor'
                 and lane['from'] in self.nodes and lane['to'] in self.nodes]
        self.motor = motor
        self.into = defaultdict(list)
        self.out = defaultdict(list)
        self.arms = defaultdict(set)
        for lane in motor:
            self.into[lane['to']].append(lane)
            self.out[lane['from']].append(lane)
            self.arms[lane['from']].add(lane['to'])
            self.arms[lane['to']].add(lane['from'])
        self.length = {lane['id']: self.dist(lane['from'], lane['to']) for lane in motor}

    def xz(self, ref):
        node = self.nodes[ref]
        return node['x'], node['z']

    def dist(self, a, b):
        (ax, az), (bx, bz) = self.xz(a), self.xz(b)
        return math.hypot(bx - ax, bz - az)

    def heading(self, lane):
        (ax, az), (bx, bz) = self.xz(lane['from']), self.xz(lane['to'])
        return math.atan2(bz - az, bx - ax)

    def at(self, lane, s, lateral=0.0):
        """Point `s` metres along `lane` from its start, shifted `lateral` metres to its right."""
        (ax, az), (bx, bz) = self.xz(lane['from']), self.xz(lane['to'])
        length = max(1e-6, math.hypot(bx - ax, bz - az))
        dx, dz = (bx - ax) / length, (bz - az) / length
        return ax + dx * s - dz * lateral, az + dz * s + dx * lateral


def expand_group(net, core):
    """Signal group nodes plus nodes on short paths between them (matches the sim's expansion)."""
    nodes = set(core)
    for start in core:
        stack = [(start, 0.0, (start,))]
        while stack:
            node, travelled, path = stack.pop()
            if len(path) > 4:
                continue
            for lane in net.out[node]:
                length = net.length[lane['id']]
                if travelled + length > GROUP_REACH:
                    continue
                if lane['to'] in core and lane['to'] != start:
                    nodes.update(path)
                elif lane['to'] not in path:
                    stack.append((lane['to'], travelled + length, path + (lane['to'],)))
    return nodes


def junction_sets(net, signals):
    """[(nodes, signal_group or None)] — signal groups first, then unsignalised clusters."""
    groups = defaultdict(set)
    for spec in signals:
        if spec['node'] in net.nodes:
            groups[spec['group']].add(spec['node'])
    taken = set()
    result = []
    for group in sorted(groups):
        nodes = expand_group(net, groups[group]) - taken
        taken |= nodes
        result.append((nodes, group))
    candidates = sorted(node for node, arms in net.arms.items() if len(arms) >= 3 and node not in taken)
    parent = {node: node for node in candidates}
    def root(node):
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node
    for node in candidates:
        for lane in net.out[node]:
            if lane['to'] in parent and net.length[lane['id']] < CLUSTER_LINK:
                a, b = root(node), root(lane['to'])
                if a != b:
                    parent[max(a, b)] = min(a, b)
    clusters = defaultdict(set)
    for node in candidates:
        clusters[root(node)].add(node)
    result.extend((clusters[key], None) for key in sorted(clusters))
    return result


def assign_lanes(count, moves):
    """Movement letters per lane, left to right (rules doc section 1: lane connectors)."""
    left = [m for m in 'LU' if m in moves]
    straight = ['S'] if 'S' in moves else []
    right = ['R'] if 'R' in moves else []
    if count == 1:
        return [sorted(moves, key='LUSR'.index)]
    lanes = [[] for _ in range(count)]
    if count == 2:
        lanes[0] = left + straight
        lanes[1] = straight + right
    else:
        lanes[0] = left or straight
        for index in range(1, count - 1):
            lanes[index] = list(straight)
        lanes[-1] = straight + right
    for index, lane in enumerate(lanes):
        if not lane:  # no straight exit: middle lanes take the nearer turn
            side = left if index < count / 2 else right
            lane.extend(side or left or right)
    covered = {m for lane in lanes for m in lane}
    for move in moves - covered:  # a movement nobody serves goes on the nearest edge lane
        lanes[0 if move in 'LU' else -1].append(move)
    return [sorted(set(lane), key='LUSR'.index) for lane in lanes]


def clearance(net, node, lanes):
    """Metres along `lanes` from `node` that clear every carriageway crossing them there (skew-aware)."""
    heading = net.heading(lanes[0])
    own = max(abs(lane['offset']) + lane['width'] / 2 for lane in lanes)
    clear = 2.5
    for other in list(net.into[node]) + list(net.out[node]):
        sine = abs(math.sin(net.heading(other) - heading))
        if sine > .45:
            clear = max(clear, (abs(other['offset']) + other['width'] / 2) / sine + own * math.sqrt(1 - sine * sine) / sine)
    return min(14.0, clear)


def connect(net, nodes, approach_lanes, approach_from, entry):
    """Exits reachable from `entry` through the junction: [(exit lanes left->right, move, via length)]."""
    best = {entry: 0.0}
    frontier = [entry]
    while frontier:
        node = frontier.pop()
        for lane in net.out[node]:
            if lane['to'] in nodes:
                length = best[node] + net.length[lane['id']]
                if length < best.get(lane['to'], math.inf) and length <= 2 * GROUP_REACH:
                    best[lane['to']] = length
                    frontier.append(lane['to'])
    enter = net.heading(approach_lanes[0])
    exits = defaultdict(list)
    for node in best:
        for lane in net.out[node]:
            if lane['to'] not in nodes:
                exits[node, lane['to']].append(lane)
    result = []
    for (node, to), lanes in sorted(exits.items()):
        lanes.sort(key=lambda lane: lane['offset'])
        move = turn_of(enter, net.heading(lanes[0]), to == approach_from)
        result.append((lanes, move))
    return result


def connectors_for(approach_lanes, exits):
    moves = {move for _, move in exits}
    per_lane = assign_lanes(len(approach_lanes), moves)
    connectors = []
    for move in 'LUSR':
        users = [index for index, lane_moves in enumerate(per_lane) if move in lane_moves]
        for out_lanes, exit_move in exits:
            if exit_move != move or not users:
                continue
            for rank, index in enumerate(users):
                if move in 'LU':
                    target = out_lanes[min(rank, len(out_lanes) - 1)]
                elif move == 'R':
                    target = out_lanes[max(0, len(out_lanes) - len(users) + rank)]
                else:
                    target = out_lanes[min(len(out_lanes) - 1, max(0, len(out_lanes) - len(users) + rank))]
                connectors.append([approach_lanes[index]['id'], target['id'], move])
    return per_lane, connectors


def speed_limit(lane, per_direction, osm_speed):
    """km/h, rules doc section 1."""
    if osm_speed is not None:
        return osm_speed
    if lane['cls'] in NO_CENTRE_LINE or (not lane['oneway'] and per_direction == 1 and lane['cls'] not in ARTERIAL):
        return 30
    if lane['oneway'] and per_direction == 1:
        return 50
    return 60


def build(graph, painted=(), osm=None):
    """Returns (junctions, signals, limits, version)."""
    osm = osm or {}
    net = Network(graph)
    maxspeed = {tuple(map(int, key.split('-'))): value for key, value in osm.get('maxspeed', {}).items()}
    pairs = defaultdict(list)
    for lane in net.motor:
        pairs[lane['from'], lane['to']].append(lane)
    limits = {}
    for (a, b), lanes in pairs.items():
        osm_speed = maxspeed.get((a, b), maxspeed.get((b, a)))
        for lane in lanes:
            limits[lane['id']] = speed_limit(lane, len(lanes), osm_speed)

    junctions, signals = [], []
    sets = junction_sets(net, graph.get('signals', []))
    signal_nodes = defaultdict(list)
    for spec in graph.get('signals', []):
        signal_nodes[spec['group']].append(spec['node'])
    for nodes, group in sets:
        record = junction_record(net, nodes, group, painted)
        if record:
            junctions.append(record)
    by_group = {record['signal']: record for record in junctions if record.get('signal') is not None}
    plans = {group: signal_plan(record) for group, record in by_group.items()}
    coordinate(plans, by_group, net)
    for group in sorted(plans):
        plan = plans[group]
        for node in sorted(signal_nodes[group]):
            signals.append(dict(node=node, group=group, **plan))
    version = hashlib.sha1(json.dumps(signals, sort_keys=True, separators=(',', ':')).encode()).hexdigest()[:10]
    for spec in signals:
        spec['v'] = version
    return junctions, signals, limits, version


def junction_record(net, nodes, group, painted):
    approaches, arms = [], {}
    internal = sorted(lane['id'] for node in nodes for lane in net.out[node] if lane['to'] in nodes)
    entries = defaultdict(list)
    for node in nodes:
        for lane in net.into[node]:
            if lane['from'] not in nodes:
                entries[lane['from'], node].append(lane)
    exits = defaultdict(list)
    for node in nodes:
        for lane in net.out[node]:
            if lane['to'] not in nodes:
                exits[node, lane['to']].append(lane)
    if group is None and len(entries) + len(exits) < 3:
        return None
    points = [net.xz(node) for node in nodes]
    cx = sum(p[0] for p in points) / len(points)
    cz = sum(p[1] for p in points) / len(points)
    hull = []
    rank = 0
    for (src, node), lanes in sorted(entries.items()):
        lanes.sort(key=lambda lane: lane['offset'])
        rank = max(rank, RANK.get(lanes[0]['cls'], 0))
        length = net.length[lanes[0]['id']]
        exits_here = connect(net, nodes, lanes, src, node)
        if not exits_here:
            continue
        per_lane, connectors = connectors_for(lanes, exits_here)
        # Stop line: clear every crossing carriageway at the entry node (skew-aware), then a crosswalk
        # on signalised approaches, then 0.5 m. Unsignalised: the sim's old runtime setback.
        heading = net.heading(lanes[0])
        clear = clearance(net, node, lanes)
        if group is not None:
            # Negative stopS = the stop line lies that far up the feeding lane (short approach lanes).
            setback = clear + 1.0 + CROSSWALK_WIDTH
            stop = max(-30.0, length - setback)
        else:
            setback = min(4.8, max(1.5, length - 3.2))
            stop = max(0.0, length - setback)
        left_edge = lanes[0]['offset'] - lanes[0]['width'] / 2
        right_edge = lanes[-1]['offset'] + lanes[-1]['width'] / 2
        hull.extend((net.at(lanes[0], length - setback + .5, left_edge), net.at(lanes[0], length - setback + .5, right_edge)))
        approaches.append(dict(
            node=node, src=src, lanes=[lane['id'] for lane in lanes], cls=lanes[0]['cls'],
            rank=RANK.get(lanes[0]['cls'], 0), heading=r2(heading), stopS=r1(stop),
            moves=[''.join(m) for m in per_lane], connectors=connectors, street=lanes[0].get('street', ''),
            dedicatedLeft=[lane['id'] for lane, moves in zip(lanes, per_lane) if 'L' in moves and 'S' not in moves and len(lanes) >= 3]))
        arms.setdefault(src, dict(node=node, approach=len(approaches) - 1, exit=None))
        arms[src]['approach'] = len(approaches) - 1
    for (node, dst), lanes in sorted(exits.items()):
        rank = max(rank, RANK.get(lanes[0]['cls'], 0))
        arm = arms.setdefault(dst, dict(node=node, approach=None, exit=None))
        arm['exit'] = sorted(lanes, key=lambda lane: lane['offset'])
        length = net.length[lanes[0]['id']]
        edge = max(abs(lane['offset']) + lane['width'] / 2 for lane in lanes)
        s = min(length, 4.0)
        hull.extend((net.at(lanes[0], s, -edge), net.at(lanes[0], s, edge)))
    if not approaches:
        return None
    hull.extend(points)
    polygon = simplify_ring(convex_hull([(r1(x), r1(z)) for x, z in hull]), 8)
    record = dict(id=min(nodes), nodes=sorted(nodes), x=r1(cx), z=r1(cz), rank=rank, poly=polygon,
                  approaches=approaches, internal=internal)
    if group is not None:
        record['signal'] = group
        record['crosswalks'] = crosswalks(net, record, arms, painted)
    return record


def simplify_ring(ring, keep):
    """Drop the vertices that cut the least area until `keep` remain (convex ring stays convex)."""
    ring = list(ring)
    def area(i):
        (ax, az), (bx, bz), (cx, cz) = ring[i - 1], ring[i], ring[(i + 1) % len(ring)]
        return abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az))
    while len(ring) > keep:
        ring.pop(min(range(len(ring)), key=area))
    return ring


MOVE_CODE = {'L': 0, 'U': 1, 'S': 2, 'R': 3}


def compact(record):
    """World-pack form of a junction record (format in docs/chunk-format.md, roads `junctions`)."""
    out = dict(id=record['id'])
    if record['nodes'] != [record['id']]:
        out['n'] = record['nodes']
    out['r'] = record['rank']
    out['p'] = [v for point in record['poly'] for v in point]
    approaches = []
    for approach in record['approaches']:
        index = {ref: i for i, ref in enumerate(approach['lanes'])}
        conn = []
        for src, dst, move in approach['connectors']:
            conn.extend((dst, MOVE_CODE[move] + 4 * index[src]))
        approaches.append([approach['lanes'], approach['stopS'], conn])
    out['a'] = approaches
    if record['internal']:
        out['i'] = record['internal']
    if record.get('signal') is not None:
        out['signal'] = record['signal']
        out['crosswalks'] = [dict(a=w['a'], b=w['b'], **({'approach': w['approach']} if 'approach' in w else {}),
                                  **({'inferred': True} if w.get('inferred') else {})) for w in record['crosswalks']]
    return out


def crosswalks(net, record, arms, painted):
    """One crosswalk across every arm of a signalised junction, painted where OSM has one."""
    result = []
    for src, arm in sorted(arms.items()):
        approach = record['approaches'][arm['approach']] if arm['approach'] is not None else None
        if approach is not None:
            lane = net.lanes[approach['lanes'][0]]
            length = net.length[lane['id']]
            # Between the stop line and the junction box: [stop + 0.5, stop + 0.5 + width].
            s = approach['stopS'] + .5 + CROSSWALK_WIDTH / 2
            lanes = [net.lanes[ref] for ref in approach['lanes']]
            right = max(l['offset'] + l['width'] / 2 for l in lanes)
            left = min(l['offset'] - l['width'] / 2 for l in lanes)
            if arm['exit']:
                left = min(left, -max(abs(l['offset']) + l['width'] / 2 for l in arm['exit']))
            a, b = net.at(lane, s, left - 1), net.at(lane, s, right + 1)
            heading = approach['heading']
        else:
            lanes = arm['exit']
            lane = lanes[0]
            length = net.length[lane['id']]
            s = min(length, clearance(net, arm['node'], lanes) + .5 + CROSSWALK_WIDTH / 2)
            edge = max(abs(l['offset']) + l['width'] / 2 for l in lanes)
            a, b = net.at(lane, s, -edge - 1), net.at(lane, s, edge + 1)
            heading = wrap(net.heading(lane) + math.pi)
        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        inferred = True
        across = (b[0] - a[0], b[1] - a[1])
        span = math.hypot(*across) or 1
        for ends in painted:
            (px, pz), (qx, qz) = ends
            pm = ((px + qx) / 2, (pz + qz) / 2)
            dot = abs((qx - px) * across[0] + (qz - pz) * across[1]) / ((math.hypot(qx - px, qz - pz) or 1) * span)
            if math.dist(pm, mid) <= 15 and dot > .8:
                a, b, inferred = (px, pz), (qx, qz), False
                break
        entry = dict(arm=src, heading=r2(heading), a=[r2(a[0]), r2(a[1])], b=[r2(b[0]), r2(b[1])],
                     length=r1(math.dist(a, b)))
        if approach is not None:
            entry['approach'] = arm['approach']
        if inferred:
            entry['inferred'] = True
        result.append(entry)
    return result


def families(record):
    """Approach indexes grouped into axes that may run together: within 45 degrees of the axis (either
    direction), and pairwise opposing (>= 135 degrees apart) or parallel streams (<= 30 degrees, e.g. a
    frontage road beside the main road). Two arms meeting at a Y never share an axis: they would merge."""
    approaches = record['approaches']
    order = sorted(range(len(approaches)), key=lambda i: (-approaches[i]['rank'], approaches[i]['heading'] % math.pi, i))
    axes = []
    for index in order:
        heading = approaches[index]['heading']
        for axis in axes:
            base = approaches[axis[0]]['heading']
            if abs(math.sin(heading - base)) > math.sin(math.pi / 4):
                continue
            if all(abs(wrap(heading - approaches[other]['heading'])) >= math.radians(135)
                   or abs(wrap(heading - approaches[other]['heading'])) <= math.radians(30) for other in axis):
                axis.append(index)
                break
        else:
            axes.append([index])
    return [sorted(axis) for axis in axes]


def signal_plan(record):
    """Fixed-time programme for one signalised junction (rules doc section 2)."""
    approaches = record['approaches']
    axes = families(record)
    axis_angle = [approaches[part[0]]['heading'] % math.pi for part in axes]
    phases = []
    for axis, part in enumerate(axes):
        left = sorted(ref for index in part for ref in approaches[index]['dedicatedLeft'])
        main = sorted(ref for index in part for ref in approaches[index]['lanes'] if ref not in left)
        phases.append(dict(kind='main', axis=axis, lanes=main))
        if left:
            phases.append(dict(kind='left', axis=axis, lanes=left))
    # Pedestrians cross an arm while the axis most perpendicular to it runs its through phase.
    ped_phase = defaultdict(list)
    walks = record['crosswalks']
    for index, walk in enumerate(walks):
        angle = walk['heading'] % math.pi
        if len(axes) == 1:
            ped_phase[None].append(index)
            continue
        best = max(range(len(axes)), key=lambda axis: (abs(math.sin(axis_angle[axis] - angle)), -axis))
        if abs(math.sin(axis_angle[best] - angle)) < .5:
            ped_phase[None].append(index)  # nothing runs across it: exclusive pedestrian phase
        else:
            ped_phase[best].append(index)
    if ped_phase[None]:
        phases.append(dict(kind='ped', axis=None, lanes=[]))
    for phase in phases:
        if phase['kind'] in ('main', 'ped'):
            phase['ped'] = sorted(ped_phase[phase['axis']]) if phase['kind'] == 'main' else sorted(ped_phase[None])
    # Timing: cycle 60-120 s by approach count, intergreen yellow + all red, through phases weigh 2, left 1.
    target = min(CYCLE_MAX, max(CYCLE_MIN, 50 + 10 * len(approaches) + 10 * sum(p['kind'] == 'left' for p in phases)))
    budget = target - len(phases) * (YELLOW + ALL_RED)
    weights = [2 if p['kind'] == 'main' else 1 for p in phases]
    for phase, weight in zip(phases, weights):
        clear = max([math.ceil(walks[i]['length'] / PED_SPEED) for i in phase.get('ped', [])] or [0])
        clear = min(20, max(5, clear)) if phase.get('ped') else 0
        floor = max(MIN_GREEN, PED_MIN_GREEN + clear) if phase['kind'] != 'ped' else PED_MIN_GREEN + clear
        phase['green'] = max(floor, round(budget * weight / sum(weights)))
        if clear:
            phase['pedClear'] = clear
        phase['yellow'] = YELLOW if phase['kind'] != 'ped' else 0
        phase['allRed'] = ALL_RED
        phase['flash'] = GREEN_FLASH if phase['kind'] != 'ped' else 0
    cycle = sum(p['green'] + p['yellow'] + p['allRed'] for p in phases)
    if cycle > CYCLE_MAX:  # shave the longest phases back toward their floors
        excess = cycle - CYCLE_MAX
        for phase in sorted(phases, key=lambda p: -p['green']):
            floor = max(MIN_GREEN if phase['kind'] != 'ped' else 0, PED_MIN_GREEN + phase.get('pedClear', 0))
            cut = min(excess, phase['green'] - floor)
            phase['green'] -= cut
            excess -= cut
        cycle = sum(p['green'] + p['yellow'] + p['allRed'] for p in phases)
    heads = []
    for index, approach in enumerate(approaches):
        main = [ref for ref in approach['lanes'] if ref not in approach['dedicatedLeft']]
        if main:
            heads.append(dict(type='round', approach=index, lanes=main))
        if approach['dedicatedLeft']:
            heads.append(dict(type='left', approach=index, lanes=list(approach['dedicatedLeft'])))
    for index in range(len(walks)):
        heads.append(dict(type='ped', crosswalk=index))
    minor = record['rank'] < RANK['secondary']
    out_phases = []
    for phase in phases:
        entry = dict(kind=phase['kind'], lanes=phase['lanes'], green=phase['green'], yellow=phase['yellow'],
                     allRed=phase['allRed'], flash=phase['flash'])
        if phase.get('ped'):
            entry['ped'] = phase['ped']
            entry['pedClear'] = phase['pedClear']
        out_phases.append(entry)
    walks_out = [dict(a=w['a'], b=w['b'], **({'inferred': True} if w.get('inferred') else {})) for w in walks]
    free = record['internal']
    plan = dict(offset=0, cycle=cycle, phases=out_phases, heads=heads, crosswalks=walks_out, free=free,
                x=record['x'], z=record['z'])
    if minor:
        plan['nightFlash'] = True
    streets = sorted({a['street'] for a in approaches if a['street'] and not a['street'].startswith('@')})
    if streets:
        plan['streets'] = streets
    plan['_axes'] = axes
    return plan


def coordinate(plans, records, net):
    """Arterial green wave at 40 km/h for junctions 300-800 m apart on one street; hashed offsets elsewhere."""
    edges = defaultdict(list)
    arterial = {}
    for group, record in records.items():
        for index, approach in enumerate(record['approaches']):
            if approach['cls'] in ARTERIAL and approach['street'] and not approach['street'].startswith('@'):
                arterial.setdefault((group, approach['street']), index)
    by_street = defaultdict(list)
    for (group, street), index in arterial.items():
        by_street[street].append(group)
    for street, groups in sorted(by_street.items()):
        groups.sort()
        for i, a in enumerate(groups):
            for b in groups[i + 1:]:
                d = math.hypot(records[a]['x'] - records[b]['x'], records[a]['z'] - records[b]['z'])
                if WAVE_MIN <= d <= WAVE_MAX:
                    edges[a].append((d, b, street))
                    edges[b].append((d, a, street))
    done = set()
    for root in sorted(plans):
        if root in done or root not in edges:
            continue
        component, stack = [], [root]
        seen = {root}
        while stack:
            node = stack.pop()
            component.append(node)
            for _, other, _ in edges[node]:
                if other not in seen:
                    seen.add(other)
                    stack.append(other)
        cycle = max(plans[g]['cycle'] for g in component)
        for g in component:  # common cycle: the coordinated axis takes the extra green
            extra = cycle - plans[g]['cycle']
            if extra:
                main = next(p for p in plans[g]['phases'] if p['kind'] == 'main')
                main['green'] += extra
                plans[g]['cycle'] = cycle
        plans[root]['offset'] = 0
        done.add(root)
        queue = [root]
        while queue:
            node = queue.pop(0)
            for d, other, street in sorted(edges[node]):
                if other in done:
                    continue
                start_a = main_start(plans[node], records[node], street)
                start_b = main_start(plans[other], records[other], street)
                arrive = start_a - plans[node]['offset'] + d / WAVE_SPEED  # when the platoon reaches `other`
                plans[other]['offset'] = r1((start_b - arrive) % cycle)
                plans[other]['wave'] = dict(street=street, after=node, metres=round(d))
                done.add(other)
                queue.append(other)
    for group, plan in plans.items():
        if group not in done:
            plan['offset'] = r1(hash32(f'signal:{group}') % (plan['cycle'] * 10) / 10)
        plan.pop('_axes')


def main_start(plan, record, street):
    """Seconds into the cycle at which the main phase serving `street` turns green."""
    lanes = {ref for a in record['approaches'] if a['street'] == street for ref in a['lanes']}
    t = 0
    for phase in plan['phases']:
        if phase['kind'] == 'main' and lanes & set(phase['lanes']):
            return t
        t += phase['green'] + phase['yellow'] + phase['allRed']
    return 0


def read(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def write(path, data):
    path.write_bytes(gzip.compress(json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode(), mtime=0))


def apply(world):
    roads = Path(world) / 'roads'
    graph = read(roads / 'graph.json.gz')
    cells = json.loads((roads / 'cells.json').read_text(encoding='utf-8'))
    cell_data = {cell: read(roads / f'{cell}.json.gz') for cell in cells}
    painted = {}
    for data in [graph, *cell_data.values()]:
        for lane in data['lanes']:
            for crossing in lane.get('pedCrossings', []):
                painted[tuple(crossing['osm'])] = crossing['ends']
    osm = json.loads(OSM_EXTRACT.read_text(encoding='utf-8')) if OSM_EXTRACT.exists() else {}
    junctions, signals, limits, version = build(graph, [painted[key] for key in sorted(painted)], osm)
    before = (roads / 'graph.json.gz').stat().st_size + sum((roads / f'{cell}.json.gz').stat().st_size for cell in cells)
    for lane in graph['lanes']:
        if lane['id'] in limits:
            lane['limit'] = limits[lane['id']]
    graph['signals'] = signals
    packed = [compact(record) for record in junctions]
    graph['junctions'] = packed
    graph['signalVersion'] = version
    write(roads / 'graph.json.gz', graph)
    by_node = defaultdict(list)
    for spec in signals:
        by_node[spec['node']].append(spec)
    for cell, data in cell_data.items():
        refs = {node['id'] for node in data['nodes']}
        for lane in data['lanes']:
            if lane['id'] in limits:
                lane['limit'] = limits[lane['id']]
        data['signals'] = [spec for node in sorted(refs) for spec in by_node.get(node, [])]
        col, row = map(int, cell.split('_'))
        data['junctions'] = [packed[i] for i, record in enumerate(junctions)
                             if col * 512 - 260 <= record['x'] < col * 512 + 772 and row * 512 - 260 <= record['z'] < row * 512 + 772]
        data['signalVersion'] = version
        write(roads / f'{cell}.json.gz', data)
    after = (roads / 'graph.json.gz').stat().st_size + sum((roads / f'{cell}.json.gz').stat().st_size for cell in cells)
    left = sum(any(p['kind'] == 'left' for p in spec['phases']) for spec in signals)
    print(f'Traffic rules: {len(junctions)} junctions, {len({s["group"] for s in signals})} signal groups '
          f'({left} nodes with left arrows), version {version}, roads {before:,} -> {after:,} bytes')
    return dict(junctions=len(junctions), signals=len(signals), version=version, bytes=after - before)


def extract_osm(osm_path, out=OSM_EXTRACT):
    """Writes the OSM tags this step needs (raw OSM is not available to world steps)."""
    elements = json.loads(Path(osm_path).read_text(encoding='utf-8'))['elements']
    maxspeed = {}
    for way in elements:
        tags = way.get('tags', {})
        if way['type'] != 'way' or 'highway' not in tags or 'maxspeed' not in tags:
            continue
        try:
            speed = float(str(tags['maxspeed']).split()[0])
        except ValueError:
            continue
        if 'mph' in str(tags['maxspeed']):
            speed *= 1.609344
        for a, b in zip(way['nodes'], way['nodes'][1:]):
            maxspeed[f'{a}-{b}'] = round(speed)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({'source': 'OSM maxspeed by node pair (pipeline/traffic_rules.py extract-osm)',
                               'maxspeed': dict(sorted(maxspeed.items()))}, separators=(',', ':')) + '\n', encoding='utf-8', newline='')
    print(f'{len(maxspeed)} maxspeed segments -> {out}')


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == 'extract-osm':
        extract_osm(sys.argv[2])
    elif len(sys.argv) == 2:
        apply(sys.argv[1])
    else:
        sys.exit('usage: traffic_rules.py WORLD_DIR | traffic_rules.py extract-osm RAW_OSM_JSON')
