"""Clip overhanging native footway slivers and grade the B-spline around Jiefang Bridge (IDOK-666).

Fix step for pipeline/fixes/jiefang-footways.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only jiefang-footways

On frozen tiles 104_38 and 103_39, native OSM riverside footways (3.0 m wide, kind 1)
were only clipped by Jiefang Bridge's 2.7 m bank_paving footprint, leaving 15 cm side
prongs running 52 m along both edges of the landmark walkways. Meanwhile the tiles'
B-spline road control surface (street section 5) was never lowered over the excavated
west-bank footway trenches, floating those prongs and the adjoining native walkways
0.5-2.3 m above the ground and creating tall black curtain walls ("道路分层").

Each place supplies:
- `geometry`: world-space Polygon (crs="world") to subtract from kind-1 street paths
  before the lower-road block (street section 11), dropping slivers < 0.5 m^2.
- `params.bspline`: world-space Polygon ring where B-spline control nodes (section 5)
  are clamped down to `params.floor` (metres) so native footways sit on the terrain.

Idempotent: a second run finds no overlapping slivers and no nodes above `floor`.
"""
import json
from pathlib import Path

from shapely.geometry import Point, Polygon
from shapely.validation import make_valid

import tile_json

MIN_AREA_M2 = .5


def _ring_world(loop, ox, oz):
    return [(x / 100.0 + ox, z / 100.0 + oz) for x, z in loop]


def _ring_cm(coords, ox, oz):
    pts = [[int(round((x - ox) * 100)), int(round((z - oz) * 100))] for x, z in coords]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    return pts


def _polygons(geom):
    if geom.is_empty:
        return []
    if geom.geom_type == 'Polygon':
        return [geom]
    if hasattr(geom, 'geoms'):
        out = []
        for g in geom.geoms:
            out.extend(_polygons(g))
        return out
    return []


def clip_footways(paths, lower, ox, oz, clip_poly):
    """Subtract `clip_poly` (world m) from kind-1 paths before `lower[0]`. Returns change count."""
    limit = lower[0] if lower else len(paths)
    changed = 0
    new_paths = []
    for index, path in enumerate(paths):
        if index >= limit or path[0] != 1 or len(path) < 2 or len(path[1]) < 3:
            new_paths.append(path)
            continue
        shell = _ring_world(path[1], ox, oz)
        holes = [_ring_world(h, ox, oz) for h in path[2:] if len(h) >= 3]
        poly = make_valid(Polygon(shell, holes))
        if poly.is_empty or not poly.intersects(clip_poly):
            new_paths.append(path)
            continue
        inter_area = poly.intersection(clip_poly).area
        if inter_area < .05:
            new_paths.append(path)
            continue
        rem = poly.difference(clip_poly)
        kept = []
        for part in _polygons(rem):
            if part.area < MIN_AREA_M2:
                continue
            ext = _ring_cm(part.exterior.coords, ox, oz)
            if len(ext) < 3:
                continue
            rings = [ext]
            for interior in part.interiors:
                hole = _ring_cm(interior.coords, ox, oz)
                if len(hole) >= 3:
                    rings.append(hole)
            kept.append([1, *rings])
        if kept == [path]:
            new_paths.append(path)
            continue
        new_paths.extend(kept)
        changed += 1
    if changed:
        delta = len(new_paths) - len(paths)
        paths[:] = new_paths
        if lower:
            lower[0] += delta
    return changed


def lower_bspline(ctrl, ox, oz, area_poly, floor_m):
    """Clamp B-spline control grid nodes inside `area_poly` down to `floor_m`. Returns node count."""
    if not ctrl or len(ctrl) < 2 or len(ctrl[1]) != 35 * 35:
        return 0
    base_mm, deltas = ctrl[0], ctrl[1]
    target = int(round(floor_m * 1000)) - base_mm
    lowered = 0
    for r in range(35):
        wz = oz + (r - 1) * 8.0
        row = r * 35
        for c in range(35):
            wx = ox + (c - 1) * 8.0
            idx = row + c
            if deltas[idx] > target and area_poly.covers(Point(wx, wz)):
                deltas[idx] = target
                lowered += 1
    return lowered


def check(fix):
    """Validate place-specific params during `pipeline/fixes.py check`."""
    from fixes import FixError
    for place in fix.get('places', []):
        geom = place.get('geometry')
        if not geom or geom.get('type') != 'Polygon':
            raise FixError(f'jiefang-footways {place["id"]}: requires a Polygon geometry')
        params = place.get('params', {})
        ring = params.get('bspline')
        if not isinstance(ring, list) or len(ring) < 4:
            raise FixError(f'jiefang-footways {place["id"]}: params.bspline ring required')
        if not isinstance(params.get('floor'), (int, float)):
            raise FixError(f'jiefang-footways {place["id"]}: params.floor number required')


def apply(world, fix):
    """Fix step for fixes/jiefang-footways.json (see pipeline/fixes.py)."""
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text())
    origins = {c['file']: (c['x'], c['z']) for c in manifest['chunks']}
    clipped = nodes = tiles = 0
    for place in fix['places']:
        clip_poly = make_valid(Polygon(place['geometry']['coordinates'][0]))
        bs_poly = make_valid(Polygon(place['params']['bspline']))
        floor_m = float(place['params']['floor'])
        for name in place.get('tiles', []):
            fname = f'{name}.glc'
            path = world / fname
            if not path.exists() or fname not in origins:
                continue
            ox, oz = origins[fname]
            data, start, size, collision = tile_json.read(path)
            streets = collision[1]
            lower = streets[11] if len(streets) > 11 else None
            c_cnt = clip_footways(streets[0], lower, ox, oz, clip_poly)
            n_cnt = lower_bspline(streets[5] if len(streets) > 5 else None, ox, oz, bs_poly, floor_m)
            if c_cnt or n_cnt:
                tile_json.write(path, data, start, size, collision)
                clipped += c_cnt
                nodes += n_cnt
                tiles += 1
    return f'{clipped} footway paths clipped, {nodes} B-spline nodes lowered across {tiles} tiles'
