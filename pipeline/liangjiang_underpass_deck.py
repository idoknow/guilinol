"""Restore the through-road deck over an underpass open approach (IDOK-1254).

`road_tunnels.clear_approach_paving` cuts GL04 street paving over the open ramps of a
corridor underpass so parallel streets do not float over the excavation. Where a
through-road crosses the bore on a grade separation but carries no bridge=yes tag, no
deck section is baked, so the cut leaves a hole the player falls through onto the bore
invert. This step unions the approach ramp buffer (clipped to the local carriageway
extent) back into the kind-0 asphalt paving of the affected tiles. Street height is
max(roadCtrl, ground) (web/src/street-worker.ts); the road control surface spans the gap
at the through-road grade, so the restored paving reads as a continuous deck bound to the
shared street material. Place params carry the bore portals (world x,z), halfWidth and
approach in metres.
"""
from pathlib import Path

import numpy as np
from shapely import LineString, Polygon, box, make_valid, union_all
from shapely.affinity import translate

import tile_json
from service_streets import rings


def _shape(item):
    kind, *loops = item
    return make_valid(Polygon(np.asarray(loops[0]) / 100,
                              [np.asarray(loop) / 100 for loop in loops[1:]]))


def apply(world, fix):
    world = Path(world)
    tiles = 0
    added = 0
    for place in fix.get('places', []):
        params = place['params']
        line = LineString(params['portals'])
        half = params['halfWidth']
        approach = params['approach']
        ramps = []
        for start, end in ((0, approach), (line.length - approach, line.length)):
            if end <= start:
                continue
            segment = LineString([line.interpolate(start), line.interpolate(end)])
            ramps.append(segment.buffer(half, cap_style='flat'))
        cut = union_all(ramps)
        names = set(place.get('tiles', []))
        for path in sorted(world.glob('*.glc')):
            if names and path.stem not in names:
                continue
            if not tile_json.in_pack(path):
                continue
            i, j = map(int, path.stem.split('_'))
            x, z = i * 256 - 26880, j * 256 - 9984
            if not cut.intersects(box(x, z, x + 256, z + 256)):
                continue
            local = translate(cut, -x, -z)
            data, start, size, collision = tile_json.read(path)
            streets = collision[1]
            lower = streets[11] if len(streets) > 11 else None
            paths = streets[0]
            asphalt = [_shape(item) for item in paths if item[0] == 0]
            hits = [k for k, item in enumerate(paths)
                    if item[0] == 0 and _shape(item).intersects(local)]
            if not hits:
                continue
            extent = union_all(asphalt).buffer(4.0)
            fill = local.intersection(extent)
            combined = union_all([_shape(paths[k]) for k in hits] + [fill])
            restored = list(rings(0, combined))
            rebuilt = []
            first_lower = None
            for k, item in enumerate(paths):
                if lower and k == lower[0]:
                    first_lower = len(rebuilt)
                if k == hits[0]:
                    rebuilt.extend(restored)
                elif k in hits:
                    continue
                else:
                    rebuilt.append(item)
            if lower and first_lower is not None:
                lower[0] = first_lower
            if rebuilt == paths:
                continue
            streets[0] = rebuilt
            tile_json.write(path, data, start, size, collision)
            tiles += 1
            added += len(restored)
    return f'{tiles} tiles restored, {added} asphalt rings over the underpass approach'