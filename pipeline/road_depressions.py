"""Lift local dry-terrain depressions under floating minor roads to road grade (IDOK-671).

Fix step for pipeline/fixes/road-depressions.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only road-depressions

Minor streets baked by `pipeline/service_streets.py` (`service`, `track`, `living_street`)
were added after `pipeline/road_grading.py`, which only lifts terrain inside major/graded
road footprints (`u_roads`) and only presses downward outside them. Where a minor street
crosses a local DEM depression inside the smooth `roadCtrl` B-spline corridor, the street
mesh renders at `max(evalRoadCtrl, ground) + 0.045` while the ungraded terrain drops below
it, leaving the carriageway floating in mid-air and adjacent sidewalks with tall curb cliffs.

Each place in `pipeline/fixes/road-depressions.json` declares a `Polygon` or `MultiPolygon`
covering the depression in `crs` (default `lonlat`). Only dry cells (`water == -32768`) inside
the polygon are ever raised (never lowered, never crossing wet cells), quantized with the
same bed offset rule as `road_grading.py` (`floor((target) * 10 + 0.5 * (1 - w))`).

Supported `params` keys (top-level defaults overridden per place):
- `clearance` (float, metres, default `0.06`, range `0..0.5`): target depth below `roadCtrl`
  so paved roads sit cleanly above the 8 m ground mesh without z-fighting.
- `feather` (float, metres, default `8.0`, range `0..64`): inward cubic-smoothstep ramp width
  from the polygon boundary so the lift meets surrounding terrain smoothly.
- `buildingPad` (float, metres, default `4.0`, range `0..16`): horizontal clearance around
  every nearby building footprint where ground lift is capped at the building's base height
  (4 m keeps the 8 m dry render triangle outside each wall from burying facade plinths).
- `buildingSlope` (float, rise/run, default `0.08`, range `0..0.5` excl. 0): maximum upward
  grade allowed beyond `buildingPad` so nearby facades and doorways are never buried.

Updates (all deterministic and strictly idempotent):
1. GL04 `terrain` (segment 3) and `underlay` (segment 11, when present) across all touched
   tiles, stitched on a shared 4 m grid so tile borders never tear.
2. `.trees` ground-tree roots (`nx == 0` and `nz == 0`) lifted to the updated 4 m / 8 m
   rendered ground triangle elevation (`max(old_y, round(after_g * 10))`).
3. `.grass` heights (cm) shifted by the exact rendered ground rise where the ground rose.
4. `overview.i16`, `overview.underlay` (+ `underlay-packed.bin`), and `opening.bin` whenever
   a raised dry cell falls on an overview grid knot.
"""
import gzip
import json
import math
import struct
from pathlib import Path

import numpy as np
from scipy.ndimage import distance_transform_edt
from shapely import distance as shp_distance, intersects_xy, points as shp_points
from shapely.geometry import MultiPolygon, Polygon

from common import CHUNK, GRID, ll2xz
from peak_sectors import write_opening
from road_grading import eval_bspline_grid

CELLS = 65
FIELD = CELLS * CELLS * 2  # 8450 bytes per 65x65 int16 grid
DRY = -32768
BUILDING_SEARCH_M = 32.0

DEFAULT_CLEARANCE = 0.06
DEFAULT_FEATHER = 8.0
DEFAULT_BUILDING_PAD = 4.0
DEFAULT_BUILDING_SLOPE = 0.08


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _to_world_ring(ring, crs):
    if crs == 'world':
        return [(float(p[0]), float(p[1])) for p in ring]
    return [ll2xz(float(p[1]), float(p[0])) for p in ring]


def place_polygon(geometry, crs):
    """Convert GeoJSON Polygon / MultiPolygon in `crs` to a Shapely geometry in world metres."""
    kind, coords = geometry['type'], geometry['coordinates']
    if kind == 'Polygon':
        rings = [_to_world_ring(ring, crs) for ring in coords]
        shape = Polygon(rings[0], rings[1:])
    elif kind == 'MultiPolygon':
        parts = []
        for poly in coords:
            rings = [_to_world_ring(ring, crs) for ring in poly]
            parts.append(Polygon(rings[0], rings[1:]))
        shape = MultiPolygon(parts)
    else:
        raise ValueError(f'Unsupported geometry type: {kind}')
    return shape if shape.is_valid else shape.buffer(0)


def check(fix):
    """Validate road-depressions params beyond fixes.py's generic schema."""
    from fixes import FixError

    crs = fix.get('crs', 'lonlat')
    base = fix.get('params', {})
    for place in fix.get('places', []):
        params = {**base, **place.get('params', {})}
        where = f'fixes/{fix["fix"]}.json {place["id"]}'
        clearance = params.get('clearance', DEFAULT_CLEARANCE)
        if not _is_number(clearance) or not (0.0 <= clearance <= 0.5):
            raise FixError(f'{where}: params.clearance must be a number in 0..0.5 (metres)')
        feather = params.get('feather', DEFAULT_FEATHER)
        if not _is_number(feather) or not (0.0 <= feather <= 64.0):
            raise FixError(f'{where}: params.feather must be a number in 0..64 (metres)')
        pad = params.get('buildingPad', DEFAULT_BUILDING_PAD)
        if not _is_number(pad) or not (0.0 <= pad <= 16.0):
            raise FixError(f'{where}: params.buildingPad must be a number in 0..16 (metres)')
        slope = params.get('buildingSlope', DEFAULT_BUILDING_SLOPE)
        if not _is_number(slope) or not (0.0 < slope <= 0.5):
            raise FixError(f'{where}: params.buildingSlope must be a number in (0, 0.5]')
        geom = place.get('geometry')
        if geom is None or geom.get('type') not in ('Polygon', 'MultiPolygon'):
            raise FixError(f'{where}: geometry must be Polygon or MultiPolygon')
        shape = place_polygon(geom, crs)
        if shape.is_empty or shape.area <= 0:
            raise FixError(f'{where}: geometry must have positive area')


class _Tile:
    def __init__(self, world, entry):
        self.entry, self.path = entry, world / entry['file']
        self.x, self.z = entry['x'], entry['z']
        self.raw = bytearray(gzip.decompress(self.path.read_bytes()))
        vertices, indices, collision, image, decks = struct.unpack_from('<5I', self.raw, 4)
        self.json_at = 24 + 2 * FIELD + 9 * vertices + 4 * indices
        tail = self.json_at + collision + image + 18 * decks
        if self.raw[:4] != b'GL04' or len(self.raw) not in (tail, tail + FIELD):
            raise ValueError(f'Unexpected GL04 layout in {self.path.name}')
        self.underlay_at = tail if len(self.raw) == tail + FIELD else None
        self.terrain = np.frombuffer(self.raw, '<i2', CELLS * CELLS, 24).reshape(CELLS, CELLS).copy()
        self.water = np.frombuffer(self.raw, '<i2', CELLS * CELLS, 24 + FIELD).reshape(CELLS, CELLS)
        self.underlay = (np.frombuffer(self.raw, '<i2', CELLS * CELLS, self.underlay_at).reshape(CELLS, CELLS).copy()
                         if self.underlay_at is not None else None)
        self.collision = json.loads(self.raw[self.json_at:self.json_at + collision])
        streets = self.collision[1]
        self.ctrl = ((np.asarray(streets[5][1], dtype=np.float64).reshape(35, 35) + streets[5][0]) / 1000.0
                     if len(streets) > 5 and streets[5] else None)

    @property
    def base_ground(self):
        return self.underlay if self.underlay is not None else self.terrain


def _mesh_height(grid_dm, east, south, step):
    """Exact 4 m / 8 m diagonal-split triangle interpolation matching web/src/world.ts."""
    seg = CHUNK // step
    stride = step // GRID
    col = np.clip(np.floor(east / step).astype(int), 0, seg - 1)
    row = np.clip(np.floor(south / step).astype(int), 0, seg - 1)
    u = east / step - col
    v = south / step - row
    a = grid_dm[row * stride, col * stride].astype(np.float64)
    b = grid_dm[row * stride, (col + 1) * stride].astype(np.float64)
    c = grid_dm[(row + 1) * stride, col * stride].astype(np.float64)
    d = grid_dm[(row + 1) * stride, (col + 1) * stride].astype(np.float64)
    return np.where(u + v <= 1.0, a + (b - a) * u + (c - a) * v, d + (c - d) * (1.0 - u) + (b - d) * (1.0 - v)) / 10.0


def _fixed_rim_floor(base_dm, inside, dry, iterations=300):
    """Smooth exterior-rim reference height (m) inside `inside`, using ONLY fixed `~inside & dry` cells.

    Because the reference depends solely on cells outside `inside` (which this fix never modifies),
    the feather-band target is mathematically invariant across repeated runs (strict idempotency).
    """
    fixed = (~inside) & dry
    if not fixed.any():
        return base_dm.astype(np.float64) / 10.0
    nearest_r, nearest_c = distance_transform_edt(~fixed, return_distances=False, return_indices=True)
    floor = base_dm[nearest_r, nearest_c].astype(np.float64) / 10.0
    for _ in range(iterations):
        padded = np.pad(floor, 1, mode='edge')
        avg = 0.25 * (padded[:-2, 1:-1] + padded[2:, 1:-1] + padded[1:-1, :-2] + padded[1:-1, 2:])
        floor[inside] = avg[inside]
    return floor


def _update_overview(world, manifest, terrain_updates, underlay_updates):
    view = manifest.get('overview')
    if not view or (not terrain_updates and not underlay_updates):
        return False
    left, top, width, depth = manifest['extent']
    step = view['step']
    shape = (depth // step + 1, width // step + 1)
    heights_changed = False
    if terrain_updates and view.get('heights'):
        path = world / view['heights']['file']
        if path.exists():
            grid = np.fromfile(path, '<i2').reshape(shape)
            for (wx, wz), val in terrain_updates.items():
                if (wx - left) % step == 0 and (wz - top) % step == 0:
                    r, c = (wz - top) // step, (wx - left) // step
                    if val > grid[r, c]:
                        grid[r, c] = val
                        heights_changed = True
            if heights_changed:
                grid.tofile(path)
                if (world / 'opening.bin').exists():
                    write_opening(world, manifest)

    underlay_changed = False
    if underlay_updates and view.get('underlay'):
        path = world / view['underlay']['file']
        if path.exists():
            grid = np.fromfile(path, '<i2').reshape(shape)
            for (wx, wz), val in underlay_updates.items():
                if (wx - left) % step == 0 and (wz - top) % step == 0:
                    r, c = (wz - top) // step, (wx - left) // step
                    if val > grid[r, c]:
                        grid[r, c] = val
                        underlay_changed = True
            if underlay_changed:
                grid.tofile(path)
                packed_meta = view.get('packedUnderlay')
                if packed_meta:
                    packed_path = world / packed_meta['file']
                    old_bytes = packed_meta['bytes']
                    blob = gzip.compress(path.read_bytes(), mtime=0)
                    packed_path.write_bytes(blob)
                    new_bytes = len(blob)
                    if new_bytes != old_bytes:
                        mpath = world / 'manifest.json'
                        text = mpath.read_text(encoding='utf-8')
                        old = f'"file":"{packed_meta["file"]}","bytes":{old_bytes}'
                        new = f'"file":"{packed_meta["file"]}","bytes":{new_bytes}'
                        if text.count(old) != 1:
                            raise ValueError(f'Cannot locate {packed_meta["file"]} in manifest.json')
                        mpath.write_text(text.replace(old, new), encoding='utf-8', newline='')
                        packed_meta['bytes'] = new_bytes
    return heights_changed or underlay_changed


def grade_place(world, manifest, place, crs, base_params):
    """Apply depression grading for a single place; returns stats dict."""
    params = {**base_params, **place.get('params', {})}
    clearance = float(params.get('clearance', DEFAULT_CLEARANCE))
    feather = float(params.get('feather', DEFAULT_FEATHER))
    bld_pad = float(params.get('buildingPad', DEFAULT_BUILDING_PAD))
    bld_slope = float(params.get('buildingSlope', DEFAULT_BUILDING_SLOPE))

    region = place_polygon(place['geometry'], crs)
    search_bounds = region.buffer(BUILDING_SEARCH_M).bounds
    rx0, rz0, rx1, rz1 = region.bounds
    sx0, sz0, sx1, sz1 = search_bounds

    tiles = {}
    building_tiles = {}
    for chunk in manifest['chunks']:
        cx, cz = chunk['x'], chunk['z']
        if not (world / chunk['file']).exists():
            continue
        if cx <= rx1 + GRID and cx + CHUNK >= rx0 - GRID and cz <= rz1 + GRID and cz + CHUNK >= rz0 - GRID:
            tile = _Tile(world, chunk)
            tiles[(cx, cz)] = tile
            building_tiles[(cx, cz)] = tile
        elif cx <= sx1 and cx + CHUNK >= sx0 and cz <= sz1 and cz + CHUNK >= sz0:
            building_tiles[(cx, cz)] = _Tile(world, chunk)

    if not tiles:
        print(f'{place["id"]}: skipped (not in pack)')
        return dict(tiles=0, cells=0, trees=0, grass=0, maxRise=0.0, overview=False)

    left = min(x for x, _ in tiles)
    top = min(z for _, z in tiles)
    cols = (max(x for x, _ in tiles) - left) // GRID + CELLS
    rows = (max(z for _, z in tiles) - top) // GRID + CELLS

    base_dm = np.zeros((rows, cols), dtype='<i2')
    dry = np.zeros((rows, cols), dtype=bool)
    rc_grid = np.full((rows, cols), np.nan, dtype=np.float64)

    east_local, south_local = np.meshgrid(np.arange(CELLS, dtype=np.float64) * GRID,
                                          np.arange(CELLS, dtype=np.float64) * GRID)
    for (cx, cz), tile in sorted(tiles.items()):
        win = np.s_[(cz - top) // GRID:(cz - top) // GRID + CELLS,
                    (cx - left) // GRID:(cx - left) // GRID + CELLS]
        base_dm[win] = tile.base_ground
        dry[win] = tile.water == DRY
        if tile.ctrl is not None:
            rc_tile = eval_bspline_grid(tile.ctrl, 0.0, 0.0, east_local, south_local)
            # Shared borders take the average if two tiles disagree by 1 mm rounding.
            existing = rc_grid[win]
            rc_grid[win] = np.where(np.isnan(existing), rc_tile, 0.5 * (existing + rc_tile))

    xx, zz = np.meshgrid(left + np.arange(cols, dtype=np.float64) * GRID,
                         top + np.arange(rows, dtype=np.float64) * GRID)
    pts = shp_points(xx, zz)
    inside = intersects_xy(region, xx, zz) & dry & ~np.isnan(rc_grid)
    if not inside.any():
        return dict(tiles=0, cells=0, trees=0, grass=0, maxRise=0.0, overview=False)

    if feather > 0.0:
        edge_dist = shp_distance(pts, region.boundary)
        t = np.clip(edge_dist / feather, 0.0, 1.0)
        w = np.where(inside, t * t * (3.0 - 2.0 * t), 0.0)
    else:
        w = np.where(inside, 1.0, 0.0)

    goal_m = rc_grid - clearance
    floor_m = _fixed_rim_floor(base_dm, inside, dry)
    desired = np.minimum(goal_m, floor_m + w * np.maximum(0.0, goal_m - floor_m))

    # Cap lift around nearby buildings so doors and ground floors are never buried.
    cap = np.full_like(desired, np.inf)
    for (cx, cz), tile in sorted(building_tiles.items()):
        for bld in tile.collision[0]:
            ring = [(cx + px / 100.0, cz + pz / 100.0) for px, pz in bld[2][0]]
            if len(ring) < 3:
                continue
            bp = Polygon(ring)
            if not bp.is_valid:
                bp = bp.buffer(0)
            if bp.is_empty or bp.distance(region) > BUILDING_SEARCH_M:
                continue
            b_base = bld[0] / 10.0
            d_b = shp_distance(pts, bp)
            b_cap = b_base + np.maximum(0.0, d_b - bld_pad) * bld_slope
            cap = np.minimum(cap, b_cap)

    target_m = np.minimum(desired, cap)
    # Quantize identically to road_grading.py: floor(target * 10 + 0.5 * (1 - w)).
    # Because `target_m` depends only on fixed exterior cells, `rc_grid`, `w`, and building bases,
    # `cand_dm` is invariant and `max(base_dm, cand_dm)` is strictly idempotent even in the feather band.
    # Guard ~inside / NaN cells before casting to int16 to avoid invalid-cast RuntimeWarnings.
    safe_target = np.where(inside, target_m, 0.0)
    cand_dm = np.floor(safe_target * 10.0 + 0.5 * (1.0 - w)).astype('<i2')
    new_dm = np.where(inside, np.maximum(base_dm, cand_dm), base_dm)
    rise_dm = new_dm - base_dm

    if not (rise_dm > 0).any():
        return dict(tiles=0, cells=0, trees=0, grass=0, maxRise=0.0, overview=False)

    stats = dict(tiles=0, cells=0, trees=0, grass=0, maxRise=round(float(rise_dm.max()) / 10.0, 2), overview=False)
    terrain_updates = {}
    underlay_updates = {}

    for (cx, cz), tile in sorted(tiles.items()):
        win = np.s_[(cz - top) // GRID:(cz - top) // GRID + CELLS,
                    (cx - left) // GRID:(cx - left) // GRID + CELLS]
        local_new = new_dm[win]
        local_rise = rise_dm[win]
        if not (local_rise > 0).any():
            continue

        before_base = tile.base_ground.copy()
        if tile.underlay is not None:
            tile.underlay = np.where(local_rise > 0, np.maximum(tile.underlay, local_new), tile.underlay)
            tile.raw[tile.underlay_at:tile.underlay_at + FIELD] = tile.underlay.tobytes()
            tile.terrain = np.where(local_rise > 0, np.maximum(tile.terrain, tile.underlay), tile.terrain)
        else:
            tile.terrain = np.where(local_rise > 0, np.maximum(tile.terrain, local_new), tile.terrain)
        tile.raw[24:24 + FIELD] = tile.terrain.tobytes()
        after_base = tile.base_ground

        tile.path.write_bytes(gzip.compress(bytes(tile.raw), compresslevel=5, mtime=0))
        stats['tiles'] += 1
        stats['cells'] += int((local_rise > 0).sum())

        # Collect dry raised cells for overview sync.
        rr, cc = np.where(local_rise > 0)
        for r_i, c_i in zip(rr.tolist(), cc.tolist()):
            key = (cx + c_i * GRID, cz + r_i * GRID)
            terrain_updates[key] = max(terrain_updates.get(key, -32768), int(tile.terrain[r_i, c_i]))
            underlay_updates[key] = max(underlay_updates.get(key, -32768), int(after_base[r_i, c_i]))

        step = 4 if (tile.water != DRY).any() else 8

        # Update ground trees (nx == 0 and nz == 0) whose rendered ground rose.
        trees_path = tile.path.with_suffix('.trees')
        if trees_path.exists():
            rec = np.frombuffer(gzip.decompress(trees_path.read_bytes()), np.uint8).reshape(-1, 12).copy()
            if len(rec):
                ground_tree = (rec[:, 10] == 0) & (rec[:, 11] == 0)
                if ground_tree.any():
                    tx = rec[:, 0:2].copy().view('<u2')[:, 0] / 100.0
                    tz = rec[:, 2:4].copy().view('<u2')[:, 0] / 100.0
                    old_y = rec[:, 4:6].copy().view('<i2')[:, 0]
                    before_g = _mesh_height(before_base, tx, tz, step)
                    after_g = _mesh_height(after_base, tx, tz, step)
                    raised = ground_tree & (after_g > before_g + 1e-4)
                    if raised.any():
                        new_y = old_y.copy()
                        cand_y = np.rint(after_g[raised] * 10.0).astype('<i2')
                        new_y[raised] = np.maximum(old_y[raised], cand_y)
                        moved = int((new_y != old_y).sum())
                        if moved:
                            rec[:, 4:6] = new_y.view(np.uint8).reshape(-1, 2)
                            trees_path.write_bytes(gzip.compress(rec.tobytes(), mtime=0))
                            stats['trees'] += moved

        # Update lawn grass heights (cm) where ground rose.
        if tile.entry.get('grass'):
            grass_path = world / tile.entry['grass']
            if grass_path.exists():
                grass = np.frombuffer(gzip.decompress(grass_path.read_bytes()), '<i4').reshape(-1, 3).copy()
                if len(grass):
                    gx = grass[:, 0] / 100.0
                    gz = grass[:, 1] / 100.0
                    before_g = _mesh_height(before_base, gx, gz, step)
                    after_g = _mesh_height(after_base, gx, gz, step)
                    delta_cm = np.rint(np.maximum(0.0, after_g - before_g) * 100.0).astype('<i4')
                    moved = int((delta_cm > 0).sum())
                    if moved:
                        grass[:, 2] += delta_cm
                        grass_path.write_bytes(gzip.compress(grass.tobytes(), compresslevel=5, mtime=0))
                        stats['grass'] += moved

    stats['overview'] = _update_overview(world, manifest, terrain_updates, underlay_updates)
    return stats


def apply(world, fix):
    """Fix step for fixes/road-depressions.json (see pipeline/fixes.py)."""
    world = Path(world)
    manifest = json.loads((world / 'manifest.json').read_text(encoding='utf-8'))
    crs = fix.get('crs', 'lonlat')
    base_params = fix.get('params', {})
    total_tiles = total_cells = total_trees = total_grass = 0
    for place in fix.get('places', []):
        r = grade_place(world, manifest, place, crs, base_params)
        total_tiles += r['tiles']
        total_cells += r['cells']
        total_trees += r['trees']
        total_grass += r['grass']
    return f'{total_tiles} tiles, {total_cells} cells raised, {total_trees} trees, {total_grass} grass'
