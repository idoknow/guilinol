"""Repair overlapping Cuizhu Road underpass trunk bores and overhead-girder ceiling clearance (IDOK-723).

Fix step for pipeline/fixes/cuizhu-underpass.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only cuizhu-underpass

Reads and updates only `manifest.json` (zero `.glc` tile edits, zero `raw/` dependency):
1. Caps `halfWidth` on the 4 overlapping `tunnel=yes` trunk bores (`min(halfWidth, cap)` — shared with
   `pipeline/station_roads.py`) and rebuilds portal `joints` ONLY at their 8 portal nodes, without
   shrinking `streets[15]` native road cuts or disturbing adjacent outer bores/west open-cut approaches.
2. Attaches `ceilingCap: [fromStation, toStation, capY]` on the 4 west covered bores beneath Guilin
   Station's y = 152.60 m railway bridge soffits (`IDOK-736`), keeping the interior tunnel ceiling cleanly
   at 152.52 m under the tracks (zero Z-fighting or girder protrusion) while portals retain full clearance.

Single-file manifest write makes the step atomic, retryable, and byte-identical on repeat runs.
"""
from collections import defaultdict
import copy
from pathlib import Path

from shapely import STRtree

import manifest_edit
import station_junctions
import station_roads


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def check(fix):
    """Validate cuizhu-underpass params beyond fixes.py's generic schema."""
    from fixes import FixError

    for place in fix.get('places', []):
        where = f'fixes/{fix["fix"]}.json {place["id"]}'
        params = place.get('params')
        if not isinstance(params, dict):
            raise FixError(f'{where}: params must be an object')
        chords = params.get('chords')
        if not isinstance(chords, list) or not chords:
            raise FixError(f'{where}: params.chords must be a non-empty list')
        seen = set()
        for i, item in enumerate(chords):
            at = f'{where} chords[{i}]'
            if not isinstance(item, dict):
                raise FixError(f'{at}: must be an object')
            way = item.get('way')
            nodes = item.get('nodes')
            hw = item.get('halfWidth')
            if not isinstance(way, int) or isinstance(way, bool) or way <= 0:
                raise FixError(f'{at}: "way" must be a positive int')
            if (not isinstance(nodes, list) or len(nodes) != 2
                    or not all(isinstance(n, int) and not isinstance(n, bool) for n in nodes)):
                raise FixError(f'{at}: "nodes" must be a 2-element list of ints')
            if not _is_number(hw) or not (0.5 <= float(hw) <= 12.0):
                raise FixError(f'{at}: "halfWidth" must be a number in [0.5, 12.0]')
            key = (way, tuple(nodes))
            if key in seen:
                raise FixError(f'{at}: duplicate chord {key}')
            seen.add(key)
        caps = params.get('ceilingCaps', ())
        if not isinstance(caps, (list, tuple)):
            raise FixError(f'{where}: params.ceilingCaps must be a list')
        for i, cap in enumerate(caps):
            at = f'{where} ceilingCaps[{i}]'
            if not isinstance(cap, dict):
                raise FixError(f'{at}: must be an object')
            ways = cap.get('ways')
            if (not isinstance(ways, list) or not ways
                    or not all(isinstance(w, int) and not isinstance(w, bool) and w > 0 for w in ways)):
                raise FixError(f'{at}: "ways" must be a non-empty list of positive ints')
            xr = cap.get('xRange')
            if not isinstance(xr, list) or len(xr) != 2 or not all(_is_number(v) for v in xr) or xr[0] >= xr[1]:
                raise FixError(f'{at}: "xRange" must be [x0, x1] with x0 < x1')
            cap_y = cap.get('capY')
            if not _is_number(cap_y) or not (100.0 <= float(cap_y) <= 300.0):
                raise FixError(f'{at}: "capY" must be a finite elevation in [100, 300]')


def load_rules(fix=None):
    """Return `(width_caps, ceiling_cap_by_way)` from cuizhu-underpass.json."""
    if fix is None:
        import fixes
        fix = fixes.load('cuizhu-underpass')
    width_caps = {}
    ceiling_by_way = {}
    for place in fix.get('places', []):
        params = place.get('params', {})
        for item in params.get('chords', ()):
            width_caps[item['way'], tuple(item['nodes'])] = float(item['halfWidth'])
        for cap in params.get('ceilingCaps', ()):
            spec = (float(cap['xRange'][0]), float(cap['xRange'][1]), float(cap['capY']))
            for way_id in cap['ways']:
                ceiling_by_way[way_id] = spec
    return width_caps, ceiling_by_way


def compute_ceiling_cap(portals, length, x0, x1, cap_y):
    """Project world x-interval `[x0, x1]` onto a bore's station axis `[0, length]`."""
    p0, p1 = portals
    dx = p1[0] - p0[0]
    if abs(dx) < 1e-6 or length <= 0:
        return None
    t0 = (x0 - p0[0]) / dx
    t1 = (x1 - p0[0]) / dx
    lo = max(0.0, min(t0, t1)) * length
    hi = min(1.0, max(t0, t1)) * length
    if hi - lo <= 1e-3:
        return None
    return [round(lo, 3), round(hi, 3), round(float(cap_y), 3)]


def _rebuild_joints_for_nodes(tunnels, touched_nodes):
    """Rebuild stitch + trim_joint_floors + station_junctions.build ONLY at touched_nodes."""
    incident_indices = [i for i, t in enumerate(tunnels)
                        if any(n in touched_nodes for n in t.get('nodes', ()))]
    if not incident_indices:
        return
    work = [copy.deepcopy(tunnels[i]) for i in incident_indices]
    ends = defaultdict(list)
    for t in work:
        for end, n in enumerate(t.get('nodes', ())):
            ends[n].append((t, end))
            if n in touched_nodes and t.get('joints'):
                t['joints'][end] = None
    station_roads.stitch(ends, touched_nodes)
    station_roads.trim_joint_floors(work)
    station_junctions.build(work, STRtree([]))
    for orig_idx, rebuilt in zip(incident_indices, work):
        orig = tunnels[orig_idx]
        if 'joints' not in rebuilt:
            continue
        orig_joints = orig.setdefault('joints', [None, None])
        for end, n in enumerate(orig.get('nodes', ())):
            if n in touched_nodes:
                orig_joints[end] = rebuilt['joints'][end]


def _same_cap(a, b):
    return (isinstance(a, list) and isinstance(b, list) and len(a) == 3 and len(b) == 3
            and all(abs(float(x) - float(y)) < 1e-6 for x, y in zip(a, b)))


def apply(world: Path, fix: dict) -> str:
    world = Path(world)
    manifest = manifest_edit.read(world)
    tunnels = manifest.get('tunnels', [])
    width_caps, ceiling_by_way = load_rules(fix)

    resized = []
    ceilings_set = 0
    for t in tunnels:
        key = (t.get('way'), tuple(t.get('nodes', ())))
        if key in width_caps and float(t['halfWidth']) > width_caps[key] + 1e-9:
            resized.append((t, width_caps[key]))
        if not t.get('openCut') and t.get('way') in ceiling_by_way:
            x0, x1, cap_y = ceiling_by_way[t['way']]
            cap = compute_ceiling_cap(t['portals'], float(t['length']), x0, x1, cap_y)
            if cap is not None and not _same_cap(t.get('ceilingCap'), cap):
                t['ceilingCap'] = cap
                ceilings_set += 1

    touched_nodes = set()
    if resized:
        touched_nodes = {n for t, _ in resized for n in t['nodes']}
        for t, cap in resized:
            t['halfWidth'] = cap
        _rebuild_joints_for_nodes(tunnels, touched_nodes)

    if not resized and not ceilings_set:
        return 'Cuizhu underpass already clean (or absent in this pack)'

    manifest_edit.write(world, manifest)
    return (f'capped {len(resized)} tunnel chords ({len(touched_nodes)} portal joints), '
            f'set ceilingCap on {ceilings_set} covered bores')
