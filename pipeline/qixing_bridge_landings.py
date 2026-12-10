"""Land floating Seven Star Park footbridge decks onto their banks without raw OSM (IDOK-398).

Fix step for pipeline/fixes/qixing-bridge-landings.json:

    uv run --locked python pipeline/fixes.py apply WORLD_DIR --only qixing-bridge-landings

Each place defines a LineString `geometry` (in `crs`, default `lonlat`) and `params`:
  - `width`: deck corridor width in metres (default 3.0)
  - `endHeights`: optional `[startY, endY]` in metres; when omitted, samples the dry bank
    beyond each end of the line
  - `archLift`: midspan arch rise above the straight chord between ends (metres, default 0.50)
  - `waterClear`: minimum midspan clearance above any pond water under the bridge (metres, default 0.80)

Updates GL04 segment 10 deck vertex heights (cm) inside the bridge corridor so both ends
land flush on the park footpaths and the midspan rises in a gentle walkable arch. If the
tile already carries `worker-7-bridge-decks` repair triangles (collision element 8), stale
apron triangles inside the same bridge corridor are pruned so no floating cliff strips remain.

Idempotent: once the deck vertices match the target profile, a second run changes 0 bytes.
"""
import json
import math
import struct
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Point

from block_lifts import CELLS, CHUNK, DRY, GRID, Tile, patch_bytes
from common import ll2xz
import tile_json

DEFAULT_WIDTH = 3.0
DEFAULT_ARCH_LIFT = 0.50
DEFAULT_WATER_CLEAR = 0.80
REPAIR_ELEM = 8


def check(fix):
    """Validate qixing-bridge-landings params beyond fixes.py's generic schema."""
    from fixes import FixError

    base = fix.get('params', {})
    for place in fix.get('places', []):
        params = {**base, **place.get('params', {})}
        where = f'fixes/{fix["fix"]}.json {place["id"]}'
        geom = place.get('geometry')
        if geom is None or geom.get('type') != 'LineString' or len(geom.get('coordinates', [])) < 2:
            raise FixError(f'{where}: geometry must be a LineString with >= 2 points')
        width = params.get('width', DEFAULT_WIDTH)
        if not isinstance(width, (int, float)) or isinstance(width, bool) or width <= 0 or width > 20:
            raise FixError(f'{where}: params.width must be in (0, 20]')
        arch = params.get('archLift', DEFAULT_ARCH_LIFT)
        if not isinstance(arch, (int, float)) or isinstance(arch, bool) or arch < 0 or arch > 3:
            raise FixError(f'{where}: params.archLift must be in [0, 3]')
        clear = params.get('waterClear', DEFAULT_WATER_CLEAR)
        if not isinstance(clear, (int, float)) or isinstance(clear, bool) or clear < 0 or clear > 4:
            raise FixError(f'{where}: params.waterClear must be in [0, 4]')
        ends = params.get('endHeights')
        if ends is not None:
            if (not isinstance(ends, list) or len(ends) != 2
                    or not all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in ends)):
                raise FixError(f'{where}: params.endHeights must be [startY, endY]')


def _world_line(geometry, crs):
    coords = geometry['coordinates']
    if crs == 'world':
        pts = [(float(p[0]), float(p[1])) for p in coords]
    else:
        pts = [ll2xz(float(p[1]), float(p[0])) for p in coords]
    return LineString(pts)


def _deck_triangles(tile):
    vertices, indices, collision, image, decks = struct.unpack_from('<5I', tile.raw, 4)
    at = 24 + 2*CELLS*CELLS*2 + 9*vertices + 4*indices + collision + image
    tri = np.frombuffer(tile.raw, '<i2', decks*9, at).reshape(decks, 3, 3).astype(np.float64)
    world = tri.copy()
    world[:, :, 0] = tri[:, :, 0]/100.0 + tile.x
    world[:, :, 1] = tri[:, :, 1]/100.0
    world[:, :, 2] = tri[:, :, 2]/100.0 + tile.z
    return at, world


def _sample_ground_water(tiles, x, z):
    col, row = int(math.floor(x/CHUNK)), int(math.floor(z/CHUNK))
    tile = tiles.get((col*CHUNK, row*CHUNK))
    if tile is None:
        return None, None
    fx = min(max((x - tile.x)/GRID, 0.0), CELLS - 1.001)
    fz = min(max((z - tile.z)/GRID, 0.0), CELLS - 1.001)
    c, r = int(fx), int(fz)
    u, v = fx - c, fz - r
    cells = tile.terrain[r:r+2, c:c+2].astype(np.float64)/10.0
    wet = tile.water[r:r+2, c:c+2] != DRY
    if wet.any() and not wet.all():
        cells[wet] = cells[~wet].min()
    ground = (cells[0, 0]*(1 - u)*(1 - v) + cells[0, 1]*u*(1 - v)
              + cells[1, 0]*(1 - u)*v + cells[1, 1]*u*v)
    near = tile.water[int(round(fz)), int(round(fx))]
    return float(ground), None if near == DRY else float(near)/10.0


def _dry_bank_height(tiles, start, direction):
    for step in (0.0, 1.0, 2.0, 3.0, 4.0, 5.0):
        g, w = _sample_ground_water(tiles, start[0] + direction[0]*step, start[1] + direction[1]*step)
        if g is not None and w is None:
            return g + 0.05
    g, _ = _sample_ground_water(tiles, start[0], start[1])
    return (g if g is not None else 155.5) + 0.05


def _target_y(frac, end0, end1, arch_lift):
    clamped = max(0.0, min(1.0, float(frac)))
    return end0*(1.0 - clamped) + end1*clamped + arch_lift*math.sin(math.pi*clamped)


def _prune_repair_triangles(tile_path, origin, line, half_span):
    data, start, size, collision = tile_json.read(tile_path)
    if len(collision) <= REPAIR_ELEM or not collision[REPAIR_ELEM]:
        return 0
    added, thin = collision[REPAIR_ELEM]
    if not added:
        return 0
    ox, oz = origin
    thin_set = set(thin)
    kept_added, kept_thin = [], []
    removed = 0
    n_tris = len(added)//9
    for idx in range(n_tris):
        tri = added[idx*9:(idx + 1)*9]
        pts = [(ox + tri[k]/100.0, oz + tri[k + 2]/100.0) for k in (0, 3, 6)]
        if all(line.distance(Point(px, pz)) <= half_span for px, pz in pts):
            removed += 1
            continue
        if idx in thin_set:
            kept_thin.append(len(kept_added)//9)
        kept_added.extend(tri)
    if removed:
        collision[REPAIR_ELEM] = [kept_added, kept_thin]
        tile_json.write(tile_path, data, start, size, collision)
    return removed


def _resolve_in_world(world: Path, rel: str) -> Path:
    root = world.resolve()
    target = (world / rel).resolve()
    if not target.is_relative_to(root):
        raise ValueError(f'chunk path escapes world directory: {rel!r}')
    return target


def land_bridge(world, manifest, place, crs, base_params):
    params = {**base_params, **place.get('params', {})}
    line = _world_line(place['geometry'], crs)
    width = float(params.get('width', DEFAULT_WIDTH))
    arch_lift = float(params.get('archLift', DEFAULT_ARCH_LIFT))
    water_clear = float(params.get('waterClear', DEFAULT_WATER_CLEAR))
    half_span = width/2.0 + 0.8

    tiles = {}
    minx, minz, maxx, maxz = line.buffer(half_span + 6.0).bounds
    for chunk in manifest['chunks']:
        x0, z0 = chunk['x'], chunk['z']
        if x0 <= maxx and x0 + CHUNK >= minx and z0 <= maxz and z0 + CHUNK >= minz:
            _resolve_in_world(world, chunk['file'])
            tiles[(x0, z0)] = Tile(world, chunk)
    if not tiles:
        return f'{place["id"]}: outside pack'

    pts = np.asarray(line.coords, dtype=float)
    d_start = pts[0] - pts[1]
    d_start /= max(np.linalg.norm(d_start), 1e-6)
    d_end = pts[-1] - pts[-2]
    d_end /= max(np.linalg.norm(d_end), 1e-6)

    if 'endHeights' in params:
        end0, end1 = float(params['endHeights'][0]), float(params['endHeights'][1])
    else:
        end0 = _dry_bank_height(tiles, pts[0], d_start)
        end1 = _dry_bank_height(tiles, pts[-1], d_end)

    # Ensure midspan clears pond water by water_clear when crossing wet cells.
    max_water = -math.inf
    for f in np.linspace(0.15, 0.85, 7):
        p = line.interpolate(float(f), normalized=True)
        _, w = _sample_ground_water(tiles, p.x, p.y)
        if w is not None:
            max_water = max(max_water, w)
    mid_base = 0.5*(end0 + end1)
    if max_water > -1e9:
        arch_lift = max(arch_lift, max_water + water_clear - mid_base)

    # Project all matching deck vertices first so exact min/max s span 0..1 smoothly.
    matches = []
    s_vals = []
    for tile in tiles.values():
        at, tri = _deck_triangles(tile)
        if not len(tri):
            continue
        flat = tri.reshape(-1, 3)
        hit = np.array([line.distance(Point(x, z)) <= half_span for x, _, z in flat], dtype=bool)
        whole = hit.reshape(-1, 3).all(axis=1)
        if not whole.any():
            continue
        for t in np.nonzero(whole)[0]:
            for v in range(3):
                s_vals.append(line.project(Point(tri[t, v, 0], tri[t, v, 2])))
        matches.append((tile, at, tri, whole))

    if not matches:
        return f'{place["id"]}: no deck triangles'

    s_min, s_max = min(s_vals), max(s_vals)
    span = max(s_max - s_min, 1e-3)
    moved = 0
    pruned = 0
    for tile, at, tri, whole in matches:
        ints = np.frombuffer(tile.raw, '<i2', len(tri)*9, at).reshape(-1, 3, 3).copy()
        changed = False
        for t in np.nonzero(whole)[0]:
            for v in range(3):
                x, _, z = tri[t, v]
                frac = (line.project(Point(x, z)) - s_min)/span
                want = int(round(_target_y(frac, end0, end1, arch_lift)*100.0))
                if ints[t, v, 1] != want:
                    ints[t, v, 1] = want
                    moved += 1
                    changed = True
        if changed:
            tile.raw[at:at + ints.nbytes] = ints.tobytes()
            import gzip
            tile.path.write_bytes(gzip.compress(bytes(tile.raw), compresslevel=5, mtime=0))
        pruned += _prune_repair_triangles(tile.path, (tile.x, tile.z), line, half_span)

    if not moved and not pruned:
        return f'{place["id"]}: already landed'
    return f'{place["id"]}: {moved} verts landed ({end0:.2f}..{mid_base + arch_lift:.2f}..{end1:.2f}m), pruned {pruned} repair tris'


def apply(world, fix):
    """Fix step for fixes/qixing-bridge-landings.json (see pipeline/fixes.py)."""
    world = Path(world)
    manifest = json.loads((world/'manifest.json').read_text(encoding='utf-8'))
    before = {chunk['file']: chunk['bytes'] for chunk in manifest['chunks']}
    crs = fix.get('crs', 'lonlat')
    base_params = fix.get('params', {})
    notes = [land_bridge(world, manifest, place, crs, base_params) for place in fix['places']]
    for chunk in manifest['chunks']:
        chunk_path = _resolve_in_world(world, chunk['file'])
        chunk['bytes'] = chunk_path.stat().st_size
    patch_bytes(world, manifest, before)
    return '; '.join(notes)
