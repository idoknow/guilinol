"""Raise a vehicular bridge deck onto the graded road it carries (IDOK-1307).

Fix step for pipeline/fixes/zzz-z-deck-road-grade.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only zzz-z-deck-road-grade

`road_grading.finalize_bridges` takes a deck's end heights from the terrain beside the
landing. Where a graded road crosses a local DEM dip, the control surface (`roadCtrl`)
is lifted above that dip while the deck ends stay down on the raw ground, so the
carriageway drops half a metre onto the deck and climbs back off it — a vertical step
at both bridge approaches that cars cannot drive over ("路面不平，车过不去").
`zz-deck-end-refit` / `zzz-settle-deck-ends` land ends on the nearest walkable height
sampled just beyond the deck, which here is the dip rather than the graded road, so
they leave the step in place.

Each place declares a Polygon (crs `lonlat` or `world`) over the deck. Every deck
vertex inside it — GL04 segment 10 plus the collision element 8 repair triangles —
that sits below the road control surface is raised to that surface plus the drawn
road lift, so the deck meets its approach roads flush. Vertices already at or above
the road (parapets, sidewalks, the high end of a cross-fall) are untouched; nothing is
ever lowered. The correction is a pure function of position and the tile's control
grid, so it is deterministic and strictly idempotent (a second pass finds every
vertex already at its target centimetre and writes nothing). Runs after the deck
refits and before building seat (`zzzz-*`).
"""
import gzip
import json
import struct
from pathlib import Path

import numpy as np
from shapely.geometry import Point, Polygon

from block_lifts import CHUNK, Tile, patch_bytes
from bridge_landings import deck_triangles
from road_grading import eval_bspline_grid

ROAD_LIFT = 0.035   # drawn carriageway top above the street level (bridge_landings.LIFT[0])
REPAIR = 8          # collision element holding [added deck triangles (cm), thin]


def _ring(ring, crs):
    if crs == 'world':
        return [(float(p[0]), float(p[1])) for p in ring]
    from common import ll2xz
    return [ll2xz(float(p[1]), float(p[0])) for p in ring]


def place_polygon(geometry, crs):
    kind, coords = geometry['type'], geometry['coordinates']
    if kind == 'Polygon':
        rings = [_ring(r, crs) for r in coords]
        shape = Polygon(rings[0], rings[1:])
    elif kind == 'MultiPolygon':
        parts = []
        for poly in coords:
            rings = [_ring(r, crs) for r in poly]
            parts.append(Polygon(rings[0], rings[1:]))
        from shapely.geometry import MultiPolygon
        shape = MultiPolygon(parts)
    else:
        raise ValueError(f'Unsupported geometry type: {kind}')
    return shape if shape.is_valid else shape.buffer(0)


def _raise(world, manifest, place, crs):
    region = place_polygon(place['geometry'], crs)
    minx, minz, maxx, maxz = region.bounds
    moved = 0
    before_y = []
    after_y = []
    for chunk in manifest['chunks']:
        x0, z0 = chunk['x'], chunk['z']
        if not (x0 <= maxx and x0 + CHUNK >= minx and z0 <= maxz and z0 + CHUNK >= minz):
            continue
        tile = Tile(world, chunk)
        if tile.ctrl is None:
            continue
        at, tri = deck_triangles(tile)
        flat = tri.reshape(-1, 3)
        inside = np.array([region.contains(Point(x, z)) or region.distance(Point(x, z)) <= 0.5
                           for x, _, z in flat])
        if not inside.any():
            continue
        idx = np.nonzero(inside)[0]
        xs = flat[idx, 0] - tile.x
        zs = flat[idx, 2] - tile.z
        grade = eval_bspline_grid(tile.ctrl, 0, 0, xs, zs) + ROAD_LIFT
        target_cm = np.rint(grade * 100).astype(np.int64)
        ints = np.frombuffer(tile.raw, '<i2', len(tri) * 9, at).reshape(-1, 3).copy()
        old_cm = ints[idx, 1].astype(np.int64)
        lift = target_cm > old_cm
        changed = False
        if lift.any():
            sel = idx[lift]
            before_y.extend((old_cm[lift] / 100).tolist())
            after_y.extend((target_cm[lift] / 100).tolist())
            ints[sel, 1] = target_cm[lift].astype(np.int16)
            moved += int(lift.sum())
            tile.raw[at:at + ints.nbytes] = ints.tobytes()
            changed = True
        # Collision element 8 repair triangles share the same centimetre convention.
        repair = tile.collision[REPAIR] if len(tile.collision) > REPAIR else None
        added = repair[0] if repair else []
        r_moved = 0
        for t in added:
            for v in range(3):
                x = t[v * 3] / 100 + tile.x
                z = t[v * 3 + 2] / 100 + tile.z
                if not (region.contains(Point(x, z)) or region.distance(Point(x, z)) <= 0.5):
                    continue
                g = float(eval_bspline_grid(tile.ctrl, 0, 0, np.array([x - tile.x]), np.array([z - tile.z]))[0])
                cm = int(round((g + ROAD_LIFT) * 100))
                if cm > t[v * 3 + 1]:
                    before_y.append(t[v * 3 + 1] / 100)
                    after_y.append(cm / 100)
                    t[v * 3 + 1] = cm
                    r_moved += 1
        if r_moved:
            moved += r_moved
            changed = True
            blob = json.dumps(tile.collision, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            tail = tile.raw[tile.json_at + tile.json_size:]
            tile.raw[tile.json_at:tile.json_at + tile.json_size] = blob
            tile.raw[tile.json_at + len(blob):] = tail
            struct.pack_into('<I', tile.raw, 12, len(blob))
            tile.json_size = len(blob)
        if changed:
            tile.path.write_bytes(gzip.compress(bytes(tile.raw), compresslevel=5, mtime=0))
            tile.entry['bytes'] = tile.path.stat().st_size
    if not moved:
        return dict(id=place['id'], vertices=0, note='already at road grade')
    return dict(id=place['id'], vertices=moved,
                before=(round(min(before_y), 2), round(max(before_y), 2)),
                after=(round(min(after_y), 2), round(max(after_y), 2)))


def apply(world, fix):
    """Fix step for fixes/zzz-z-deck-road-grade.json (see pipeline/fixes.py)."""
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    before = {chunk['file']: chunk['bytes'] for chunk in manifest['chunks']}
    reports = []
    crs = fix.get('crs', 'lonlat')
    for place in fix['places']:
        report = _raise(world, manifest, place, crs)
        print(report)
        reports.append(report)
    patch_bytes(world, manifest, before)
    return f'{len(reports)} decks, {sum(r["vertices"] for r in reports)} vertices'


def main():
    import argparse
    from fixes import load
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('world', type=Path)
    print(apply(parser.parse_args().world, load('zzz-z-deck-road-grade')))


if __name__ == '__main__':
    main()