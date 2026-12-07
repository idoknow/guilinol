"""Clip overhanging native footway slivers and grade the B-spline around Jiefang Bridge (IDOK-666).

Fix step for pipeline/fixes/z-jiefang-footways.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only z-jiefang-footways

On frozen tiles 104_38 and 103_39, native OSM riverside footways (3.0 m wide, kind 1)
were only clipped by Jiefang Bridge's 2.7 m bank_paving footprint, leaving 15 cm side
prongs running 52 m along both edges of the landmark walkways. Meanwhile the tiles'
B-spline road control surface (street section 5) was never lowered over the excavated
west-bank footway trenches, floating those prongs and the adjoining native walkways
0.5-2.3 m above the ground and creating tall black curtain walls ("道路分层").

Each place supplies (all required, no defaults):
- `geometry`: world-space Polygon (crs="world", exterior ring plus optional holes) to
  subtract from kind-1 street paths before the lower-road block (street section 11),
  dropping slivers < 0.5 m^2 and remapping manifest `roadbeds` indices in place.
- `params.bspline`: world-space Polygon ring (list of `[x, z]` pairs in metres) where
  B-spline control nodes (section 5) are clamped down to `params.floor` across the
  target tile and any neighbouring tile whose 35x35 control grid overlaps the polygon.
- `params.floor`: finite elevation ceiling in world metres (number, booleans rejected).

Idempotent: a second run finds no overlapping slivers and no nodes above `floor`.
"""
import json
import math
from pathlib import Path

from shapely.geometry import Point, Polygon, box
from shapely.validation import make_valid

import tile_json

MIN_AREA_M2 = .5
SKIP_CURB_SECTION = 23
EMPTY_STREET_SLOT = {5: None, 11: None, 12: None, 13: None, 14: None, 15: None, 16: None}
CUT_EDGE_TOL_M = .05
CLIP_KINDS = (1, 6)


def _ring_world(loop, ox, oz):
    return [(x / 100.0 + ox, z / 100.0 + oz) for x, z in loop]


def _ring_cm(coords, ox, oz):
    pts = []
    for x, z in coords:
        pt = [int(round((x - ox) * 100)), int(round((z - oz) * 100))]
        if not pts or pt != pts[-1]:
            pts.append(pt)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    return pts


def _edge_key_cm(ax, az, bx, bz):
    return ((ax, az), (bx, bz)) if (ax, az) <= (bx, bz) else ((bx, bz), (ax, az))


def _on_boundary(p, q, boundary):
    mid = ((p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5)
    return (boundary.distance(Point(p)) <= CUT_EDGE_TOL_M
            and boundary.distance(Point(q)) <= CUT_EDGE_TOL_M
            and boundary.distance(Point(mid)) <= CUT_EDGE_TOL_M)


def _cut_edges_cm(ring, boundary, ox, oz):
    edges = []
    n = len(ring)
    for i in range(n):
        a = ring[i]
        b = ring[(i + 1) % n]
        aw = (a[0] / 100.0 + ox, a[1] / 100.0 + oz)
        bw = (b[0] / 100.0 + ox, b[1] / 100.0 + oz)
        if _on_boundary(aw, bw, boundary):
            edges.append([a[0], a[1], b[0], b[1]])
    return edges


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


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def clip_footways(paths, lower, ox, oz, clip_poly):
    """Subtract `clip_poly` (world m) from kind-1/6 footway & tactile paths before `lower[0]`.

    Returns `(changed_count, index_map, skip_edges)` where `index_map` maps every surviving
    non-split old path index to its new index (or `None` when unchanged), and `skip_edges`
    lists chunk-local cm `[ax, az, bx, bz]` cut edges on kind-1 paths to suppress transverse
    kerb walls across the landmark seam.
    """
    limit = lower[0] if lower else len(paths)
    boundary = clip_poly.boundary
    changed = 0
    new_paths = []
    index_map = {}
    skip_edges = []
    for index, path in enumerate(paths):
        kind = path[0] if path else None
        if index >= limit or kind not in CLIP_KINDS or len(path) < 2 or len(path[1]) < 3:
            index_map[index] = len(new_paths)
            new_paths.append(path)
            continue
        shell = _ring_world(path[1], ox, oz)
        holes = [_ring_world(h, ox, oz) for h in path[2:] if len(h) >= 3]
        poly = make_valid(Polygon(shell, holes))
        if poly.is_empty or not poly.intersects(clip_poly):
            index_map[index] = len(new_paths)
            new_paths.append(path)
            continue
        inter_area = poly.intersection(clip_poly).area
        if inter_area < .05:
            index_map[index] = len(new_paths)
            new_paths.append(path)
            continue
        rem = poly.difference(clip_poly)
        kept = []
        part_skips = []
        for part in _polygons(rem):
            if part.area < MIN_AREA_M2:
                continue
            ext = _ring_cm(part.exterior.coords, ox, oz)
            if len(ext) < 3:
                continue
            rings = [ext]
            if kind == 1:
                part_skips.extend(_cut_edges_cm(ext, boundary, ox, oz))
            for interior in part.interiors:
                hole = _ring_cm(interior.coords, ox, oz)
                if len(hole) >= 3:
                    rings.append(hole)
                    if kind == 1:
                        part_skips.extend(_cut_edges_cm(hole, boundary, ox, oz))
            kept.append([kind, *rings])
        if kept == [path]:
            index_map[index] = len(new_paths)
            new_paths.append(path)
            continue
        if len(kept) == 1:
            index_map[index] = len(new_paths)
        new_paths.extend(kept)
        skip_edges.extend(part_skips)
        changed += 1
    if not changed:
        return 0, None, []
    delta = len(new_paths) - len(paths)
    paths[:] = new_paths
    if lower:
        lower[0] += delta
    return changed, index_map, skip_edges


def append_skip_curb_edges(streets, skip_edges):
    """Append deduplicated chunk-local cm cut edges to street section 23 (`repairSkip`)."""
    if not skip_edges:
        return 0
    while len(streets) <= SKIP_CURB_SECTION:
        streets.append(EMPTY_STREET_SLOT.get(len(streets), []))
    if streets[SKIP_CURB_SECTION] is None:
        streets[SKIP_CURB_SECTION] = []
    existing = {_edge_key_cm(*edge) for edge in streets[SKIP_CURB_SECTION]}
    added = 0
    for edge in skip_edges:
        key = _edge_key_cm(*edge)
        if key not in existing:
            streets[SKIP_CURB_SECTION].append(edge)
            existing.add(key)
            added += 1
    return added


def remap_roadbeds(world, file, index_map):
    """Update a chunk's manifest `roadbeds` indices in place, leaving all other bytes identical."""
    manifest_path = world / 'manifest.json'
    text = manifest_path.read_text()
    chunk = next((c for c in json.loads(text)['chunks'] if c['file'] == file), None)
    if not chunk or 'roadbeds' not in chunk:
        return
    remapped = []
    for ref in chunk['roadbeds']:
        if ref >= 0:
            if ref in index_map:
                remapped.append(index_map[ref])
        else:
            old_idx = -ref - 1
            if old_idx in index_map:
                remapped.append(-index_map[old_idx] - 1)
    if remapped == chunk['roadbeds']:
        return
    old = '"roadbeds":' + json.dumps(chunk['roadbeds'], separators=(',', ':'))
    new = '"roadbeds":' + json.dumps(remapped, separators=(',', ':'))
    head = text.index(f'"file":"{file}"')
    at = text.find(old, head)
    if at < 0 or at > text.find('}', head):
        raise ValueError(f'Cannot locate roadbeds of {file} in the manifest')
    manifest_path.write_text(text[:at] + new + text[at + len(old):])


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
        pid = place['id']
        geom = place.get('geometry')
        if not geom or geom.get('type') != 'Polygon':
            raise FixError(f'z-jiefang-footways {pid}: requires a Polygon geometry')
        params = place.get('params', {})
        ring = params.get('bspline')
        if (not isinstance(ring, list) or len(ring) < 4
                or not all(isinstance(pt, list) and len(pt) == 2 and all(_is_number(v) for v in pt) for pt in ring)):
            raise FixError(f'z-jiefang-footways {pid}: params.bspline must be a ring of >=4 finite [x, z] pairs')
        if make_valid(Polygon(ring)).area <= 0:
            raise FixError(f'z-jiefang-footways {pid}: params.bspline must form a non-empty polygon')
        if not _is_number(params.get('floor')):
            raise FixError(f'z-jiefang-footways {pid}: params.floor must be a finite number')


def apply(world, fix):
    """Fix step for fixes/z-jiefang-footways.json (see pipeline/fixes.py)."""
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text())
    origins = {c['file']: (c['x'], c['z']) for c in manifest['chunks']}
    clipped = nodes = 0
    touched = set()
    for place in fix['places']:
        coords = place['geometry']['coordinates']
        clip_poly = make_valid(Polygon(coords[0], coords[1:]))
        bs_poly = make_valid(Polygon(place['params']['bspline']))
        floor_m = float(place['params']['floor'])
        clip_files = {f'{name}.glc' for name in place.get('tiles', [])}
        for fname in sorted(clip_files):
            if fname not in origins:
                raise ValueError(f'z-jiefang-footways {place["id"]}: target tile {fname} missing from manifest.json')
            if not (world / fname).exists():
                raise FileNotFoundError(world / fname)
        # Sync B-spline nodes across both target tiles and any neighbouring tile whose
        # 35x35 control grid ([ox-8, ox+264] x [oz-8, oz+264]) overlaps `bs_poly`.
        candidates = set(clip_files)
        for fname, (ox, oz) in origins.items():
            if box(ox - 8.0, oz - 8.0, ox + 264.0, oz + 264.0).intersects(bs_poly):
                candidates.add(fname)
        for fname in sorted(candidates):
            path = world / fname
            if not path.exists() or fname not in origins:
                continue
            ox, oz = origins[fname]
            data, start, size, collision = tile_json.read(path)
            streets = collision[1]
            lower = streets[11] if len(streets) > 11 else None
            c_cnt, index_map, skip_edges = (clip_footways(streets[0], lower, ox, oz, clip_poly)
                                            if fname in clip_files else (0, None, []))
            s_cnt = append_skip_curb_edges(streets, skip_edges)
            n_cnt = lower_bspline(streets[5] if len(streets) > 5 else None, ox, oz, bs_poly, floor_m)
            if c_cnt or s_cnt or n_cnt:
                tile_json.write(path, data, start, size, collision)
                if index_map is not None:
                    remap_roadbeds(world, fname, index_map)
                clipped += c_cnt
                nodes += n_cnt
                touched.add(fname)
    return f'{clipped} footway paths clipped, {nodes} B-spline nodes lowered across {len(touched)} tiles'
