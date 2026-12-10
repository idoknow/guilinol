"""Road tunnels through the frozen downtown peaks (IDOK-1079/1143).

Fix step for pipeline/fixes/peak-tunnels.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only peak-tunnels

The inner-city peaks (蜈蚣山, 犁头山, and DEM peaks such as auto-026 around
them) are frozen meshes in peaks.bin. OSM tunnel roads under them already
have street surfaces and traffic lanes, but the peak mesh is solid over the
road, so players hit a wall at the mouth. The peak data cannot be cut here:
every procedural peak shares one index template (PK02). Instead this step
appends `peakBore` sections to manifest `tunnels`, and the client carves the
peak meshes and colliders with those sections and builds the bore shell
(web/src/peak-bores.ts, web/src/tunnels.ts).

Each place is one OSM tunnel way (`geometry` LineString in lon/lat, node ids
in `params.nodes` so the floor follows the traffic graph heights). The step:

1. Samples the lod0 peak surface over the way every metre, across the bore
   width plus one metre each side, and keeps the stretches the peaks cover
   (gaps shorter than `mergeGap` are bridged, ends padded by `pad`).
2. Each stretch is one roofed bore: the floor runs straight between the
   walking terrain (GL04 section 1) at its two mouths, the roof at floor +
   `clearance`. (The graph's end nodes can stand 0.5 m above that ground.) The client cuts the
   peaks only below the roof, so where the slope is lower than the roof the
   bore stands out of the hill as a cut-and-cover portal box.
3. Splits the stretch at the way's bends into straight sections (the client
   tunnel frame is a straight line); sections overlap by `jointOverlap` at a
   bend so the walls close. `mouths` marks which section ends are portals.
4. The way's inner graph nodes were draped over the peak (traffic drove over
   蜈蚣山 at 220 m); they are moved onto the floor profile in roads/graph.json.gz
   and every roads/<tile>.json.gz that lists them.

Sections for a way the manifest already lists as a peak bore are not added
again.
"""
import gzip
import json
import math
from pathlib import Path

import numpy as np

from common import ll2xz
from landmark_additions import append_to_list

DEFAULTS = dict(halfWidth=5.5, clearance=5.4, mergeGap=40., pad=3., jointOverlap=.6, step=4.)


def peak_meshes(world, manifest, bounds):
    """lod0 triangles [(name, a, b, c)] of procedural peaks whose box reaches `bounds` (x0, z0, x1, z1)."""
    peaks = manifest['peaks']
    data = gzip.decompress((world/peaks['file']).read_bytes())
    x0, z0, x1, z1 = bounds
    out = []
    for entry in peaks['entries']:
        if entry.get('model'):
            continue
        lod = entry['lods'][0]
        points = np.frombuffer(data, '<i2', lod['vertices']*3, lod['offset']).reshape(-1, 3)/100 + np.array(entry['center'])
        if points[:, 0].max() < x0 or points[:, 0].min() > x1 or points[:, 2].max() < z0 or points[:, 2].min() > z1:
            continue
        index = np.frombuffer(data, '<u2', lod['indices'], lod['indexOffset']).reshape(-1, 3)
        out.append((entry['name'], points[index[:, 0]], points[index[:, 1]], points[index[:, 2]]))
    return out


class Surface:
    """Highest peak surface over a point (or -inf where no peak covers it)."""

    def __init__(self, meshes):
        self.raw = meshes  # every triangle, vertical ones included, for crossing()
        self.meshes = []
        for name, a, b, c in meshes:
            e0, e1 = b[:, [0, 2]] - a[:, [0, 2]], c[:, [0, 2]] - a[:, [0, 2]]
            det = e0[:, 0]*e1[:, 1] - e0[:, 1]*e1[:, 0]
            keep = np.abs(det) > 1e-6
            lo = np.minimum(np.minimum(a, b), c)[keep]
            hi = np.maximum(np.maximum(a, b), c)[keep]
            self.meshes.append((name, a[keep], b[keep], c[keep], det[keep], lo, hi))

    def crossing(self, start, direction, length, half_width, low, high):
        """Names of the peaks with a triangle whose bounds reach the bore box (every peak the client must cut)."""
        normal = np.array([-direction[1], direction[0]])
        names = []
        for name, a, b, c in self.raw:
            corners = np.stack([a, b, c], 1)
            flat = corners[:, :, [0, 2]] - start
            s, d, y = flat @ direction, flat @ normal, corners[:, :, 1]
            hit = ((s.max(1) >= 0) & (s.min(1) <= length) & (d.max(1) >= -half_width) & (d.min(1) <= half_width)
                   & (y.max(1) >= low) & (y.min(1) <= high))
            if hit.any():
                names.append(name)
        return sorted(names)

    def at(self, x, z):
        best, owner = -math.inf, None
        for name, a, b, c, det, lo, hi in self.meshes:
            near = (lo[:, 0] <= x) & (hi[:, 0] >= x) & (lo[:, 2] <= z) & (hi[:, 2] >= z)
            if not near.any():
                continue
            pa, pb, pc, d = a[near], b[near], c[near], det[near]
            px, pz = x - pa[:, 0], z - pa[:, 2]
            u = (px*(pc[:, 2] - pa[:, 2]) - pz*(pc[:, 0] - pa[:, 0]))/d
            v = (pz*(pb[:, 0] - pa[:, 0]) - px*(pb[:, 2] - pa[:, 2]))/d
            inside = (u >= -1e-9) & (v >= -1e-9) & (u + v <= 1 + 1e-9)
            if inside.any():
                y = (pa[:, 1] + u*(pb[:, 1] - pa[:, 1]) + v*(pc[:, 1] - pa[:, 1]))[inside]
                if y.max() > best:
                    best, owner = float(y.max()), name
        return best, owner


# Must match web/src/peak-bores.ts: the client cuts each listed peak from CUT_BELOW under the floor to ROOF above the clearance.
CUT_BELOW, ROOF = 2.5, .45


class Way:
    """OSM tunnel polyline with its floor profile (end nodes' graph line, then `meet_ground`)."""

    def __init__(self, points, heights):
        self.points = np.asarray(points, float)
        lengths = np.linalg.norm(np.diff(self.points, axis=0), axis=1)
        self.knots = np.concatenate([[0.], np.cumsum(lengths)])
        self.length = float(self.knots[-1])
        self.heights = np.array([heights[0] + (heights[-1] - heights[0])*k/self.length for k in self.knots])

    def frame(self, s):
        """(point, unit direction) at station `s` along the polyline."""
        i = min(max(int(np.searchsorted(self.knots, s, 'right')) - 1, 0), len(self.points) - 2)
        d = self.points[i + 1] - self.points[i]
        d = d/np.linalg.norm(d)
        return self.points[i] + d*(s - self.knots[i]), d

    def floor(self, s):
        return float(np.interp(s, self.profile[0], self.profile[1]))

    @property
    def profile(self):
        return getattr(self, '_profile', (self.knots, self.heights))

    def meet_ground(self, stretches, ground):
        """Run the floor straight between the ground heights at each stretch's mouths.

        Outside the stretches it keeps the end nodes' line. The graph heights at the mouths can stand
        0.5 m above the ground the player walks on, which left a step at the portal."""
        at, ys = [0.], [self.floor(0.)]
        for a, b in stretches:
            for s in (a, b):
                at.append(s)
                ys.append(ground(*self.frame(s)[0]))
        at.append(self.length)
        ys.append(self.floor(self.length))
        order = np.argsort(at, kind='stable')
        self._profile = (np.asarray(at)[order], np.asarray(ys)[order])
        self.heights = np.array([self.floor(k) for k in self.knots])


class Ground:
    """Walking terrain of the world pack: GL04 section 1, 65 x 65 int16 decimetres at 4 m per tile."""

    def __init__(self, world, manifest):
        self.world = Path(world)
        self.files = {(c['x'], c['z']): c['file'] for c in manifest['chunks']}
        self.grids = {}

    def __call__(self, x, z):
        tx, tz = math.floor(x/256)*256, math.floor(z/256)*256
        if (tx, tz) not in self.grids:
            raw = gzip.decompress((self.world/self.files[tx, tz]).read_bytes())
            self.grids[tx, tz] = np.frombuffer(raw, '<i2', 65*65, 24).reshape(65, 65)/10
        grid = self.grids[tx, tz]
        cx, cz = (x - tx)/4, (z - tz)/4
        col, row = min(63, int(cx)), min(63, int(cz))
        u, v = cx - col, cz - row
        a, b, c, d = grid[row, col], grid[row, col + 1], grid[row + 1, col], grid[row + 1, col + 1]
        return float(a + (b - a)*u + (c - a)*v if u + v <= 1 else d + (c - d)*(1 - u) + (b - d)*(1 - v))


def covered(way, surface, p):
    """Station intervals where any peak rises over the road across the bore width (+1 m)."""
    hw = p['halfWidth'] + 1.
    stations = np.arange(0., way.length + 1e-6, 1.)
    hit = []
    for s in stations:
        point, d = way.frame(s)
        n = np.array([-d[1], d[0]])
        floor = way.floor(s)
        hit.append(any(surface.at(*(point + n*o))[0] > floor + .2 for o in np.linspace(-hw, hw, 9)))
    runs, start = [], None
    for s, on in zip(stations, hit):
        if on and start is None:
            start = s
        if not on and start is not None:
            runs.append([start, s - 1])
            start = None
    if start is not None:
        runs.append([start, stations[-1]])
    merged = []
    for run in runs:
        if merged and run[0] - merged[-1][1] < p['mergeGap']:
            merged[-1][1] = run[1]
        else:
            merged.append(run)
    return [[max(0., a - p['pad']), min(way.length, b + p['pad'])] for a, b in merged]


def sections(way_id, way, surface, p, ground):
    out = []
    stretches = covered(way, surface, p)
    way.meet_ground(stretches, ground)
    for a, b in stretches:
        bends = [k for k in way.knots[1:-1] if a < k < b]
        cuts = [a, *bends, b]
        for i in range(len(cuts) - 1):
            s0 = cuts[i] - (p['jointOverlap'] if i else 0.)
            s1 = cuts[i + 1] + (p['jointOverlap'] if i < len(cuts) - 2 else 0.)
            out.append(section(way_id, way, surface, p, s0, s1, [i == 0, i == len(cuts) - 2], i))
    return out


def section(way_id, way, surface, p, s0, s1, mouths, index):
    # Direction of the OSM segment the section belongs to; the joint overlap extends that line past the bend.
    length = s1 - s0
    middle, direction = way.frame((s0 + s1)/2)
    start = middle - direction*length/2
    end = start + direction*length
    normal = np.array([-direction[1], direction[0]])
    hw = p['halfWidth']
    knots = sorted({0., length, *np.arange(p['step'], length, p['step'])})
    y0, y1 = way.floor(s0), way.floor(s1)
    owners = surface.crossing(start, direction, length, hw, min(y0, y1) - CUT_BELOW, max(y0, y1) + p['clearance'] + ROOF)
    return dict(way=way_id, segment=index, peakBore=True, profile_source='ground', peaks=owners, mouths=mouths,
                portals=[[round(float(start[0]), 3), round(y0, 3), round(float(start[1]), 3)],
                         [round(float(end[0]), 3), round(y1, 3), round(float(end[1]), 3)]],
                length=round(float(length), 4), halfWidth=hw, clearance=p['clearance'], approach=0,
                stations=[[round(float(t), 3), round(way.floor(s0 + t), 3)] for t in knots])


def plan(world, fix):
    """Peak-bore tunnel sections for every place of the fix, in data-file order."""
    world = Path(world)
    manifest = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    graph = json.loads(gzip.decompress((world/'roads/graph.json.gz').read_bytes()))
    nodes = {node['id']: node for node in graph['nodes']}
    out, moves = [], {}
    ground = Ground(world, manifest)
    for place in fix['places']:
        p = {**DEFAULTS, **fix.get('params', {}), **place.get('params', {})}
        points = [ll2xz(lat, lon) for lon, lat in place['geometry']['coordinates']]
        heights = [nodes[node]['y'] for node in p['nodes']]
        for (x, z), node in zip(points, p['nodes']):
            if math.hypot(nodes[node]['x'] - x, nodes[node]['z'] - z) > 1.:
                raise ValueError(f"{place['id']}: node {node} is not at {x:.1f},{z:.1f}")
        xs, zs = [x for x, _ in points], [z for _, z in points]
        reach = p['halfWidth'] + 40
        surface = Surface(peak_meshes(world, manifest, (min(xs) - reach, min(zs) - reach, max(xs) + reach, max(zs) + reach)))
        way_id = int(place['osm'].split('/')[1])
        way = Way(points, heights)
        out.extend(sections(way_id, way, surface, p, ground))
        # Inner nodes were draped over the peak (蜈蚣山: 187.5 m and 220.3 m), so traffic climbed the hill.
        for node, y in zip(p['nodes'][1:-1], way.heights[1:-1]):
            if abs(nodes[node]['y'] - y) > .05:
                moves[node] = round(float(y), 2)
    return out, {nodes[node]['id']: (nodes[node], y) for node, y in moves.items()}



def lower_nodes(world, moves):
    """Set graph node heights in roads/graph.json.gz and every roads/<tile>.json.gz listing the node.

    `moves` maps node id -> (node object as written in the graph, new y). Only those node
    objects change; the rest of each file is kept byte for byte (before gzip). Returns the
    number of files rewritten."""
    changed = 0
    for path in sorted((Path(world)/'roads').glob('*.json.gz')):
        raw = gzip.decompress(path.read_bytes()).decode()
        text = raw
        for node, y in moves.values():
            old = json.dumps(node, separators=(',', ':'))
            if f'{{"id":{node["id"]},' not in text:
                continue
            if text.count(old) != 1:
                raise ValueError(f'{path.name}: node {node["id"]} is not written as {old}')
            text = text.replace(old, json.dumps({**node, 'y': y}, separators=(',', ':')))
        if text != raw:
            path.write_bytes(gzip.compress(text.encode(), compresslevel=9, mtime=0))
            changed += 1
    return changed


def apply(world, fix):
    """Fix step for fixes/peak-tunnels.json (see pipeline/fixes.py)."""
    path = Path(world)/'manifest.json'
    text = path.read_text(encoding='utf-8')
    listed = {t['way'] for t in json.loads(text).get('tunnels', []) if t.get('peakBore')}
    bores, moves = plan(world, fix)
    files = lower_nodes(world, moves)
    new = [t for t in bores if t['way'] not in listed]
    if new:
        path.write_text(append_to_list(text, 'tunnels', [json.dumps(t, ensure_ascii=False, separators=(',', ':')) for t in new]), encoding='utf-8', newline='')
    return (f'{len(new)} peak-bore sections added ({len({t["way"] for t in new})} ways), '
            f'{len(moves)} graph nodes lowered in {files} road files')
